//! "Sign in with Google" for the BAC email alerts.
//!
//! The desktop-app flow Google recommends (RFC 8252, "OAuth for native apps"):
//! 1. The engine opens a one-time listener on 127.0.0.1 on a random port.
//! 2. Your browser opens Google's sign-in page. You sign in there (passkeys, 2-Step, everything Google
//!    supports) and allow "read your email". The app never sees your password.
//! 3. Google sends the browser back to the listener with a one-time code. PKCE (a secret the app made up
//!    for this sign-in only) proves the code reached the same app that asked for it, and `state` stops
//!    another page from slipping its own code in.
//! 4. The code is exchanged for a refresh token (kept in Windows Credential Manager) and a short-lived
//!    access token (memory only, about an hour). Gmail's IMAP takes the access token through `XOAUTH2`.
//!
//! The Google client ID comes from the build (`NORTHSTAR_GOOGLE_CLIENT_ID` / `_SECRET` in the release
//! workflow) or from Settings. For a desktop app the "secret" isn't secret (Google says so); the protection
//! is PKCE plus the loopback redirect.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde::Deserialize;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Runtime};

pub const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
pub const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
pub const REVOKE_URL: &str = "https://oauth2.googleapis.com/revoke";
/// IMAP needs the full-mail scope (Google has no read-only scope for IMAP). The app only ever opens
/// mailboxes read-only and only fetches BAC's emails. `openid email` tells us which address signed in.
pub const SCOPE: &str = "https://mail.google.com/ openid email";
pub const KEYRING_SERVICE: &str = "Northstar Economy (Google sign-in)";
const WAIT_FOR_BROWSER: Duration = Duration::from_secs(5 * 60);

static CANCEL: AtomicBool = AtomicBool::new(false);
/// (email, access token, valid until)
static ACCESS: Mutex<Option<(String, String, Instant)>> = Mutex::new(None);

#[derive(Clone, Debug, PartialEq)]
pub struct Client {
    pub id: String,
    pub secret: String,
    /// Built into this copy of the app (vs typed in Settings).
    pub built_in: bool,
}

/// The Google client to sign in with: the one built into the release, else the one saved in Settings.
pub fn client<R: Runtime>(app: &AppHandle<R>) -> Option<Client> {
    let id = option_env!("NORTHSTAR_GOOGLE_CLIENT_ID").unwrap_or("").trim();
    if !id.is_empty() {
        return Some(Client { id: id.into(), secret: option_env!("NORTHSTAR_GOOGLE_CLIENT_SECRET").unwrap_or("").trim().into(), built_in: true });
    }
    let (id, secret) = crate::engine::google_client(app);
    let id = id?.trim().to_string();
    (!id.is_empty()).then(|| Client { id, secret: secret.unwrap_or_default().trim().into(), built_in: false })
}

/// What a desktop client ID looks like: "1234-abc.apps.googleusercontent.com".
pub fn valid_client_id(id: &str) -> bool {
    let id = id.trim();
    id.ends_with(".apps.googleusercontent.com") && id.len() > 30 && !id.contains(char::is_whitespace)
}

// ── Small helpers ───────────────────────────────────────────────────────────

fn random_url_safe(bytes: usize) -> String {
    use ring::rand::SecureRandom;
    let mut b = vec![0u8; bytes];
    ring::rand::SystemRandom::new().fill(&mut b).expect("system randomness");
    URL_SAFE_NO_PAD.encode(b)
}

/// PKCE S256: base64url(sha256(verifier)).
pub fn challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(ring::digest::digest(&ring::digest::SHA256, verifier.as_bytes()))
}

pub fn url_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 3);
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

pub fn url_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < b.len() => {
                match u8::from_str_radix(std::str::from_utf8(&b[i + 1..i + 3]).unwrap_or("zz"), 16) {
                    Ok(v) => {
                        out.push(v);
                        i += 2;
                    }
                    Err(_) => out.push(b'%'),
                }
            }
            c => out.push(c),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn form(pairs: &[(&str, &str)]) -> String {
    pairs.iter().map(|(k, v)| format!("{}={}", url_encode(k), url_encode(v))).collect::<Vec<_>>().join("&")
}

/// The query string of the request line "GET /?code=…&state=… HTTP/1.1".
pub fn query_of(request_line: &str) -> Option<Vec<(String, String)>> {
    let target = request_line.split_whitespace().nth(1)?;
    let q = target.split_once('?')?.1;
    Some(q.split('&').filter_map(|kv| kv.split_once('=')).map(|(k, v)| (url_decode(k), url_decode(v))).collect())
}

/// The signed-in address from the ID token Google returned (straight from Google over TLS, so the
/// signature check that a server receiving it from elsewhere would need isn't required here).
pub fn email_from_id_token(id_token: &str) -> Option<String> {
    let payload = id_token.split('.').nth(1)?;
    let bytes = URL_SAFE_NO_PAD.decode(payload.trim_end_matches('=')).ok()?;
    let v: serde_json::Value = serde_json::from_slice(&bytes).ok()?;
    Some(v.get("email")?.as_str()?.to_lowercase())
}

/// The string Gmail's IMAP wants for `AUTHENTICATE XOAUTH2` (the imap crate base64-encodes it).
pub fn xoauth2(user: &str, token: &str) -> String {
    format!("user={user}\x01auth=Bearer {token}\x01\x01")
}

const PAGE_OK: &str = "<!doctype html><meta charset=utf-8><title>Northstar Economy</title><body style=\"font:16px system-ui;display:grid;place-items:center;height:90vh;margin:0;background:#f6f3ee;color:#2b2622\"><div style=\"text-align:center\"><h2>Signed in &#10003;</h2><p>Northstar Economy can read your BAC alerts now. You can close this tab.</p></div>";
const PAGE_FAIL: &str = "<!doctype html><meta charset=utf-8><title>Northstar Economy</title><body style=\"font:16px system-ui;display:grid;place-items:center;height:90vh;margin:0\"><div style=\"text-align:center\"><h2>Sign-in didn't finish</h2><p>Go back to Northstar Economy and try again.</p></div>";

fn respond(mut s: &TcpStream, ok: bool) {
    let body = if ok { PAGE_OK } else { PAGE_FAIL };
    let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n{body}", body.len());
    let _ = s.flush();
}

/// Wait for Google to send the browser back with `?code=…&state=…`.
fn wait_for_code(listener: &TcpListener, state: &str) -> Result<String, String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let deadline = Instant::now() + WAIT_FOR_BROWSER;
    loop {
        if CANCEL.load(Ordering::SeqCst) {
            return Err("Sign-in cancelled.".into());
        }
        if Instant::now() > deadline {
            return Err("Sign-in timed out. Try again and finish it in the browser within 5 minutes.".into());
        }
        match listener.accept() {
            Ok((stream, _)) => {
                stream.set_nonblocking(false).ok();
                stream.set_read_timeout(Some(Duration::from_secs(5))).ok();
                let mut line = String::new();
                if BufReader::new(&stream).read_line(&mut line).is_err() {
                    continue;
                }
                let Some(q) = query_of(&line) else {
                    respond(&stream, false); // favicon and the like
                    continue;
                };
                let get = |k: &str| q.iter().find(|(kk, _)| kk == k).map(|(_, v)| v.clone());
                if get("state").as_deref() != Some(state) {
                    respond(&stream, false);
                    continue; // not ours: keep waiting for the real one
                }
                if let Some(err) = get("error") {
                    respond(&stream, false);
                    return Err(if err == "access_denied" { "You didn't allow access in Google, so nothing was connected.".into() } else { format!("Google said: {err}") });
                }
                if let Some(code) = get("code") {
                    respond(&stream, true);
                    return Ok(code);
                }
                respond(&stream, false);
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(150)),
            Err(e) => return Err(e.to_string()),
        }
    }
}

#[derive(Deserialize, Debug)]
struct TokenResponse {
    access_token: Option<String>,
    expires_in: Option<u64>,
    refresh_token: Option<String>,
    id_token: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
}

fn post_token(body: String) -> Result<TokenResponse, String> {
    tauri::async_runtime::block_on(async move {
        let http = tauri_plugin_http::reqwest::Client::builder().timeout(Duration::from_secs(30)).build().map_err(|e| e.to_string())?;
        let res = http
            .post(TOKEN_URL)
            .header("Content-Type", "application/x-www-form-urlencoded")
            .body(body)
            .send()
            .await
            .map_err(|e| format!("Can't reach Google: {e}"))?;
        let bytes = res.bytes().await.map_err(|e| format!("Can't reach Google: {e}"))?;
        serde_json::from_slice::<TokenResponse>(&bytes).map_err(|e| format!("Google sent something unexpected: {e}"))
    })
}

/// Thrown when Google no longer accepts the saved sign-in (revoked, password changed, or expired).
pub const SIGN_IN_AGAIN: &str = "Google sign-in expired or was removed. Press “Sign in with Google” again in Settings → Bank alerts.";

fn remember_access(email: &str, t: &TokenResponse) {
    if let Some(a) = &t.access_token {
        let life = t.expires_in.unwrap_or(3600).saturating_sub(120);
        *ACCESS.lock().unwrap() = Some((email.to_string(), a.clone(), Instant::now() + Duration::from_secs(life)));
    }
}

/// Run the whole browser sign-in. Returns the Gmail address that signed in.
pub fn sign_in<R: Runtime>(app: &AppHandle<R>) -> Result<String, String> {
    let c = client(app).ok_or("Add your Google client ID first (Settings → Bank alerts → Google client).")?;
    CANCEL.store(false, Ordering::SeqCst);
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|e| format!("Couldn't start the sign-in listener: {e}"))?;
    let redirect = format!("http://127.0.0.1:{}", listener.local_addr().map_err(|e| e.to_string())?.port());
    let verifier = random_url_safe(48);
    let state = random_url_safe(18);
    let url = format!(
        "{AUTH_URL}?{}",
        form(&[
            ("client_id", &c.id),
            ("redirect_uri", &redirect),
            ("response_type", "code"),
            ("scope", SCOPE),
            ("code_challenge", &challenge(&verifier)),
            ("code_challenge_method", "S256"),
            ("state", &state),
            ("access_type", "offline"),
            ("prompt", "consent"),
        ])
    );
    {
        use tauri_plugin_opener::OpenerExt;
        app.opener().open_url(url, None::<&str>).map_err(|e| format!("Couldn't open your browser: {e}"))?;
    }
    let code = wait_for_code(&listener, &state)?;
    drop(listener);
    let mut pairs = vec![("code", code.as_str()), ("client_id", c.id.as_str()), ("redirect_uri", redirect.as_str()), ("grant_type", "authorization_code"), ("code_verifier", verifier.as_str())];
    if !c.secret.is_empty() {
        pairs.push(("client_secret", c.secret.as_str()));
    }
    let t = post_token(form(&pairs))?;
    if let Some(e) = t.error {
        return Err(format!("Google refused the sign-in: {}", t.error_description.unwrap_or(e)));
    }
    let email = t.id_token.as_deref().and_then(email_from_id_token).ok_or("Google didn't say which account signed in.")?;
    let refresh = t.refresh_token.clone().ok_or("Google didn't send a lasting sign-in. Remove Northstar at myaccount.google.com/permissions and try again.")?;
    keyring::Entry::new(KEYRING_SERVICE, &email)
        .and_then(|e| e.set_password(&refresh))
        .map_err(|e| format!("Couldn't save the sign-in in Windows Credential Manager: {e}"))?;
    remember_access(&email, &t);
    Ok(email)
}

pub fn cancel() {
    CANCEL.store(true, Ordering::SeqCst);
}

fn refresh_token(email: &str) -> Option<String> {
    keyring::Entry::new(KEYRING_SERVICE, email).ok()?.get_password().ok()
}

pub fn has_sign_in(email: &str) -> bool {
    refresh_token(email).is_some()
}

/// A fresh access token for `email` (from memory, or by trading the saved refresh token).
pub fn access_token<R: Runtime>(app: &AppHandle<R>, email: &str, force: bool) -> Result<String, String> {
    if !force {
        if let Some((e, t, until)) = ACCESS.lock().unwrap().as_ref() {
            if e == email && Instant::now() < *until {
                return Ok(t.clone());
            }
        }
    }
    let c = client(app).ok_or("The Google client ID is missing. Add it in Settings → Bank alerts.")?;
    let refresh = refresh_token(email).ok_or(SIGN_IN_AGAIN)?;
    let mut pairs = vec![("refresh_token", refresh.as_str()), ("client_id", c.id.as_str()), ("grant_type", "refresh_token")];
    if !c.secret.is_empty() {
        pairs.push(("client_secret", c.secret.as_str()));
    }
    let t = post_token(form(&pairs))?;
    if let Some(e) = t.error {
        if e == "invalid_grant" {
            *ACCESS.lock().unwrap() = None;
            return Err(SIGN_IN_AGAIN.into());
        }
        return Err(format!("Google refused: {}", t.error_description.unwrap_or(e)));
    }
    remember_access(email, &t);
    t.access_token.ok_or_else(|| "Google sent no access token.".into())
}

/// Forget the sign-in on this PC and tell Google to revoke it.
pub fn sign_out(email: &str) {
    if let Some(r) = refresh_token(email) {
        let _ = tauri::async_runtime::block_on(async move {
            let http = tauri_plugin_http::reqwest::Client::builder().timeout(Duration::from_secs(10)).build().ok()?;
            http.post(REVOKE_URL).header("Content-Type", "application/x-www-form-urlencoded").body(form(&[("token", &r)])).send().await.ok()
        });
    }
    if let Ok(e) = keyring::Entry::new(KEYRING_SERVICE, email) {
        let _ = e.delete_credential();
    }
    *ACCESS.lock().unwrap() = None;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_matches_the_rfc_example() {
        // RFC 7636, appendix B.
        assert_eq!(challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
        let v = random_url_safe(48);
        assert_eq!(v.len(), 64);
        assert!(v.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'));
        assert_ne!(v, random_url_safe(48));
    }

    #[test]
    fn reads_the_redirect() {
        let q = query_of("GET /?state=abc%2Fd&code=4%2F0Ab-x_y&scope=email+https%3A%2F%2Fmail.google.com%2F HTTP/1.1").unwrap();
        assert_eq!(q[0], ("state".into(), "abc/d".into()));
        assert_eq!(q[1], ("code".into(), "4/0Ab-x_y".into()));
        assert_eq!(q[2].1, "email https://mail.google.com/");
        assert!(query_of("GET /favicon.ico HTTP/1.1").is_none());
        assert_eq!(url_decode("100%"), "100%");
        assert_eq!(url_encode("a b/c~"), "a%20b%2Fc~");
    }

    #[test]
    fn email_and_xoauth2() {
        let payload = URL_SAFE_NO_PAD.encode(br#"{"iss":"https://accounts.google.com","email":"Ana.Prueba@Gmail.com","email_verified":true}"#);
        assert_eq!(email_from_id_token(&format!("h.{payload}.s")).as_deref(), Some("ana.prueba@gmail.com"));
        assert_eq!(xoauth2("a@b.com", "tok"), "user=a@b.com\x01auth=Bearer tok\x01\x01");
        assert!(valid_client_id("123-abc.apps.googleusercontent.com"));
        assert!(!valid_client_id("hello"));
    }

    #[test]
    fn the_listener_takes_only_our_state() {
        let l = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for path in ["/favicon.ico", "/?state=evil&code=bad", "/?state=good&code=right"] {
                if let Ok(mut s) = TcpStream::connect(("127.0.0.1", port)) {
                    let _ = write!(s, "GET {path} HTTP/1.1\r\nHost: x\r\n\r\n");
                    let mut buf = String::new();
                    let _ = std::io::Read::read_to_string(&mut s, &mut buf);
                }
            }
        });
        assert_eq!(wait_for_code(&l, "good").unwrap(), "right");
    }
}
