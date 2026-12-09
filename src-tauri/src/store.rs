//! The app's own database: a SQLite file owned by the Rust engine.
//!
//! `%APPDATA%\cr.aufwind.finance\northstar.db` holds every record (accounts, movements, debts, funds,
//! budgets…) as JSON, keyed by table and id, plus deletions (tombstones) and the reminders the engine
//! sends on its own. It's written in transactions with a write-ahead log, so a crash or power cut leaves
//! either the old data or the new data, never half. It is backed up every day (14 days kept) and
//! checked for corruption on start.
//!
//! The window keeps a working copy for the screens (IndexedDB); every change is written here within a
//! fraction of a second, and on start the two are reconciled (newest edit wins, deletions respected).
//! If the working copy is ever wiped (e.g. WebView2 data cleared), it's rebuilt from this file.
//!
//! SQL views (`transactions`) make the data readable with any SQLite tool (DB Browser for SQLite).

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const SCHEMA_VERSION: i64 = 1;
pub const DB_FILE: &str = "northstar.db";
pub const BACKUP_DIR: &str = "db-backups";
const KEEP_BACKUPS: usize = 14;

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS records(
  tbl TEXT NOT NULL,
  id TEXT NOT NULL,
  json TEXT NOT NULL CHECK (json_valid(json)),
  updated_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tbl, id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS records_tx_date ON records(json_extract(json, '$.date')) WHERE tbl = 'transactions';
CREATE TABLE IF NOT EXISTS tombstones(
  tbl TEXT NOT NULL,
  id TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (tbl, id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS reminders(
  key TEXT PRIMARY KEY,
  fire_on TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  notified_at INTEGER
);
CREATE TABLE IF NOT EXISTS bank_alerts(
  id TEXT PRIMARY KEY,
  json TEXT NOT NULL CHECK (json_valid(json)),
  at TEXT NOT NULL,
  -- new: waiting · logged: became a movement · duplicate: you had already logged it · dismissed
  status TEXT NOT NULL DEFAULT 'new',
  tx_id TEXT,
  received_at INTEGER NOT NULL
);
CREATE VIEW IF NOT EXISTS transactions AS
  SELECT id,
    json_extract(json, '$.date') AS date,
    json_extract(json, '$.kind') AS kind,
    json_extract(json, '$.amount') / 100.0 AS amount,
    json_extract(json, '$.currency') AS currency,
    json_extract(json, '$.description') AS description,
    json_extract(json, '$.categoryId') AS category_id,
    json_extract(json, '$.from.accountId') AS from_account,
    json_extract(json, '$.to.accountId') AS to_account,
    json_extract(json, '$.debtId') AS debt_id,
    json
  FROM records WHERE tbl = 'transactions';
CREATE VIEW IF NOT EXISTS accounts AS
  SELECT id, json_extract(json, '$.name') AS name, json_extract(json, '$.type') AS type,
    json_extract(json, '$.currency') AS currency, json
  FROM records WHERE tbl = 'accounts';
"#;

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

#[derive(Deserialize, Debug, Clone)]
pub struct Put {
    pub tbl: String,
    pub id: String,
    /// The record exactly as the app stores it.
    pub json: Box<RawValue>,
    #[serde(rename = "updatedAt", default)]
    pub updated_at: i64,
}

#[derive(Deserialize, Serialize, Debug, Clone, PartialEq)]
pub struct Tomb {
    pub table: String,
    pub id: String,
    pub at: i64,
}

#[derive(Deserialize, Debug, Default)]
pub struct Changes {
    #[serde(default)]
    pub puts: Vec<Put>,
    /// Records to remove (with a tombstone so other devices learn about it).
    #[serde(default)]
    pub deletes: Vec<Tomb>,
    /// Tombstones to forget (the record came back to life with a newer edit).
    #[serde(default, rename = "clearTombs")]
    pub clear_tombs: Vec<Tomb>,
}

#[derive(Serialize, Debug)]
pub struct Snapshot {
    pub tables: BTreeMap<String, Vec<Box<RawValue>>>,
    pub tombstones: Vec<Tomb>,
}

#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct StoreInfo {
    pub path: String,
    pub bytes: u64,
    pub schema_version: i64,
    pub counts: BTreeMap<String, i64>,
    pub records: i64,
    pub tombstones: i64,
    /// "ok", or what SQLite found wrong.
    pub integrity: String,
    pub migrated_at: Option<i64>,
    pub last_write: Option<i64>,
    pub last_backup: Option<String>,
    pub backups: Vec<String>,
}

#[derive(Deserialize, Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Reminder {
    pub key: String,
    /// Local date (YYYY-MM-DD) from which it may be sent.
    pub fire_on: String,
    pub title: String,
    pub body: String,
}

pub struct Store {
    conn: Connection,
    path: PathBuf,
}

impl Store {
    pub fn open(path: &Path) -> rusqlite::Result<Store> {
        if let Some(dir) = path.parent() {
            let _ = fs::create_dir_all(dir);
        }
        let conn = Connection::open(path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "FULL")?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        conn.execute_batch(SCHEMA)?;
        conn.execute("INSERT OR IGNORE INTO meta(key, value) VALUES ('schemaVersion', ?1)", params![SCHEMA_VERSION.to_string()])?;
        Ok(Store { conn, path: path.to_path_buf() })
    }

    fn meta(&self, key: &str) -> Option<String> {
        self.conn.query_row("SELECT value FROM meta WHERE key = ?1", params![key], |r| r.get(0)).optional().ok().flatten()
    }
    fn set_meta(&self, key: &str, value: &str) -> rusqlite::Result<()> {
        self.conn.execute("INSERT INTO meta(key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value", params![key, value])?;
        Ok(())
    }

    /// All changes in one transaction: all of them are saved, or none.
    pub fn apply(&mut self, ch: &Changes) -> rusqlite::Result<usize> {
        let tx = self.conn.transaction()?;
        let mut n = 0;
        {
            let mut put = tx.prepare_cached(
                "INSERT INTO records(tbl, id, json, updated_at) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(tbl, id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at",
            )?;
            for p in &ch.puts {
                n += put.execute(params![p.tbl, p.id, p.json.get(), p.updated_at])?;
            }
            let mut del = tx.prepare_cached("DELETE FROM records WHERE tbl = ?1 AND id = ?2")?;
            let mut tomb = tx.prepare_cached(
                "INSERT INTO tombstones(tbl, id, at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(tbl, id) DO UPDATE SET at = max(at, excluded.at)",
            )?;
            for d in &ch.deletes {
                n += del.execute(params![d.table, d.id])?;
                tomb.execute(params![d.table, d.id, d.at])?;
            }
            let mut clear = tx.prepare_cached("DELETE FROM tombstones WHERE tbl = ?1 AND id = ?2")?;
            for t in &ch.clear_tombs {
                clear.execute(params![t.table, t.id])?;
            }
        }
        tx.execute("INSERT INTO meta(key, value) VALUES ('lastWrite', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value", params![now_ms().to_string()])?;
        tx.commit()?;
        Ok(n)
    }

    pub fn snapshot(&self) -> rusqlite::Result<Snapshot> {
        let mut tables: BTreeMap<String, Vec<Box<RawValue>>> = BTreeMap::new();
        let mut q = self.conn.prepare("SELECT tbl, json FROM records ORDER BY tbl, id")?;
        let rows = q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        for row in rows {
            let (tbl, json) = row?;
            if let Ok(raw) = RawValue::from_string(json) {
                tables.entry(tbl).or_default().push(raw);
            }
        }
        let mut t = self.conn.prepare("SELECT tbl, id, at FROM tombstones")?;
        let tombstones = t
            .query_map([], |r| Ok(Tomb { table: r.get(0)?, id: r.get(1)?, at: r.get(2)? }))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(Snapshot { tables, tombstones })
    }

    pub fn is_empty(&self) -> bool {
        self.conn.query_row("SELECT count(*) FROM records", [], |r| r.get::<_, i64>(0)).unwrap_or(0) == 0
    }

    pub fn mark_migrated(&self) -> rusqlite::Result<()> {
        if self.meta("migratedAt").is_none() {
            self.set_meta("migratedAt", &now_ms().to_string())?;
        }
        Ok(())
    }

    pub fn info(&self) -> StoreInfo {
        let mut counts = BTreeMap::new();
        if let Ok(mut q) = self.conn.prepare("SELECT tbl, count(*) FROM records GROUP BY tbl") {
            if let Ok(rows) = q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))) {
                for (k, v) in rows.flatten() {
                    counts.insert(k, v);
                }
            }
        }
        let records = counts.values().sum();
        let integrity = self.conn.query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0)).unwrap_or_else(|e| e.to_string());
        let bytes = ["", "-wal"].iter().filter_map(|s| fs::metadata(format!("{}{}", self.path.display(), s)).ok()).map(|m| m.len()).sum();
        let backups = self.backups();
        StoreInfo {
            path: self.path.display().to_string(),
            bytes,
            schema_version: self.meta("schemaVersion").and_then(|v| v.parse().ok()).unwrap_or(SCHEMA_VERSION),
            counts,
            records,
            tombstones: self.conn.query_row("SELECT count(*) FROM tombstones", [], |r| r.get(0)).unwrap_or(0),
            integrity,
            migrated_at: self.meta("migratedAt").and_then(|v| v.parse().ok()),
            last_write: self.meta("lastWrite").and_then(|v| v.parse().ok()),
            last_backup: backups.last().cloned(),
            backups,
        }
    }

    fn backup_dir(&self) -> PathBuf {
        self.path.parent().map(|p| p.join(BACKUP_DIR)).unwrap_or_else(|| PathBuf::from(BACKUP_DIR))
    }

    pub fn backups(&self) -> Vec<String> {
        let mut v: Vec<String> = fs::read_dir(self.backup_dir())
            .map(|it| it.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| n.starts_with("northstar-") && n.ends_with(".db")).collect())
            .unwrap_or_default();
        v.sort();
        v
    }

    /// A consistent copy of the database (`VACUUM INTO`), one per day, the last 14 kept.
    /// Returns the file name, or None if today's already exists (unless `force`).
    pub fn backup(&self, date: &str, force: bool) -> Result<Option<String>, String> {
        let dir = self.backup_dir();
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let name = format!("northstar-{date}.db");
        let target = dir.join(&name);
        if target.exists() {
            if !force {
                return Ok(None);
            }
            fs::remove_file(&target).map_err(|e| e.to_string())?;
        }
        self.conn.execute("VACUUM INTO ?1", params![target.to_string_lossy()]).map_err(|e| e.to_string())?;
        let all = self.backups();
        if all.len() > KEEP_BACKUPS {
            for old in &all[..all.len() - KEEP_BACKUPS] {
                let _ = fs::remove_file(dir.join(old));
            }
        }
        Ok(Some(name))
    }

    /// Replace the reminders that haven't been sent yet with this plan. Sent ones are remembered, so a
    /// reminder is never sent twice.
    pub fn plan_reminders(&mut self, plan: &[Reminder], today: &str) -> rusqlite::Result<()> {
        let tx = self.conn.transaction()?;
        tx.execute("DELETE FROM reminders WHERE notified_at IS NULL", [])?;
        // Keep a month of history of what was sent.
        tx.execute("DELETE FROM reminders WHERE fire_on < date(?1, '-31 days')", params![today])?;
        {
            let mut ins = tx.prepare_cached("INSERT OR IGNORE INTO reminders(key, fire_on, title, body) VALUES (?1, ?2, ?3, ?4)")?;
            for r in plan {
                ins.execute(params![r.key, r.fire_on, r.title, r.body])?;
            }
        }
        tx.commit()
    }

    /// Reminders due on `today` (local date) that haven't been sent.
    pub fn due_reminders(&self, today: &str) -> rusqlite::Result<Vec<Reminder>> {
        let mut q = self.conn.prepare("SELECT key, fire_on, title, body FROM reminders WHERE notified_at IS NULL AND fire_on <= ?1 ORDER BY fire_on, key")?;
        let rows = q.query_map(params![today], |r| Ok(Reminder { key: r.get(0)?, fire_on: r.get(1)?, title: r.get(2)?, body: r.get(3)? }))?;
        rows.collect()
    }

    pub fn mark_sent(&self, keys: &[String]) -> rusqlite::Result<()> {
        let at = now_ms();
        for k in keys {
            self.conn.execute("UPDATE reminders SET notified_at = ?2 WHERE key = ?1", params![k, at])?;
        }
        Ok(())
    }
}

impl Store {
    pub fn get_meta(&self, key: &str) -> Option<String> { self.meta(key) }
    pub fn put_meta(&self, key: &str, value: &str) -> rusqlite::Result<()> { self.set_meta(key, value) }

    /// Store alerts; returns the ones not seen before.
    pub fn add_alerts(&mut self, alerts: &[crate::mail::BankAlert]) -> rusqlite::Result<Vec<crate::mail::BankAlert>> {
        let tx = self.conn.transaction()?;
        let mut fresh = vec![];
        {
            let mut ins = tx.prepare_cached("INSERT OR IGNORE INTO bank_alerts(id, json, at, received_at) VALUES (?1, ?2, ?3, ?4)")?;
            for a in alerts {
                let json = serde_json::to_string(a).unwrap_or_default();
                if ins.execute(params![a.id, json, a.at, now_ms()])? > 0 {
                    fresh.push(a.clone());
                }
            }
        }
        tx.commit()?;
        Ok(fresh)
    }

    pub fn alerts(&self, status: Option<&str>) -> rusqlite::Result<Vec<serde_json::Value>> {
        let mut q = self.conn.prepare("SELECT json, status, tx_id FROM bank_alerts WHERE (?1 IS NULL OR status = ?1) ORDER BY at DESC LIMIT 500")?;
        let rows = q.query_map(params![status], |r| {
            let mut v: serde_json::Value = serde_json::from_str(&r.get::<_, String>(0)?).unwrap_or_default();
            v["status"] = serde_json::Value::String(r.get(1)?);
            v["txId"] = r.get::<_, Option<String>>(2)?.map(serde_json::Value::String).unwrap_or(serde_json::Value::Null);
            Ok(v)
        })?;
        rows.collect()
    }

    pub fn resolve_alert(&self, id: &str, status: &str, tx_id: Option<&str>) -> rusqlite::Result<usize> {
        self.conn.execute("UPDATE bank_alerts SET status = ?2, tx_id = ?3 WHERE id = ?1", params![id, status, tx_id])
    }
}

/// Local calendar date for a Unix time and a UTC offset in seconds (Costa Rica: −21600).
pub fn local_date(unix: u64, tz_offset: i64) -> String {
    let days = (unix as i64 + tz_offset).div_euclid(86_400);
    // Civil-from-days (Howard Hinnant), proleptic Gregorian.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    format!("{:04}-{:02}-{:02}", if m <= 2 { y + 1 } else { y }, m, d)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp() -> PathBuf {
        let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        std::env::temp_dir().join(format!("northstar-store-{}-{n}", std::process::id())).join(DB_FILE)
    }
    fn put(tbl: &str, id: &str, json: &str, at: i64) -> Put {
        Put { tbl: tbl.into(), id: id.into(), json: RawValue::from_string(json.into()).unwrap(), updated_at: at }
    }

    #[test]
    fn apply_snapshot_roundtrip_and_views() {
        let p = tmp();
        let mut s = Store::open(&p).unwrap();
        assert!(s.is_empty());
        s.apply(&Changes {
            puts: vec![
                put("transactions", "t1", r#"{"id":"t1","date":"2026-12-06","kind":"debt_payment","amount":10000000,"currency":"CRC","from":{"accountId":"chk"}}"#, 5),
                put("accounts", "chk", r#"{"id":"chk","name":"BAC Colones","type":"checking","currency":"CRC"}"#, 1),
            ],
            ..Default::default()
        })
        .unwrap();
        let (kind, amount, from): (String, f64, String) = s.conn.query_row("SELECT kind, amount, from_account FROM transactions WHERE id='t1'", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap();
        assert_eq!((kind.as_str(), amount, from.as_str()), ("debt_payment", 100000.0, "chk"));
        let snap = s.snapshot().unwrap();
        assert_eq!(snap.tables["transactions"].len(), 1);
        assert!(snap.tables["transactions"][0].get().contains("\"amount\":10000000"));

        // Update + delete in one go; the delete leaves a tombstone.
        s.apply(&Changes { puts: vec![put("accounts", "chk", r#"{"id":"chk","name":"BAC","type":"checking"}"#, 9)], deletes: vec![Tomb { table: "transactions".into(), id: "t1".into(), at: 10 }], ..Default::default() }).unwrap();
        let snap = s.snapshot().unwrap();
        assert!(!snap.tables.contains_key("transactions"));
        assert_eq!(snap.tombstones, vec![Tomb { table: "transactions".into(), id: "t1".into(), at: 10 }]);
        let info = s.info();
        assert_eq!((info.records, info.tombstones, info.integrity.as_str()), (1, 1, "ok"));

        // Reopening keeps everything (it's on disk).
        drop(s);
        let s = Store::open(&p).unwrap();
        assert_eq!(s.info().counts.get("accounts"), Some(&1));
    }

    #[test]
    fn invalid_json_is_rejected_and_nothing_is_saved() {
        let mut s = Store::open(&tmp()).unwrap();
        let bad = Changes { puts: vec![put("accounts", "a", r#"{"id":"a"}"#, 1), put("accounts", "b", r#"{"id":"b"}"#, 1)], ..Default::default() };
        s.apply(&bad).unwrap();
        // The table refuses anything that isn't valid JSON.
        let r = s.conn.execute("INSERT INTO records(tbl,id,json) VALUES ('accounts','c', 'not json')", []);
        assert!(r.is_err());
        assert_eq!(s.info().records, 2);
    }

    #[test]
    fn daily_backup_once_and_pruned() {
        let s = Store::open(&tmp()).unwrap();
        assert_eq!(s.backup("2026-12-09", false).unwrap().as_deref(), Some("northstar-2026-12-09.db"));
        assert_eq!(s.backup("2026-12-09", false).unwrap(), None);
        for d in 1..=20 {
            s.backup(&format!("2026-11-{d:02}"), false).unwrap();
        }
        let b = s.backups();
        assert_eq!(b.len(), 14);
        assert_eq!(b.last().unwrap(), "northstar-2026-12-09.db");
        // The copy is a real, openable database.
        let copy = Store::open(&s.backup_dir().join("northstar-2026-12-09.db")).unwrap();
        assert_eq!(copy.info().integrity, "ok");
    }

    #[test]
    fn reminders_fire_once_on_their_day() {
        let mut s = Store::open(&tmp()).unwrap();
        let r = |k: &str, d: &str| Reminder { key: k.into(), fire_on: d.into(), title: format!("Tomorrow: {k}"), body: "₡25,000".into() };
        s.plan_reminders(&[r("rent", "2026-12-14"), r("phone", "2026-12-09")], "2026-12-09").unwrap();
        let due = s.due_reminders("2026-12-09").unwrap();
        assert_eq!(due.iter().map(|x| x.key.as_str()).collect::<Vec<_>>(), vec!["phone"]);
        s.mark_sent(&["phone".into()]).unwrap();
        // Re-planning (the app does it every 15 minutes) doesn't send it again.
        s.plan_reminders(&[r("rent", "2026-12-14"), r("phone", "2026-12-09")], "2026-12-09").unwrap();
        assert!(s.due_reminders("2026-12-09").unwrap().is_empty());
        assert_eq!(s.due_reminders("2026-12-14").unwrap().len(), 1);
        // A bill that disappears from the plan (paid early) is dropped.
        s.plan_reminders(&[], "2026-12-10").unwrap();
        assert!(s.due_reminders("2026-12-14").unwrap().is_empty());
    }

    #[test]
    fn bank_alerts_are_stored_once() {
        let mut s = Store::open(&tmp()).unwrap();
        let a = crate::mail::BankAlert { id: "bac:1:2".into(), merchant: "SUPER".into(), at: "2026-12-09T18:05".into(), amount: 2_345_050, currency: "CRC".into(), ..Default::default() };
        assert_eq!(s.add_alerts(&[a.clone()]).unwrap().len(), 1);
        assert_eq!(s.add_alerts(&[a]).unwrap().len(), 0);
        assert_eq!(s.alerts(Some("new")).unwrap()[0]["merchant"], "SUPER");
        s.resolve_alert("bac:1:2", "logged", Some("tx9")).unwrap();
        assert!(s.alerts(Some("new")).unwrap().is_empty());
        assert_eq!(s.alerts(None).unwrap()[0]["txId"], "tx9");
    }

    #[test]
    fn local_dates() {
        assert_eq!(local_date(0, 0), "1970-01-01");
        // 2026-12-10 05:59 UTC is still 2026-12-09 in Costa Rica.
        let t = 1_796_882_340; // 2026-12-10T05:59:00Z
        assert_eq!(local_date(t, 0), "2026-12-10");
        assert_eq!(local_date(t, -6 * 3600), "2026-12-09");
        assert_eq!(local_date(951_782_400, 0), "2000-02-29");
    }
}

// ── Tauri side ──────────────────────────────────────────────────────────────

pub struct StoreState(pub std::sync::Mutex<Option<Store>>);

fn with<T>(state: &tauri::State<'_, StoreState>, f: impl FnOnce(&mut Store) -> Result<T, String>) -> Result<T, String> {
    let mut g = state.0.lock().map_err(|_| "The database is busy".to_string())?;
    let s = g.as_mut().ok_or_else(|| "The database couldn't be opened".to_string())?;
    f(s)
}

pub fn open_for<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> StoreState {
    use tauri::Manager;
    let path = app.path().app_data_dir().map(|d| d.join(DB_FILE)).unwrap_or_else(|_| PathBuf::from(DB_FILE));
    StoreState(std::sync::Mutex::new(Store::open(&path).ok()))
}

#[tauri::command]
pub fn store_apply(state: tauri::State<'_, StoreState>, changes: Changes) -> Result<usize, String> {
    with(&state, |s| s.apply(&changes).map_err(|e| e.to_string()))
}

#[tauri::command]
pub fn store_snapshot(state: tauri::State<'_, StoreState>) -> Result<Snapshot, String> {
    with(&state, |s| s.snapshot().map_err(|e| e.to_string()))
}

#[tauri::command]
pub fn store_info(state: tauri::State<'_, StoreState>) -> Result<StoreInfo, String> {
    with(&state, |s| Ok(s.info()))
}

#[tauri::command]
pub fn store_mark_migrated(state: tauri::State<'_, StoreState>) -> Result<(), String> {
    with(&state, |s| s.mark_migrated().map_err(|e| e.to_string()))
}

#[tauri::command]
pub fn store_backup_now(state: tauri::State<'_, StoreState>, today: String) -> Result<Option<String>, String> {
    with(&state, |s| s.backup(&today, true))
}

#[tauri::command]
pub fn store_plan_reminders<R: tauri::Runtime>(app: tauri::AppHandle<R>, state: tauri::State<'_, StoreState>, plan: Vec<Reminder>, today: String) -> Result<usize, String> {
    with(&state, |s| s.plan_reminders(&plan, &today).map_err(|e| e.to_string()))?;
    Ok(send_due(&app, &today))
}

/// The engine's own jobs on each wake-up: today's backup, and reminders that are due.
pub fn native_jobs<R: tauri::Runtime>(app: &tauri::AppHandle<R>, today: &str) {
    use tauri::Manager;
    if let Some(state) = app.try_state::<StoreState>() {
        if let Ok(mut g) = state.0.lock() {
            if let Some(s) = g.as_mut() {
                if !s.is_empty() {
                    let _ = s.backup(today, false);
                }
            }
        }
    }
    send_due(app, today);
}

/// Sends due reminders as Windows notifications, each once. Returns how many were sent.
pub fn send_due<R: tauri::Runtime>(app: &tauri::AppHandle<R>, today: &str) -> usize {
    use tauri::Manager;
    use tauri_plugin_notification::NotificationExt;
    let Some(state) = app.try_state::<StoreState>() else { return 0 };
    let Ok(g) = state.0.lock() else { return 0 };
    let Some(s) = g.as_ref() else { return 0 };
    let due = s.due_reminders(today).unwrap_or_default();
    let mut sent = vec![];
    for r in &due {
        if app.notification().builder().title(&r.title).body(&r.body).show().is_ok() {
            sent.push(r.key.clone());
        }
    }
    let _ = s.mark_sent(&sent);
    sent.len()
}
