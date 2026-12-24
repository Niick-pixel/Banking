//! The background engine: what makes Northstar Economy keep working when you aren't looking at it.
//!
//! - A tray icon (next to the clock) with a menu: open, add a movement, check now, start with Windows, quit.
//! - Closing the window hides it to the tray instead of quitting, so reminders and automatic fixes keep running.
//! - Starts with Windows (silently, straight to the tray) using the Run key in the registry.
//! - A scheduler thread wakes the app every 15 minutes, right after the PC wakes from sleep, and when the
//!   date changes. Each wake-up is an `engine:tick` event; the app then posts due bills and cuotas, fixes
//!   card and loan payments logged as spending, and sends reminders as Windows notifications.
//!
//! Settings live in `engine.json` in the app's config folder (%APPDATA%\cr.aufwind.finance).

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewWindow, WindowEvent};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_notification::NotificationExt;

/// How often the engine wakes the app on its own.
pub const TICK_EVERY: u64 = 15 * 60;
/// A gap this much longer than one loop means the PC was asleep.
const SLEEP_GAP: u64 = 3 * 60;
/// Launched by Windows at sign-in: start hidden in the tray.
pub const BACKGROUND_ARG: &str = "--background";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct EngineSettings {
    /// Closing the window keeps the engine running in the tray.
    pub close_to_tray: bool,
    /// Whether we already turned on "start with Windows" once (we only do that on first run).
    pub autostart_initialized: bool,
    /// We tell you once that closing the window keeps it running.
    pub tray_notice_shown: bool,
    /// Your UTC offset in seconds (remembered so the first check after sign-in knows your date).
    pub tz_offset: Option<i64>,
    /// Gmail address for BAC alerts (the app password is in Windows Credential Manager).
    pub mail_user: Option<String>,
    /// How Gmail is reached: "google" (Sign in with Google) or "password" (an app password).
    pub mail_auth: Option<String>,
    /// Your own Google client (when this copy of the app has none built in).
    pub google_client_id: Option<String>,
    pub google_client_secret: Option<String>,
}
impl Default for EngineSettings {
    fn default() -> Self {
        Self { close_to_tray: true, autostart_initialized: false, tray_notice_shown: false, tz_offset: None, mail_user: None, mail_auth: None, google_client_id: None, google_client_secret: None }
    }
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    pub running: bool,
    pub close_to_tray: bool,
    pub start_with_windows: bool,
    pub started_in_background: bool,
    pub ticks: u64,
    /// Unix seconds of the last wake-up (0 = none yet).
    pub last_tick: u64,
    pub next_tick: u64,
    pub last_reason: String,
    pub tick_every: u64,
}

#[derive(Serialize, Clone, Debug)]
pub struct Tick {
    pub at: u64,
    /// "start" | "schedule" | "resume" | "new-day" | "manual"
    pub reason: String,
}

pub struct EngineState {
    settings: Mutex<EngineSettings>,
    status: Mutex<EngineStatus>,
    path: PathBuf,
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn load(path: &PathBuf) -> EngineSettings {
    fs::read_to_string(path).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

fn store(path: &PathBuf, s: &EngineSettings) {
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    if let Ok(json) = serde_json::to_string_pretty(s) {
        let _ = fs::write(path, json);
    }
}

/// Decide whether the scheduler should wake the app now. Pure, so it can be tested.
/// `tz_offset` is the local UTC offset in seconds (the app reports it), used to notice a new day.
pub fn due_reason(now: u64, last_tick: u64, last_loop: u64, tz_offset: i64) -> Option<&'static str> {
    if last_tick == 0 {
        return Some("start");
    }
    if now.saturating_sub(last_loop) > SLEEP_GAP + 60 {
        return Some("resume");
    }
    let day = |t: u64| (t as i64 + tz_offset).div_euclid(86_400);
    if day(now) != day(last_tick) {
        return Some("new-day");
    }
    if now.saturating_sub(last_tick) >= TICK_EVERY {
        return Some("schedule");
    }
    None
}

pub fn show_main<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window("main") {
        // The app draws its own title strip; make sure the native bar is off whatever was restored.
        let _ = w.set_decorations(false);
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

pub fn tick<R: Runtime>(app: &AppHandle<R>, reason: &str) {
    let at = now();
    if let Some(state) = app.try_state::<EngineState>() {
        let mut st = state.status.lock().unwrap();
        st.ticks += 1;
        st.last_tick = at;
        st.next_tick = at + TICK_EVERY;
        st.last_reason = reason.to_string();
    }
    let _ = app.emit("engine:tick", Tick { at, reason: reason.to_string() });
    // Jobs the engine does itself, window or not: today's database backup and due reminders.
    let today = crate::store::local_date(at, TZ_OFFSET.load(std::sync::atomic::Ordering::Relaxed));
    crate::store::native_jobs(app, &today);
    crate::mail::check_in_background(app);
}

pub fn mail_user<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    app.try_state::<EngineState>()?.settings.lock().ok()?.mail_user.clone()
}

/// "google" or "password" (older setups without the field used an app password).
pub fn mail_auth<R: Runtime>(app: &AppHandle<R>) -> String {
    app.try_state::<EngineState>()
        .and_then(|st| st.settings.lock().ok().and_then(|s| s.mail_auth.clone()))
        .unwrap_or_else(|| "password".into())
}

pub fn set_mail_user<R: Runtime>(app: &AppHandle<R>, user: Option<String>, auth: Option<&str>) {
    if let Some(state) = app.try_state::<EngineState>() {
        let mut s = state.settings.lock().unwrap();
        s.mail_user = user;
        s.mail_auth = auth.map(String::from);
        store(&state.path, &s);
    }
}

pub fn google_client<R: Runtime>(app: &AppHandle<R>) -> (Option<String>, Option<String>) {
    app.try_state::<EngineState>()
        .and_then(|st| st.settings.lock().ok().map(|s| (s.google_client_id.clone(), s.google_client_secret.clone())))
        .unwrap_or((None, None))
}

pub fn set_google_client<R: Runtime>(app: &AppHandle<R>, id: Option<String>, secret: Option<String>) {
    if let Some(state) = app.try_state::<EngineState>() {
        let mut s = state.settings.lock().unwrap();
        s.google_client_id = id;
        s.google_client_secret = secret;
        store(&state.path, &s);
    }
}

pub static TZ_OFFSET: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);

fn start_scheduler<R: Runtime>(app: AppHandle<R>) {
    std::thread::spawn(move || {
        // Give the web app a moment to load and subscribe before the first wake-up.
        std::thread::sleep(Duration::from_secs(5));
        let mut last_loop = now();
        loop {
            let t = now();
            let last_tick = app.try_state::<EngineState>().map(|s| s.status.lock().unwrap().last_tick).unwrap_or(0);
            if let Some(reason) = due_reason(t, last_tick, last_loop, TZ_OFFSET.load(std::sync::atomic::Ordering::Relaxed)) {
                tick(&app, reason);
            }
            last_loop = t;
            std::thread::sleep(Duration::from_secs(60));
        }
    });
}

fn build_tray<R: Runtime>(app: &AppHandle<R>, autostart_on: bool) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Northstar Economy", true, None::<&str>)?;
    let add = MenuItem::with_id(app, "add", "Add a movement…", true, None::<&str>)?;
    let check = MenuItem::with_id(app, "check", "Check bills and payments now", true, None::<&str>)?;
    let auto = CheckMenuItem::with_id(app, "autostart", "Start with Windows", true, autostart_on, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit (stops reminders)", true, None::<&str>)?;
    let sep = || PredefinedMenuItem::separator(app);
    let menu = Menu::with_items(app, &[&open, &add, &check, &sep()?, &auto, &sep()?, &quit])?;
    let auto_item = auto.clone();
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Northstar Economy")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "open" => show_main(app),
            "add" => {
                show_main(app);
                let _ = app.emit("engine:quick-add", ());
            }
            "check" => tick(app, "manual"),
            "autostart" => {
                let al = app.autolaunch();
                let on = al.is_enabled().unwrap_or(false);
                let _ = if on { al.disable() } else { al.enable() };
                let _ = auto_item.set_checked(al.is_enabled().unwrap_or(!on));
                let _ = app.emit("engine:changed", ());
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

/// Called from the builder's `setup`.
pub fn setup<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let path = app.path().app_config_dir().map(|d| d.join("engine.json")).unwrap_or_else(|_| PathBuf::from("engine.json"));
    let mut settings = load(&path);
    app.manage(crate::store::open_for(app));
    if let Some(off) = settings.tz_offset {
        TZ_OFFSET.store(off, std::sync::atomic::Ordering::Relaxed);
    }
    let background = std::env::args().any(|a| a == BACKGROUND_ARG);

    // First run: start with Windows, quietly in the tray. You can turn it off from the tray or Settings.
    if !settings.autostart_initialized {
        let _ = app.autolaunch().enable();
        settings.autostart_initialized = true;
        store(&path, &settings);
    }
    let autostart_on = app.autolaunch().is_enabled().unwrap_or(false);
    app.manage(EngineState {
        status: Mutex::new(EngineStatus {
            running: true,
            close_to_tray: settings.close_to_tray,
            start_with_windows: autostart_on,
            started_in_background: background,
            tick_every: TICK_EVERY,
            ..Default::default()
        }),
        settings: Mutex::new(settings),
        path,
    });
    build_tray(app, autostart_on)?;
    if !background {
        show_main(app);
    }
    start_scheduler(app.clone());
    Ok(())
}

/// Window close → hide to the tray (when that's on). The first time, say so.
pub fn on_window_event<R: Runtime>(window: &tauri::Window<R>, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        let app = window.app_handle();
        let Some(state) = app.try_state::<EngineState>() else { return };
        let mut s = state.settings.lock().unwrap();
        if !s.close_to_tray {
            return;
        }
        api.prevent_close();
        let _ = window.hide();
        if !s.tray_notice_shown {
            s.tray_notice_shown = true;
            store(&state.path, &s);
            let _ = app
                .notification()
                .builder()
                .title("Northstar Economy is still running")
                .body("It keeps checking bills and payments in the tray, next to the clock. Right-click the icon to quit.")
                .show();
        }
    }
}

#[tauri::command]
pub fn engine_status<R: Runtime>(app: AppHandle<R>, state: tauri::State<'_, EngineState>) -> EngineStatus {
    let mut st = state.status.lock().unwrap().clone();
    st.start_with_windows = app.autolaunch().is_enabled().unwrap_or(false);
    st.close_to_tray = state.settings.lock().unwrap().close_to_tray;
    st
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineChange {
    pub close_to_tray: Option<bool>,
    pub start_with_windows: Option<bool>,
    /// Local UTC offset in seconds, so "a new day" means your day.
    pub tz_offset: Option<i64>,
    /// Tray tooltip, e.g. "₡1.09M available · 2 bills this week".
    pub tooltip: Option<String>,
}

#[tauri::command]
pub fn engine_set<R: Runtime>(app: AppHandle<R>, state: tauri::State<'_, EngineState>, change: EngineChange) -> Result<EngineStatus, String> {
    if let Some(v) = change.close_to_tray {
        let mut s = state.settings.lock().unwrap();
        s.close_to_tray = v;
        store(&state.path, &s);
    }
    if let Some(v) = change.start_with_windows {
        let al = app.autolaunch();
        if v { al.enable() } else { al.disable() }.map_err(|e| e.to_string())?;
    }
    if let Some(off) = change.tz_offset {
        TZ_OFFSET.store(off, std::sync::atomic::Ordering::Relaxed);
        let mut s = state.settings.lock().unwrap();
        if s.tz_offset != Some(off) {
            s.tz_offset = Some(off);
            store(&state.path, &s);
        }
    }
    if let Some(text) = change.tooltip {
        if let Some(tray) = app.tray_by_id("main") {
            let _ = tray.set_tooltip(Some(text));
        }
    }
    Ok(engine_status(app, state))
}

#[tauri::command]
pub fn engine_check_now<R: Runtime>(app: AppHandle<R>) {
    tick(&app, "manual");
}

#[tauri::command]
pub fn window_visible<R: Runtime>(window: WebviewWindow<R>) -> bool {
    window.is_visible().unwrap_or(true) && !window.is_minimized().unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_wake_is_immediate() {
        assert_eq!(due_reason(1_000_000, 0, 1_000_000, 0), Some("start"));
    }

    #[test]
    fn wakes_every_fifteen_minutes() {
        let t0 = 1_765_300_000; // a weekday, mid-day UTC
        assert_eq!(due_reason(t0 + 60, t0, t0, 0), None);
        assert_eq!(due_reason(t0 + TICK_EVERY - 1, t0, t0 + TICK_EVERY - 61, 0), None);
        assert_eq!(due_reason(t0 + TICK_EVERY, t0, t0 + TICK_EVERY - 60, 0), Some("schedule"));
    }

    #[test]
    fn wakes_after_sleep() {
        let t0 = 1_765_300_000;
        assert_eq!(due_reason(t0 + 600, t0, t0 + 60, 0), Some("resume"));
    }

    #[test]
    fn wakes_on_a_new_local_day() {
        // Costa Rica is UTC−6: 23:59 → 00:00 local.
        let cr = -6 * 3600;
        let midnight_utc_of_local = 1_765_324_800 + 6 * 3600; // 2025-12-10 00:00 local
        let before = midnight_utc_of_local - 60;
        assert_eq!(due_reason(midnight_utc_of_local, before, before, cr), Some("new-day"));
        // The same instant isn't a new day in UTC terms (it's 06:00 UTC, the UTC day changed 6h earlier).
        assert_eq!(due_reason(midnight_utc_of_local, before, before, 0), None);
    }

    #[test]
    fn settings_default_and_partial_json() {
        let s: EngineSettings = serde_json::from_str("{\"closeToTray\": false}").unwrap();
        assert!(!s.close_to_tray && !s.autostart_initialized);
        assert_eq!(EngineSettings::default().close_to_tray, true);
    }
}
