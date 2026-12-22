//! BAC Credomatic transaction alerts, read from your Gmail by the engine.
//!
//! BAC emails every card movement ("Notificación de transacción …"): from notificacion@notificacionesbaccr.com
//! until mid-2026, from NotificacionBAC@baccredomatic.cr since. Money that arrives by SINPE Móvil comes from
//! notificaciones@baccredomatic.cr as one sentence ("… recibió una transferencia SINPE MOVIL …"), read by
//! `parse_sinpe`. Bus and train fares paid by card show up as card movements at "SINPE TP".
//! Every 15 minutes the engine connects to Gmail over IMAP (TLS, imap.gmail.com:993), signed in with
//! Google (OAuth, `XOAUTH2`; see oauth.rs) or, the older way, with an app password. It looks only at messages from that sender newer than the last one it saw, reads them without
//! marking them read, and stores each movement in the app database (`bank_alerts`). The app then logs it
//! (or asks you) and the engine sends a Windows notification.
//!
//! The Google sign-in (or the app password) is kept in Windows Credential Manager, never in the data file, the vault or the logs.

use mailparse::{parse_mail, ParsedMail};
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::Arc;
use std::time::Duration;

/// BAC's alert domains: the old one and the one used since mid-2026. Only mail from these is read.
pub const SENDERS: [&str; 2] = ["notificacionesbaccr.com", "baccredomatic.cr"];

/// The domain of a From header: "Notificación BAC <NotificacionBAC@baccredomatic.cr>" → "baccredomatic.cr".
fn sender_domain(from: &str) -> Option<String> {
    let addr = match (from.rfind('<'), from.rfind('>')) {
        (Some(a), Some(b)) if b > a => &from[a + 1..b],
        _ => from,
    };
    let domain = addr.trim().rsplit_once('@')?.1.trim().trim_end_matches('.').to_ascii_lowercase();
    (!domain.is_empty()).then_some(domain)
}

/// From BAC itself: the address's domain is one of BAC's, exactly (or a subdomain). "baccredomatic.cr.example.com" is not.
pub fn trusted_sender(from: &str) -> bool {
    sender_domain(from).is_some_and(|d| SENDERS.iter().any(|s| d == *s || d.ends_with(&format!(".{s}"))))
}

/// IMAP search for mail from any of BAC's domains.
fn from_any() -> String {
    format!("OR FROM \"{}\" FROM \"{}\"", SENDERS[0], SENDERS[1])
}
pub const IMAP_HOST: &str = "imap.gmail.com";
pub const KEYRING_SERVICE: &str = "Northstar Economy (Gmail app password)";

/// One movement from a BAC alert email.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct BankAlert {
    /// Stable id: authorization + reference (BAC's own), or the email's Message-ID.
    pub id: String,
    pub merchant: String,
    pub place: String,
    /// Local date and time as written in the email: "2026-07-27T12:14".
    pub at: String,
    pub brand: String,
    pub last4: String,
    pub authorization: String,
    pub reference: String,
    /// "COMPRA", "RETIRO", "DEVOLUCION"…, or "SINPE MOVIL RECIBIDO" / "SINPE MOVIL ENVIADO".
    pub kind: String,
    pub currency: String,
    /// In minor units (céntimos / cents).
    pub amount: i64,
    pub subject: String,
}

// ── Parsing ──────────────────────────────────────────────────────────────────

fn decode_entities(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        let end = rest.find(';').filter(|&e| e <= 10);
        let Some(e) = end else {
            out.push('&');
            rest = &rest[1..];
            continue;
        };
        let ent = &rest[1..e];
        let ch = match ent {
            "nbsp" => Some(' '),
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            "aacute" => Some('á'),
            "eacute" => Some('é'),
            "iacute" => Some('í'),
            "oacute" => Some('ó'),
            "uacute" => Some('ú'),
            "ntilde" => Some('ñ'),
            "Aacute" => Some('Á'),
            "Eacute" => Some('É'),
            "Iacute" => Some('Í'),
            "Oacute" => Some('Ó'),
            "Uacute" => Some('Ú'),
            "Ntilde" => Some('Ñ'),
            "iquest" => Some('¿'),
            _ if ent.starts_with("#x") || ent.starts_with("#X") => u32::from_str_radix(&ent[2..], 16).ok().and_then(char::from_u32),
            _ if ent.starts_with('#') => ent[1..].parse().ok().and_then(char::from_u32),
            _ => None,
        };
        match ch {
            Some(c) => {
                out.push(c);
                rest = &rest[e + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// HTML → text where table cells are separated by " | " and rows by newlines (the same shape as the
/// plain-text version of the email).
pub fn html_to_cells(html: &str) -> String {
    let mut out = String::with_capacity(html.len() / 3);
    let mut chars = html.char_indices().peekable();
    let lower = html.to_ascii_lowercase();
    let mut skip_until: Option<&str> = None;
    while let Some((i, c)) = chars.next() {
        if let Some(end) = skip_until {
            if lower[i..].starts_with(end) {
                skip_until = None;
            }
            continue;
        }
        if c == '<' {
            let tag_end = html[i..].find('>').map(|e| i + e).unwrap_or(html.len() - 1);
            let tag = &lower[i + 1..tag_end];
            let name: String = tag.trim_start_matches('/').chars().take_while(|c| c.is_ascii_alphanumeric()).collect();
            if !tag.starts_with('/') && (name == "style" || name == "script" || name == "head") {
                skip_until = Some(if name == "style" { "</style" } else if name == "script" { "</script" } else { "</head" });
            }
            match name.as_str() {
                "td" | "th" if tag.starts_with('/') => out.push_str(" | "),
                "tr" | "br" | "p" | "div" | "table" | "h1" | "h2" | "h3" | "h4" | "h5" => out.push('\n'),
                _ => {}
            }
            while let Some(&(j, _)) = chars.peek() {
                if j > tag_end {
                    break;
                }
                chars.next();
            }
            continue;
        }
        out.push(c);
    }
    let text = decode_entities(&out);
    text.lines()
        .map(|l| l.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|l| !l.trim_matches(|c: char| c == '|' || c.is_whitespace()).is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

/// The cell after `label` ("Comercio:" → "SUPER EJEMPLO").
fn field(text: &str, label: &str) -> Option<String> {
    let i = text.find(label)? + label.len();
    let rest = text[i..].trim_start_matches(|c: char| c == '|' || c.is_whitespace() || c == ':');
    let end = rest.find(['|', '\n']).unwrap_or(rest.len());
    let v = rest[..end].trim().to_string();
    (!v.is_empty()).then_some(v)
}

fn month_number(m: &str) -> Option<u32> {
    let m = m.to_lowercase();
    let m = m.trim_end_matches('.');
    let names = [
        ["jan", "ene"], ["feb", "feb"], ["mar", "mar"], ["apr", "abr"], ["may", "may"], ["jun", "jun"],
        ["jul", "jul"], ["aug", "ago"], ["sep", "set"], ["oct", "oct"], ["nov", "nov"], ["dec", "dic"],
    ];
    names.iter().position(|pair| pair.iter().any(|n| m.starts_with(n))).map(|i| i as u32 + 1)
}

/// "Jul 27, 2026, 12:14" or "27/07/2026 12:14" → "2026-07-27T12:14".
pub fn parse_when(s: &str) -> Option<String> {
    let parts: Vec<&str> = s.split(|c: char| c == ',' || c.is_whitespace()).filter(|p| !p.is_empty()).collect();
    if parts.len() >= 3 && parts[0].chars().next()?.is_alphabetic() {
        let m = month_number(parts[0])?;
        let d: u32 = parts[1].parse().ok()?;
        let y: u32 = parts[2].parse().ok()?;
        let t = parts.get(3).copied().unwrap_or("00:00");
        return Some(format!("{y:04}-{m:02}-{d:02}T{}", hhmm(t)?));
    }
    // dd/mm/yyyy or dd-mm-yyyy
    let first = parts.first()?;
    let dmy: Vec<&str> = first.split(['/', '-']).collect();
    if dmy.len() == 3 {
        let (d, m, y): (u32, u32, u32) = (dmy[0].parse().ok()?, dmy[1].parse().ok()?, dmy[2].parse().ok()?);
        let t = parts.get(1).copied().unwrap_or("00:00");
        return Some(format!("{y:04}-{m:02}-{d:02}T{}", hhmm(t)?));
    }
    None
}

fn hhmm(t: &str) -> Option<String> {
    let mut it = t.split(':');
    let h: u32 = it.next()?.parse().ok()?;
    let m: u32 = it.next().unwrap_or("0").parse().ok()?;
    (h < 24 && m < 60).then(|| format!("{h:02}:{m:02}"))
}

/// "CRC 15,000.00" → ("CRC", 1500000). Also "USD 12.50", "₡15.000,00", "$ 3.99".
pub fn parse_amount(s: &str) -> Option<(String, i64)> {
    let s = s.trim();
    let cur = if s.contains("USD") || s.starts_with('$') { "USD" } else { "CRC" };
    let digits: String = s.chars().filter(|c| c.is_ascii_digit() || *c == '.' || *c == ',').collect();
    if digits.is_empty() {
        return None;
    }
    // The last separator followed by exactly two digits is the decimal point.
    let (int_part, frac) = match digits.rfind(['.', ',']) {
        Some(i) if (1..=2).contains(&(digits.len() - i - 1)) => (&digits[..i], &digits[i + 1..]),
        _ => (digits.as_str(), "00"),
    };
    let int: i64 = int_part.chars().filter(|c| c.is_ascii_digit()).collect::<String>().parse().ok()?;
    let frac: i64 = if frac.len() == 1 { frac.parse::<i64>().ok()? * 10 } else { frac.parse().ok()? };
    Some((cur.to_string(), int * 100 + frac))
}

/// The card line: "MASTER | ************1234" → ("MASTER", "1234").
fn card(text: &str) -> Option<(String, String)> {
    let i = text.find("****")?;
    let after: String = text[i..].trim_start_matches('*').chars().take_while(|c| c.is_ascii_digit()).collect();
    if after.len() < 4 {
        return None;
    }
    let last4 = after[after.len() - 4..].to_string();
    let before = text[..i].trim_end_matches(|c: char| c == '|' || c.is_whitespace());
    // "VISA" (until mid-2026) or "VISA:" (since).
    let brand = before.rsplit(['|', '\n']).next().unwrap_or("").trim().trim_end_matches(':').trim().to_string();
    Some((brand, last4))
}

/// Text after `label` in `flat`, found without regard to ASCII case (byte offsets stay the same).
fn after<'a>(flat: &'a str, lower: &str, label: &str) -> Option<&'a str> {
    lower.find(label).map(|i| &flat[i + label.len()..])
}

/// A SINPE Móvil notification: one sentence with the reference, your (masked) phone number, the amount, the
/// memo ("por concepto …") and when it was applied. The sender's name and number are not in it.
pub fn parse_sinpe(subject: &str, body: &str, message_id: &str) -> Option<BankAlert> {
    let text = if body.contains('<') && body.contains('>') { html_to_cells(body) } else { body.to_string() };
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let lower = flat.to_ascii_lowercase();
    if !lower.contains("sinpe movil") && !lower.contains("sinpe m\u{f3}vil") {
        return None;
    }
    let received = lower.contains("recibi\u{f3} una transferencia") || lower.contains("recibio una transferencia");
    let sent = lower.contains("envi\u{f3} una transferencia") || lower.contains("envio una transferencia") || lower.contains("realiz\u{f3} una transferencia");
    if !received && !sent {
        return None;
    }
    let reference: String = after(&flat, &lower, "referencia ")?.chars().take_while(|c| c.is_ascii_digit()).collect();
    let phone = after(&flat, &lower, "tel\u{e9}fono ").or_else(|| after(&flat, &lower, "telefono ")).and_then(|r| r.split_whitespace().next()).unwrap_or("").to_string();
    let money = after(&flat, &lower, "monto de ")?;
    let mut words = money.split_whitespace();
    let number = words.next()?;
    let unit = words.next().unwrap_or("").to_ascii_lowercase();
    let (_, amount) = parse_amount(number)?;
    let currency = if unit.starts_with("d") || unit.starts_with("usd") { "USD" } else { "CRC" };
    // The memo runs from "por concepto" to ", la cual se aplicó" (it may itself contain commas).
    let memo = after(&flat, &lower, "por concepto ")
        .map(|r| {
            let rl = r.to_ascii_lowercase();
            let end = rl.rfind(", la cual").or_else(|| rl.rfind(" la cual")).unwrap_or(r.len());
            r[..end].trim().trim_end_matches(',').trim().to_string()
        })
        .unwrap_or_default();
    let applied = after(&flat, &lower, "correctamente el ").or_else(|| after(&flat, &lower, " el "))?;
    let mut parts = applied.split_whitespace();
    let day = parts.next()?;
    let time = if lower.contains(" a las ") { after(&flat, &lower, " a las ").and_then(|r| r.split_whitespace().next()).map(|t| t.trim_end_matches(['.', ','])).unwrap_or("00:00") } else { "00:00" };
    let at = parse_when(&format!("{day} {time}"))?;
    Some(BankAlert {
        id: if reference.is_empty() { format!("msg:{message_id}") } else { format!("sinpe:{reference}") },
        merchant: memo,
        place: phone,
        at,
        brand: "SINPE M\u{f3}vil".into(),
        last4: String::new(),
        authorization: String::new(),
        reference,
        kind: if received { "SINPE MOVIL RECIBIDO" } else { "SINPE MOVIL ENVIADO" }.into(),
        currency: currency.into(),
        amount,
        subject: subject.to_string(),
    })
}

/// Read one BAC alert. `body` may be the HTML or the plain-text part.
pub fn parse_alert(subject: &str, body: &str, message_id: &str) -> Option<BankAlert> {
    let subj = subject.to_lowercase();
    if subj.contains("sinpe movil") || subj.contains("sinpe m\u{f3}vil") {
        return parse_sinpe(subject, body, message_id);
    }
    if !subj.contains("transacci") {
        return None; // login alerts and the like
    }
    let text = if body.contains('<') && body.contains('>') { html_to_cells(body) } else { body.to_string() };
    let merchant = field(&text, "Comercio:")?;
    let (currency, amount) = parse_amount(&field(&text, "Monto:")?)?;
    let at = field(&text, "Fecha:").and_then(|f| parse_when(&f))?;
    let (brand, last4) = card(&text).unwrap_or_default();
    let authorization = field(&text, "Autorización:").or_else(|| field(&text, "Autorizacion:")).unwrap_or_default();
    let reference = field(&text, "Referencia:").unwrap_or_default();
    let id = if !authorization.is_empty() || !reference.is_empty() { format!("bac:{authorization}:{reference}") } else { format!("msg:{message_id}") };
    Some(BankAlert {
        id,
        merchant,
        place: field(&text, "Ciudad y país:").or_else(|| field(&text, "Ciudad y pais:")).unwrap_or_default(),
        at,
        brand,
        last4,
        authorization,
        reference,
        kind: field(&text, "Tipo de Transacción:").or_else(|| field(&text, "Tipo de Transaccion:")).unwrap_or_else(|| "COMPRA".into()).to_uppercase(),
        currency,
        amount,
        subject: subject.to_string(),
    })
}

fn best_body(m: &ParsedMail) -> Option<String> {
    if m.subparts.is_empty() {
        return m.get_body().ok();
    }
    let mut plain = None;
    for p in &m.subparts {
        let ct = p.ctype.mimetype.to_lowercase();
        if ct == "text/html" {
            return p.get_body().ok();
        }
        if ct == "text/plain" && plain.is_none() {
            plain = p.get_body().ok();
        }
        if ct.starts_with("multipart/") {
            if let Some(b) = best_body(p) {
                return Some(b);
            }
        }
    }
    plain
}

/// Parse a raw email (RFC 822 bytes).
pub fn parse_raw(raw: &[u8]) -> Option<BankAlert> {
    let m = parse_mail(raw).ok()?;
    let header = |k: &str| m.headers.iter().find(|h| h.get_key().eq_ignore_ascii_case(k)).map(|h| h.get_value()).unwrap_or_default();
    if !trusted_sender(&header("From")) {
        return None;
    }
    parse_alert(&header("Subject"), &best_body(&m)?, &header("Message-ID"))
}

// ── Gmail over IMAP ─────────────────────────────────────────────────────────

type Tls = rustls::StreamOwned<rustls::ClientConnection, TcpStream>;

fn connect() -> Result<imap::Client<Tls>, String> {
    let roots = rustls::RootCertStore { roots: webpki_roots::TLS_SERVER_ROOTS.to_vec() };
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .with_root_certificates(roots)
        .with_no_client_auth();
    let tcp = TcpStream::connect((IMAP_HOST, 993)).map_err(|e| format!("Can't reach Gmail: {e}"))?;
    tcp.set_read_timeout(Some(Duration::from_secs(30))).ok();
    tcp.set_write_timeout(Some(Duration::from_secs(30))).ok();
    let name = rustls::pki_types::ServerName::try_from(IMAP_HOST).map_err(|e| e.to_string())?;
    let conn = rustls::ClientConnection::new(Arc::new(config), name).map_err(|e| e.to_string())?;
    let mut client = imap::Client::new(rustls::StreamOwned::new(conn, tcp));
    client.read_greeting().map_err(|e| format!("Gmail didn't answer: {e}"))?;
    Ok(client)
}

/// How the engine signs in to Gmail.
pub enum Auth {
    /// A Google access token from "Sign in with Google".
    Google(String),
    /// A 16-letter app password.
    Password(String),
}

/// Gmail refused the Google token (expired early or revoked): get a fresh one and try once more.
pub const GOOGLE_REFUSED: &str = "Gmail refused the Google sign-in.";
const PASSWORD_REFUSED: &str = "Gmail refused the sign-in. Use an app password (16 letters), not your normal password.";

struct XOAuth2(String);
impl imap::Authenticator for XOAuth2 {
    type Response = String;
    fn process(&self, challenge: &[u8]) -> String {
        // First prompt is empty: send the token. A non-empty one is Gmail's error details: answer empty
        // so it finishes with NO.
        if challenge.is_empty() { self.0.clone() } else { String::new() }
    }
}

fn sign_in_imap(user: &str, auth: &Auth) -> Result<imap::Session<Tls>, String> {
    let client = connect()?;
    match auth {
        Auth::Google(token) => client.authenticate("XOAUTH2", &XOAuth2(crate::oauth::xoauth2(user, token))).map_err(|(e, _)| {
            let msg = e.to_string();
            if matches!(e, imap::Error::No(_) | imap::Error::Bad(_)) || msg.to_lowercase().contains("auth") { GOOGLE_REFUSED.to_string() } else { format!("Gmail sign-in failed: {msg}") }
        }),
        Auth::Password(password) => client.login(user, password).map_err(|(e, _)| {
            let msg = e.to_string();
            if msg.to_lowercase().contains("auth") || msg.contains("Invalid credentials") { PASSWORD_REFUSED.to_string() } else { format!("Gmail sign-in failed: {msg}") }
        }),
    }
}

/// Where Gmail keeps everything (archived mail too): the folder flagged \All, whatever its name in your language.
fn all_mail<T: Read + Write>(s: &mut imap::Session<T>) -> String {
    if let Ok(names) = s.list(Some(""), Some("*")) {
        for n in names.iter() {
            if n.attributes().iter().any(|a| matches!(a, imap::types::NameAttribute::Custom(c) if c.eq_ignore_ascii_case("\\All"))) {
                return n.name().to_string();
            }
        }
    }
    "INBOX".into()
}

#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct FetchResult {
    pub alerts: Vec<BankAlert>,
    pub last_uid: u32,
    pub uid_validity: u32,
}

/// Fetch BAC alerts newer than `after_uid` (or from the last `first_days` days on the first run).
pub fn fetch(user: &str, auth: &Auth, after_uid: u32, uid_validity: u32, first_days: u32) -> Result<FetchResult, String> {
    let mut s = sign_in_imap(user, auth)?;
    let folder = all_mail(&mut s);
    let mb = s.examine(&folder).map_err(|e| e.to_string())?; // read-only: nothing is marked read
    let validity = mb.uid_validity.unwrap_or(0);
    let fresh = validity != uid_validity || after_uid == 0;
    // Never further back than `first_days`: after a long gap (BAC changing its address left one of six
    // months) the catch-up stays as recent as a first run, instead of logging half a year at once.
    let since = std::time::SystemTime::now() - Duration::from_secs(first_days as u64 * 86_400);
    let days = since.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() / 86_400).unwrap_or(0) as i64;
    let query = if fresh { format!("{} SINCE {}", from_any(), imap_date(days)) } else { format!("{} UID {}:* SINCE {}", from_any(), after_uid + 1, imap_date(days)) };
    let mut uids: Vec<u32> = s.uid_search(&query).map_err(|e| e.to_string())?.into_iter().filter(|u| fresh || *u > after_uid).collect();
    uids.sort_unstable();
    let mut out = FetchResult { alerts: vec![], last_uid: if fresh { 0 } else { after_uid }, uid_validity: validity };
    for chunk in uids.chunks(25) {
        let set = chunk.iter().map(|u| u.to_string()).collect::<Vec<_>>().join(",");
        let msgs = s.uid_fetch(&set, "(UID BODY.PEEK[])").map_err(|e| e.to_string())?;
        for m in msgs.iter() {
            if let Some(body) = m.body() {
                if let Some(a) = parse_raw(body) {
                    out.alerts.push(a);
                }
            }
            if let Some(u) = m.uid {
                out.last_uid = out.last_uid.max(u);
            }
        }
    }
    let _ = s.logout();
    Ok(out)
}

/// Days since 1970 → "09-Dec-2026" (IMAP date).
fn imap_date(days: i64) -> String {
    let iso = crate::store::local_date((days * 86_400) as u64, 0);
    let (y, m, d) = (&iso[0..4], &iso[5..7], &iso[8..10]);
    const M: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    format!("{d}-{}-{y}", M[m.parse::<usize>().unwrap_or(1) - 1])
}

pub fn save_password(user: &str, password: &str) -> Result<(), String> {
    keyring::Entry::new(KEYRING_SERVICE, user).and_then(|e| e.set_password(password)).map_err(|e| format!("Couldn't save it in Windows Credential Manager: {e}"))
}
pub fn load_password(user: &str) -> Option<String> {
    keyring::Entry::new(KEYRING_SERVICE, user).ok()?.get_password().ok()
}
pub fn forget_password(user: &str) {
    if let Ok(e) = keyring::Entry::new(KEYRING_SERVICE, user) {
        let _ = e.delete_credential();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Same layout as BAC's emails; the person, card and numbers are made up.
    const HTML: &str = r#"<html><head><style>td{color:red}</style></head><body>
<table><tr><td><h2>Hola ANA PRUEBA</h2><h5>A continuaci&oacute;n le detallamos la transacci&oacute;n realizada:</h5></td></tr></table>
<table>
<tr><td>Comercio:</td><td>SUPER &amp; MAS CURRIDABAT</td></tr>
<tr><td>Ciudad y pa&iacute;s:</td><td>SAN JOSE, Costa Rica</td></tr>
<tr><td>Fecha:</td><td>Dec 9, 2026, 18:05</td></tr>
<tr><td>VISA</td><td>************1234</td></tr>
<tr><td>Autorizaci&oacute;n:</td><td>123456</td></tr>
<tr><td>Referencia:</td><td>987654321</td></tr>
<tr><td>Tipo de Transacci&oacute;n:</td><td>COMPRA</td></tr>
<tr><td>Monto:</td><td>CRC 23,450.50</td></tr>
</table></body></html>"#;

    const TEXT: &str = "| | ## Hola ANA PRUEBA ##### A continuación le detallamos la transacción realizada: | |\n| Comercio: | DLC* COMIDA EJEMPLO |\n| Ciudad y país: | SAN JOSE, Costa Rica |\n| Fecha: | Jun 11, 2026, 15:47 |\n| MASTER | ************9999 |\n| Autorización: | 111222 |\n| Referencia: | 333444555 |\n| Tipo de Transacción: | COMPRA |\n| Monto: | USD 11.06 |";

    #[test]
    fn reads_the_html_alert() {
        let a = parse_alert("Notificación de transacción SUPER & MAS CURRIDABAT 09-12-2026 - 18:05", HTML, "<x@bac>").unwrap();
        assert_eq!(a.merchant, "SUPER & MAS CURRIDABAT");
        assert_eq!(a.place, "SAN JOSE, Costa Rica");
        assert_eq!(a.at, "2026-12-09T18:05");
        assert_eq!((a.brand.as_str(), a.last4.as_str()), ("VISA", "1234"));
        assert_eq!((a.currency.as_str(), a.amount), ("CRC", 2_345_050));
        assert_eq!(a.kind, "COMPRA");
        assert_eq!(a.id, "bac:123456:987654321");
    }

    #[test]
    fn reads_the_plain_text_alert_in_dollars() {
        let a = parse_alert("Notificación de transacción DLC* COMIDA EJEMPLO 11-06-2026 - 15:47", TEXT, "").unwrap();
        assert_eq!((a.merchant.as_str(), a.at.as_str(), a.last4.as_str()), ("DLC* COMIDA EJEMPLO", "2026-06-11T15:47", "9999"));
        assert_eq!((a.currency.as_str(), a.amount, a.brand.as_str()), ("USD", 1106, "MASTER"));
    }

    #[test]
    fn reads_the_2026_layout() {
        // Since mid-2026 the card line reads "VISA: | ****…", and bus or train fares are "SINPE TP". Made-up numbers.
        let text = TEXT.replace("| MASTER | ************9999 |", "| VISA: | ************4321 |").replace("DLC* COMIDA EJEMPLO", "SINPE TP").replace("USD 11.06", "CRC 650.00");
        let a = parse_alert("Notificación de transacción SINPE TP 18-12-2026 - 07:40", &text, "").unwrap();
        assert_eq!((a.brand.as_str(), a.last4.as_str(), a.merchant.as_str()), ("VISA", "4321", "SINPE TP"));
        assert_eq!((a.currency.as_str(), a.amount), ("CRC", 65_000));
    }

    // Same wording as BAC's SINPE Móvil email; the person, phone, memo and numbers are made up.
    const SINPE_HTML: &str = r#"<html><head><title>Notificaci&oacute;n de Transferencia SINPE MOVIL</title></head><body><table><tr><td>
<p>Notificaci&oacute;n de Transferencia SINPE MOVIL</p><p>Hola Estimado Cliente ANA PRUEBA <span style="font-weight:bold;"/span>:</p>
<p>BAC le comunica que recibi&oacute; una transferencia SINPE MOVIL con el n&uacute;mero de referencia 2026121512345000011112222 a su n&uacute;mero de tel&eacute;fono 8******1 por un monto de 12,500.00 Colones por concepto Sam, cena y taxi, la cual se aplic&oacute;  correctamente el 15/12/2026 a las 09:05.</p>
<p>Muchas gracias.</p></td></tr></table></body></html>"#;

    #[test]
    fn reads_a_sinpe_movil_transfer() {
        let a = parse_alert("Notificacion Transaccion SINPE Movil", SINPE_HTML, "<m@bac>").unwrap();
        assert_eq!(a.kind, "SINPE MOVIL RECIBIDO");
        assert_eq!(a.id, "sinpe:2026121512345000011112222");
        assert_eq!((a.currency.as_str(), a.amount), ("CRC", 1_250_000));
        assert_eq!(a.merchant, "Sam, cena y taxi"); // a memo with commas is kept whole
        assert_eq!((a.place.as_str(), a.at.as_str(), a.last4.as_str()), ("8******1", "2026-12-15T09:05", ""));
        let usd = SINPE_HTML.replace("12,500.00 Colones", "40.00 D&oacute;lares");
        assert_eq!(parse_alert("Notificacion Transaccion SINPE Movil", &usd, "").map(|a| (a.currency, a.amount)), Some(("USD".into(), 4_000)));
        let no_memo = SINPE_HTML.replace(" por concepto Sam, cena y taxi", "");
        assert_eq!(parse_alert("Notificacion Transaccion SINPE Movil", &no_memo, "").unwrap().merchant, "");
    }

    #[test]
    fn trusts_only_bac_domains() {
        assert!(trusted_sender("Notificación BAC <NotificacionBAC@baccredomatic.cr>"));
        assert!(trusted_sender("notificacion@notificacionesbaccr.com"));
        assert!(trusted_sender("BAC - SINPE <notificaciones@baccredomatic.cr>"));
        assert!(!trusted_sender("BAC <alertas@baccredomatic.cr.example.com>"));
        assert!(!trusted_sender("BAC <baccredomatic.cr@example.com>"));
        assert!(!trusted_sender("<x@fakebaccredomatic.cr>"));
        assert_eq!(from_any(), r#"OR FROM "notificacionesbaccr.com" FROM "baccredomatic.cr""#);
    }

    #[test]
    fn ignores_other_bac_emails() {
        assert!(parse_alert("Alerta de nuevo inicio de sesión", HTML, "").is_none());
    }

    #[test]
    fn parses_a_whole_email() {
        let raw = format!("From: =?UTF-8?Q?Notificaci=C3=B3n?= <notificacion@notificacionesbaccr.com>\r\nSubject: =?UTF-8?Q?Notificaci=C3=B3n_de_transacci=C3=B3n_SUPER?=\r\nMessage-ID: <abc@bac>\r\nMIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary=\"b\"\r\n\r\n--b\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nver HTML\r\n--b\r\nContent-Type: text/html; charset=utf-8\r\n\r\n{HTML}\r\n--b--\r\n");
        let a = parse_raw(raw.as_bytes()).unwrap();
        assert_eq!(a.amount, 2_345_050);
        // BAC's address since mid-2026.
        assert!(parse_raw(raw.replace("notificacion@notificacionesbaccr.com", "NotificacionBAC@baccredomatic.cr").as_bytes()).is_some());
        // Someone else's email with the same body isn't trusted.
        assert!(parse_raw(raw.replace("notificacionesbaccr.com", "phish.example").as_bytes()).is_none());
    }

    #[test]
    fn amounts_and_dates() {
        assert_eq!(parse_amount("CRC 15,000.00"), Some(("CRC".into(), 1_500_000)));
        assert_eq!(parse_amount("₡15.000,00"), Some(("CRC".into(), 1_500_000)));
        assert_eq!(parse_amount("USD 1,234.5"), Some(("USD".into(), 123_450)));
        assert_eq!(parse_amount("CRC 15.000"), Some(("CRC".into(), 1_500_000)));
        assert_eq!(parse_when("Jul 27, 2026, 12:14").as_deref(), Some("2026-07-27T12:14"));
        assert_eq!(parse_when("27 dic. 2026 09:03"), None);
        assert_eq!(parse_when("27/12/2026 09:03").as_deref(), Some("2026-12-27T09:03"));
        assert_eq!(parse_when("Sep 1, 2026, 7:05").as_deref(), Some("2026-09-01T07:05"));
        assert_eq!(imap_date(20_796), "09-Dec-2026");
    }
}

// ── Engine side ─────────────────────────────────────────────────────────────

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, Runtime};

static CHECKING: AtomicBool = AtomicBool::new(false);

#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct MailStatus {
    pub connected: bool,
    pub user: Option<String>,
    pub last_check: Option<i64>,
    pub last_error: Option<String>,
    pub waiting: usize,
    pub total: usize,
    pub checking: bool,
    /// "google" or "password".
    pub auth: String,
    /// A Google client is available, so "Sign in with Google" works.
    pub google_ready: bool,
    /// That client is built into this copy of the app.
    pub google_built_in: bool,
    /// The client ID typed in Settings (when not built in).
    pub google_client_id: Option<String>,
}

fn with_store<R: Runtime, T>(app: &AppHandle<R>, f: impl FnOnce(&mut crate::store::Store) -> T) -> Option<T> {
    let st = app.try_state::<crate::store::StoreState>()?;
    let mut g = st.0.lock().ok()?;
    g.as_mut().map(f)
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn fmt_amount(a: &BankAlert) -> String {
    let major = a.amount / 100;
    let mut s = major.to_string();
    let mut i = s.len() as isize - 3;
    while i > 0 {
        s.insert(i as usize, ',');
        i -= 3;
    }
    let sym = if a.currency == "USD" { "$" } else { "₡" };
    if a.amount % 100 != 0 { format!("{sym}{s}.{:02}", a.amount % 100) } else { format!("{sym}{s}") }
}

/// Check Gmail once (in the background). Safe to call often: overlapping calls are skipped.
pub fn check<R: Runtime>(app: &AppHandle<R>, user: &str) -> Result<usize, String> {
    if CHECKING.swap(true, Ordering::SeqCst) {
        return Ok(0);
    }
    let result = (|| {
        let google = crate::engine::mail_auth(app) == "google";
        let (after, validity) = with_store(app, |s| {
            (s.get_meta("mailLastUid").and_then(|v| v.parse().ok()).unwrap_or(0u32), s.get_meta("mailUidValidity").and_then(|v| v.parse().ok()).unwrap_or(0u32))
        })
        .unwrap_or((0, 0));
        let got = if google {
            let token = crate::oauth::access_token(app, user, false)?;
            match fetch(user, &Auth::Google(token), after, validity, 45) {
                Err(e) if e == GOOGLE_REFUSED => fetch(user, &Auth::Google(crate::oauth::access_token(app, user, true)?), after, validity, 45),
                r => r,
            }
            .map_err(|e| if e == GOOGLE_REFUSED { crate::oauth::SIGN_IN_AGAIN.to_string() } else { e })?
        } else {
            let password = load_password(user).ok_or("No app password saved. Connect Gmail again in Settings.")?;
            fetch(user, &Auth::Password(password), after, validity, 45)?
        };
        let fresh = with_store(app, |s| {
            let fresh = s.add_alerts(&got.alerts).unwrap_or_default();
            let _ = s.put_meta("mailLastUid", &got.last_uid.max(after).to_string());
            let _ = s.put_meta("mailUidValidity", &got.uid_validity.to_string());
            fresh
        })
        .unwrap_or_default();
        Ok::<_, String>(fresh)
    })();
    CHECKING.store(false, Ordering::SeqCst);
    with_store(app, |s| {
        let _ = s.put_meta("mailLastCheck", &now_ms().to_string());
        let _ = s.put_meta("mailLastError", result.as_ref().err().map(|e| e.as_str()).unwrap_or(""));
    });
    let fresh = result?;
    if !fresh.is_empty() {
        use tauri_plugin_notification::NotificationExt;
        let (title, body) = if fresh.len() == 1 {
            let a = &fresh[0];
            if a.kind.starts_with("SINPE MOVIL") {
                let what = if a.kind.ends_with("RECIBIDO") { "received" } else { "sent" };
                (format!("SINPE M\u{f3}vil: {} {what}", fmt_amount(a)), format!("{} · {}", if a.merchant.is_empty() { "No memo" } else { a.merchant.as_str() }, a.at.replace('T', " ")))
            } else {
                (format!("BAC: {} at {}", fmt_amount(a), a.merchant), format!("{} ••{} · {}", a.brand, a.last4, a.at.replace('T', " ")))
            }
        } else {
            (format!("{} new BAC movements", fresh.len()), fresh.iter().take(3).map(|a| format!("{} {}", fmt_amount(a), a.merchant)).collect::<Vec<_>>().join(" · "))
        };
        let _ = app.notification().builder().title(title).body(body).show();
    }
    let _ = app.emit("engine:bank-alerts", fresh.len());
    Ok(fresh.len())
}

/// From the engine's tick: check in a background thread so the scheduler never waits on the network.
pub fn check_in_background<R: Runtime>(app: &AppHandle<R>) {
    let Some(user) = crate::engine::mail_user(app) else { return };
    let app = app.clone();
    std::thread::spawn(move || {
        let _ = check(&app, &user);
    });
}

#[tauri::command]
pub fn mail_status<R: Runtime>(app: AppHandle<R>) -> MailStatus {
    let user = crate::engine::mail_user(&app);
    let auth = crate::engine::mail_auth(&app);
    let gc = crate::oauth::client(&app);
    let google_ready = gc.is_some();
    let google_built_in = gc.as_ref().map(|c| c.built_in).unwrap_or(false);
    let google_client_id = gc.filter(|c| !c.built_in).map(|c| c.id);
    with_store(&app, |s| {
        let all = s.alerts(None).unwrap_or_default();
        MailStatus {
            connected: user.as_deref().map(|u| auth != "google" || crate::oauth::has_sign_in(u)).unwrap_or(false),
            user: user.clone(),
            last_check: s.get_meta("mailLastCheck").and_then(|v| v.parse().ok()),
            last_error: s.get_meta("mailLastError").filter(|e| !e.is_empty()),
            waiting: all.iter().filter(|a| a["status"] == "new").count(),
            total: all.len(),
            checking: CHECKING.load(Ordering::SeqCst),
            auth: auth.clone(),
            google_ready,
            google_built_in,
            google_client_id: google_client_id.clone(),
        }
    })
    .unwrap_or(MailStatus { connected: user.is_some(), user, auth, google_ready, google_built_in, google_client_id, ..Default::default() })
}

/// Sign in once to prove the app password works, then remember it (Credential Manager) and fetch.
#[tauri::command]
pub async fn mail_connect<R: Runtime>(app: AppHandle<R>, user: String, password: String) -> Result<usize, String> {
    let user = user.trim().to_lowercase();
    let password: String = password.chars().filter(|c| !c.is_whitespace()).collect();
    if !user.contains('@') {
        return Err("Type your Gmail address.".into());
    }
    let (u, p) = (user.clone(), password.clone());
    tauri::async_runtime::spawn_blocking(move || sign_in_imap(&u, &Auth::Password(p)).map(|mut s| { let _ = s.logout(); }))
        .await
        .map_err(|e| e.to_string())??;
    save_password(&user, &password)?;
    switch_account(&app, &user, "password");
    let a = app.clone();
    tauri::async_runtime::spawn_blocking(move || check(&a, &user)).await.map_err(|e| e.to_string())?
}

/// Remember who reads the alerts. A different mailbox starts its own "already read" counter.
fn switch_account<R: Runtime>(app: &AppHandle<R>, user: &str, auth: &str) {
    let before = crate::engine::mail_user(app);
    if before.as_deref() != Some(user) {
        with_store(app, |s| {
            let _ = s.put_meta("mailLastUid", "0");
            let _ = s.put_meta("mailUidValidity", "0");
        });
    }
    // Moving from an app password to Google (or back): forget the old secret.
    if let Some(b) = before {
        if crate::engine::mail_auth(app) == "password" && auth == "google" {
            forget_password(&b);
        }
    }
    crate::engine::set_mail_user(app, Some(user.to_string()), Some(auth));
}

/// "Sign in with Google": opens your browser, waits for you to allow access, then checks right away.
#[tauri::command]
pub async fn mail_google_sign_in<R: Runtime>(app: AppHandle<R>) -> Result<usize, String> {
    let a = app.clone();
    let email = tauri::async_runtime::spawn_blocking(move || crate::oauth::sign_in(&a)).await.map_err(|e| e.to_string())??;
    // Prove Gmail takes it before calling it connected.
    let (a, e) = (app.clone(), email.clone());
    tauri::async_runtime::spawn_blocking(move || {
        let token = crate::oauth::access_token(&a, &e, false)?;
        sign_in_imap(&e, &Auth::Google(token)).map(|mut s| { let _ = s.logout(); })
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| if e == GOOGLE_REFUSED { "Gmail didn't accept the Google sign-in. Make sure you ticked “Read, compose, send and permanently delete all your email from Gmail” on Google's screen (the app only reads BAC's emails).".to_string() } else { e })?;
    switch_account(&app, &email, "google");
    tauri::async_runtime::spawn_blocking(move || check(&app, &email)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn mail_google_cancel() {
    crate::oauth::cancel();
}

/// Save (or clear, with an empty id) your own Google client, for copies of the app without one built in.
#[tauri::command]
pub fn mail_google_client<R: Runtime>(app: AppHandle<R>, id: String, secret: String) -> Result<(), String> {
    let id = id.trim().to_string();
    if id.is_empty() {
        crate::engine::set_google_client(&app, None, None);
        return Ok(());
    }
    if !crate::oauth::valid_client_id(&id) {
        return Err("That isn't a Google client ID. It ends in .apps.googleusercontent.com.".into());
    }
    let secret = secret.trim().to_string();
    crate::engine::set_google_client(&app, Some(id), (!secret.is_empty()).then_some(secret));
    Ok(())
}

#[tauri::command]
pub async fn mail_check_now<R: Runtime>(app: AppHandle<R>) -> Result<usize, String> {
    let user = crate::engine::mail_user(&app).ok_or("Gmail isn't connected.")?;
    tauri::async_runtime::spawn_blocking(move || check(&app, &user)).await.map_err(|e| e.to_string())?
}

/// Forget the sign-in on this PC. A Google sign-in is also revoked at Google.
#[tauri::command]
pub async fn mail_disconnect<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    if let Some(u) = crate::engine::mail_user(&app) {
        if crate::engine::mail_auth(&app) == "google" {
            let u2 = u.clone();
            let _ = tauri::async_runtime::spawn_blocking(move || crate::oauth::sign_out(&u2)).await;
        }
        forget_password(&u);
    }
    crate::engine::set_mail_user(&app, None, None);
    Ok(())
}

#[tauri::command]
pub fn bank_alerts<R: Runtime>(app: AppHandle<R>, status: Option<String>) -> Vec<serde_json::Value> {
    with_store(&app, |s| s.alerts(status.as_deref()).unwrap_or_default()).unwrap_or_default()
}

#[tauri::command]
pub fn bank_alert_resolve<R: Runtime>(app: AppHandle<R>, id: String, status: String, tx_id: Option<String>) -> Result<(), String> {
    if !["new", "logged", "duplicate", "dismissed"].contains(&status.as_str()) {
        return Err("Unknown status".into());
    }
    with_store(&app, |s| s.resolve_alert(&id, &status, tx_id.as_deref()).map(|_| ()).map_err(|e| e.to_string())).unwrap_or_else(|| Err("Database unavailable".into()))
}

#[cfg(test)]
mod live {
    /// Run with: cargo test -- --ignored gmail_tls (needs internet). Checks TLS + greeting only, no sign-in.
    #[test]
    #[ignore]
    fn gmail_tls() {
        let c = super::connect().expect("connect");
        drop(c);
    }
}
