/**
 * The app's own database (SQLite, owned by the Rust engine: src-tauri/src/store.rs).
 *
 * On the desktop, SQLite is the durable copy of your data. The window keeps a working copy (IndexedDB)
 * so screens update instantly; this module keeps the two identical:
 *
 * - every change in the working copy is written to SQLite a moment later (in one transaction);
 * - deletions are noted synchronously first, so a crash can't bring a deleted record back;
 * - on start and on every engine wake-up both copies are reconciled with the same rule the data folder
 *   uses (newest edit wins, deletions respected): the first time this moves everything into SQLite,
 *   and if the working copy was ever wiped it's rebuilt from SQLite.
 */
import type { AufwindDB } from './db';
import { canonical, emptySnapshot, mergeSnapshots, SYNCED_TABLES, type Snapshot, type SyncedTable, type Tomb, type VaultRecord } from '../sync/vault';
import { isTauri } from '../sync/backends';

export interface NativePut { tbl: string; id: string; json: VaultRecord; updatedAt: number }
export interface NativeChanges { puts: NativePut[]; deletes: Tomb[]; clearTombs: Tomb[] }
export interface LocalChanges { puts: Partial<Record<SyncedTable, VaultRecord[]>>; deletes: Partial<Record<SyncedTable, string[]>>; tombstones: Tomb[] }
export interface StoreInfo {
  path: string; bytes: number; schemaVersion: number; counts: Record<string, number>; records: number; tombstones: number;
  integrity: string; migratedAt: number | null; lastWrite: number | null; lastBackup: string | null; backups: string[];
}

const tkey = (t: { table: string; id: string }) => `${t.table}|${t.id}`;

/**
 * What each side needs so both end up equal to the merge of the two. Pure (tested).
 */
export function reconcile(local: Snapshot, native: Snapshot, now = Date.now()): { toNative: NativeChanges; toLocal: LocalChanges; merged: Snapshot } {
  const { data: merged } = mergeSnapshots(local, native, Number.MAX_SAFE_INTEGER, now);
  const toNative: NativeChanges = { puts: [], deletes: [], clearTombs: [] };
  const toLocal: LocalChanges = { puts: {}, deletes: {}, tombstones: [] };
  const mergedTombs = new Map(merged.tombstones.map((t) => [tkey(t), t]));
  for (const table of SYNCED_TABLES) {
    const M = new Map(merged.tables[table].map((r) => [r.id, r]));
    const N = new Map(native.tables[table].map((r) => [r.id, r]));
    const L = new Map(local.tables[table].map((r) => [r.id, r]));
    for (const [id, r] of M) {
      const n = N.get(id);
      if (!n || canonical(n) !== canonical(r)) toNative.puts.push({ tbl: table, id, json: r, updatedAt: r.updatedAt ?? 0 });
      const l = L.get(id);
      if (!l || canonical(l) !== canonical(r)) (toLocal.puts[table] ??= []).push(r);
    }
    for (const id of N.keys()) if (!M.has(id)) toNative.deletes.push(mergedTombs.get(`${table}|${id}`) ?? { table, id, at: now });
    for (const id of L.keys()) if (!M.has(id)) (toLocal.deletes[table] ??= []).push(id);
  }
  const nativeTombs = new Map(native.tombstones.map((t) => [tkey(t), t]));
  for (const t of merged.tombstones) {
    const n = nativeTombs.get(tkey(t));
    if (!n || n.at !== t.at) if (!toNative.deletes.some((d) => tkey(d) === tkey(t))) toNative.deletes.push(t);
  }
  for (const t of native.tombstones) if (!mergedTombs.has(tkey(t))) toNative.clearTombs.push(t);
  const localTombs = new Set(local.tombstones.map((t) => `${tkey(t)}|${t.at}`));
  toLocal.tombstones = merged.tombstones.filter((t) => !localTombs.has(`${tkey(t)}|${t.at}`));
  return { toNative, toLocal, merged };
}

export const changeCount = (c: NativeChanges) => c.puts.length + c.deletes.length + c.clearTombs.length;

// ── Talking to the engine ─────────────────────────────────────────────────

const invoke = async <T,>(cmd: string, args?: Record<string, unknown>) => (await import('@tauri-apps/api/core')).invoke<T>(cmd, args);

export async function storeInfo(): Promise<StoreInfo | null> {
  if (!isTauri()) return null;
  try { return await invoke<StoreInfo>('store_info'); } catch { return null; }
}
export async function backupNow(today: string): Promise<string | null> {
  return invoke<string | null>('store_backup_now', { today });
}

const PENDING_DELETES = 'northstar.native.pendingDeletes';
function pendingDeletes(): Tomb[] { try { return JSON.parse(localStorage.getItem(PENDING_DELETES) ?? '[]'); } catch { return []; } }
function setPendingDeletes(t: Tomb[]) { try { localStorage.setItem(PENDING_DELETES, JSON.stringify(t)); } catch { /* full or blocked */ } }

export type MirrorStatus = { phase: 'off' | 'starting' | 'ok' | 'error'; info?: StoreInfo | null; message?: string; lastSaved?: number };
type Listener = (s: MirrorStatus) => void;

/**
 * Keeps SQLite equal to the working copy. One per app.
 */
export class NativeMirror {
  status: MirrorStatus = { phase: 'off' };
  private queued = new Map<string, Set<string>>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private applying = false;
  private flushing: Promise<void> | null = null;
  private listeners = new Set<Listener>();
  private unhook: (() => void)[] = [];

  constructor(private db: AufwindDB, private call: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T> = invoke) {}

  subscribe(fn: Listener) { this.listeners.add(fn); fn(this.status); return () => { this.listeners.delete(fn); }; }
  private emit(p: Partial<MirrorStatus>) { this.status = { ...this.status, ...p }; this.listeners.forEach((l) => l(this.status)); }

  /** Start mirroring. Returns what the first reconcile did. */
  async start(): Promise<{ migrated: number; restored: number }> {
    this.emit({ phase: 'starting' });
    this.installHooks();
    const r = await this.reconcileNow();
    await this.call('store_mark_migrated');
    this.emit({ phase: 'ok', info: await this.call<StoreInfo>('store_info').catch(() => null) });
    return r;
  }
  stop() { this.unhook.forEach((u) => u()); this.unhook = []; if (this.timer) clearTimeout(this.timer); }

  private installHooks() {
    for (const name of SYNCED_TABLES) {
      const t = this.db.table(name);
      const touch = (id: unknown) => { if (!this.applying && id != null) this.queue(name, String(id)); };
      const creating = (primKey: unknown, obj: { id?: unknown }) => touch(primKey ?? obj?.id);
      const updating = (_mods: unknown, primKey: unknown) => touch(primKey);
      const deleting = (primKey: unknown) => {
        if (this.applying) return;
        // Noted synchronously: even if the app closes right now, the delete isn't lost.
        setPendingDeletes([...pendingDeletes(), { table: name, id: String(primKey), at: Date.now() }]);
        this.queue(name, String(primKey));
      };
      t.hook('creating', creating); t.hook('updating', updating); t.hook('deleting', deleting);
      this.unhook.push(() => { t.hook('creating').unsubscribe(creating); t.hook('updating').unsubscribe(updating); t.hook('deleting').unsubscribe(deleting); });
    }
  }

  private queue(table: string, id: string) {
    let s = this.queued.get(table);
    if (!s) this.queued.set(table, (s = new Set()));
    s.add(id);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), 250);
  }

  /** Write queued changes to SQLite (reading each record as it is now, after its transaction committed). */
  flush(): Promise<void> {
    if (this.flushing) return this.flushing.then(() => this.flush());
    const run = (async () => {
      {
        const batch = this.queued; this.queued = new Map();
        const dels = pendingDeletes();
        const changes: NativeChanges = { puts: [], deletes: [], clearTombs: [] };
        for (const [table, ids] of batch) {
          const list = [...ids];
          const rows = await this.db.table(table).bulkGet(list) as (VaultRecord | undefined)[];
          rows.forEach((r, i) => {
            if (r) changes.puts.push({ tbl: table, id: list[i]!, json: r, updatedAt: r.updatedAt ?? 0 });
            else { const d = dels.find((x) => x.table === table && x.id === list[i]); changes.deletes.push(d ?? { table, id: list[i]!, at: Date.now() }); }
          });
        }
        // A record deleted and then created again (undo) is a put, not a delete.
        const sent = new Set(changes.deletes.map(tkey));
        for (const d of dels) if (!sent.has(tkey(d)) && !changes.puts.some((p) => p.tbl === d.table && p.id === d.id)) changes.deletes.push(d);
        if (!changeCount(changes)) return;
        try {
          await this.call('store_apply', { changes });
          const done = new Set(changes.deletes.map((d) => `${tkey(d)}|${d.at}`));
          setPendingDeletes(pendingDeletes().filter((d) => !done.has(`${tkey(d)}|${d.at}`)));
          this.emit({ phase: 'ok', lastSaved: Date.now(), message: undefined });
        } catch (e) {
          // Put them back; the next change or wake-up retries.
          for (const [table, ids] of batch) for (const id of ids) { let s = this.queued.get(table); if (!s) this.queued.set(table, (s = new Set())); s.add(id); }
          this.emit({ phase: 'error', message: String(e) });
        }
      }
    })();
    // Cleared after it's set (the run may finish synchronously when there's nothing to write).
    const done = run.finally(() => { if (this.flushing === done) this.flushing = null; });
    this.flushing = done;
    return done;
  }

  private async localSnapshot(): Promise<Snapshot> {
    const s = emptySnapshot();
    await this.db.transaction('r', [...SYNCED_TABLES.map((t) => this.db.table(t)), this.db.tombstones], async () => {
      for (const t of SYNCED_TABLES) s.tables[t] = await this.db.table(t).toArray();
      s.tombstones = await this.db.tombstones.toArray();
    });
    s.tombstones.push(...pendingDeletes());
    return s;
  }

  /** Make both copies equal. Returns how many records went to SQLite and how many came back from it. */
  async reconcileNow(): Promise<{ migrated: number; restored: number }> {
    await this.flush();
    const [local, nativeRaw] = await Promise.all([this.localSnapshot(), this.call<{ tables: Record<string, VaultRecord[]>; tombstones: Tomb[] }>('store_snapshot')]);
    const native = emptySnapshot();
    for (const t of SYNCED_TABLES) native.tables[t] = nativeRaw.tables[t] ?? [];
    native.tombstones = nativeRaw.tombstones ?? [];
    const { toNative, toLocal } = reconcile(local, native);
    if (changeCount(toNative)) await this.call('store_apply', { changes: toNative });
    let restored = 0;
    const tables = SYNCED_TABLES.filter((t) => toLocal.puts[t]?.length || toLocal.deletes[t]?.length);
    if (tables.length || toLocal.tombstones.length) {
      this.applying = true;
      try {
        await this.db.transaction('rw', [...tables.map((t) => this.db.table(t)), this.db.tombstones], async () => {
          for (const t of tables) {
            if (toLocal.puts[t]?.length) { await this.db.table(t).bulkPut(toLocal.puts[t]!); restored += toLocal.puts[t]!.length; }
            if (toLocal.deletes[t]?.length) await this.db.table(t).bulkDelete(toLocal.deletes[t]!);
          }
          if (toLocal.tombstones.length) await this.db.tombstones.bulkPut(toLocal.tombstones);
        });
      } finally { this.applying = false; }
    }
    // Deletions now recorded on both sides.
    setPendingDeletes([]);
    this.emit({ lastSaved: Date.now() });
    return { migrated: toNative.puts.length, restored };
  }

  fail(message: string) { this.emit({ phase: 'error', message }); }
  async refreshInfo() { this.emit({ info: await this.call<StoreInfo>('store_info').catch(() => null) }); }
}

let mirror: NativeMirror | null = null;
export const getMirror = () => mirror;

/**
 * Desktop only: open the app's database and bring both copies in line before the screens load.
 * Never blocks start-up for long: after 8 seconds the app opens and this finishes in the background.
 */
export async function bootNative(db: AufwindDB): Promise<void> {
  if (!isTauri()) return;
  mirror = new NativeMirror(db);
  const run = mirror.start().then(({ migrated, restored }) => {
    const note = restored && !migrated ? `Your data was rebuilt from the app's database (${restored} records).`
      : migrated > 50 ? `Your data now lives in the app's own database too (${migrated} records saved).` : null;
    if (note) setTimeout(() => window.dispatchEvent(new CustomEvent('northstar:toast', { detail: note })), 2500);
  }).catch((e) => { mirror?.fail(String(e)); console.error('Native store', e); });
  await Promise.race([run, new Promise((r) => setTimeout(r, 8000))]);
}
