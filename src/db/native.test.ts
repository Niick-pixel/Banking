import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { AufwindDB } from './db';
import { NativeMirror, reconcile } from './native';
import { emptySnapshot, type Snapshot, type Tomb, type VaultRecord } from '../sync/vault';
import { account, crc, tx } from '../test/factories';
import { planReminders } from '../app/reminders';

if (typeof localStorage === 'undefined') {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear() };
}

const snap = (accounts: VaultRecord[] = [], tombstones: Tomb[] = []): Snapshot => { const s = emptySnapshot(); s.tables.accounts = accounts; s.tombstones = tombstones; return s; };
const acc = (id: string, updatedAt: number, name = id) => ({ id, name, updatedAt });

describe('reconcile', () => {
  it('first run: everything goes into SQLite, nothing comes back', () => {
    const r = reconcile(snap([acc('a', 1), acc('b', 1)]), snap());
    expect(r.toNative.puts.map((p) => p.id)).toEqual(['a', 'b']);
    expect(r.toLocal.puts.accounts).toBeUndefined();
  });
  it('wiped working copy: rebuilt from SQLite', () => {
    const r = reconcile(snap(), snap([acc('a', 1)]));
    expect(r.toLocal.puts.accounts!.map((x) => x.id)).toEqual(['a']);
    expect(r.toNative.puts).toEqual([]);
  });
  it('newest edit wins on each side', () => {
    const r = reconcile(snap([acc('a', 5, 'new'), acc('b', 1, 'old')]), snap([acc('a', 2, 'old'), acc('b', 9, 'newer')]));
    expect(r.toNative.puts.map((p) => [p.id, p.json.name])).toEqual([['a', 'new']]);
    expect(r.toLocal.puts.accounts!.map((x) => [x.id, x.name])).toEqual([['b', 'newer']]);
  });
  it('a deletion on either side wins over an older record', () => {
    const r = reconcile(snap([acc('a', 1)], [{ table: 'accounts', id: 'b', at: 5 }]), snap([acc('b', 2)], [{ table: 'accounts', id: 'a', at: 3 }]), 10);
    expect(r.toNative.deletes.map((d) => d.id).sort()).toEqual(['b']);
    expect(r.toLocal.deletes.accounts).toEqual(['a']);
    expect(r.merged.tables.accounts).toEqual([]);
  });
  it('in sync: nothing to do', () => {
    const s = snap([acc('a', 1)]);
    const r = reconcile(s, s);
    expect(r.toNative).toEqual({ puts: [], deletes: [], clearTombs: [] });
    expect(r.toLocal.puts).toEqual({});
  });
});

/** A stand-in for the Rust store, same contract. */
function fakeEngine() {
  const rows = new Map<string, { tbl: string; json: VaultRecord }>();
  const tombs = new Map<string, Tomb>();
  const calls: string[] = [];
  const call = async <T,>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
    calls.push(cmd);
    if (cmd === 'store_apply') {
      const c = args!.changes as { puts: { tbl: string; id: string; json: VaultRecord }[]; deletes: Tomb[]; clearTombs: Tomb[] };
      for (const p of c.puts) rows.set(`${p.tbl}|${p.id}`, { tbl: p.tbl, json: JSON.parse(JSON.stringify(p.json)) });
      for (const d of c.deletes) { rows.delete(`${d.table}|${d.id}`); tombs.set(`${d.table}|${d.id}`, d); }
      for (const t of c.clearTombs) tombs.delete(`${t.table}|${t.id}`);
      return c.puts.length as T;
    }
    if (cmd === 'store_snapshot') {
      const tables: Record<string, VaultRecord[]> = {};
      for (const r of rows.values()) (tables[r.tbl] ??= []).push(r.json);
      return { tables, tombstones: [...tombs.values()] } as T;
    }
    if (cmd === 'store_info') return { records: rows.size } as T;
    return undefined as T;
  };
  return { rows, tombs, call, calls };
}

let n = 0;
let d: AufwindDB;
beforeEach(async () => { d = new AufwindDB(`native-${++n}`); await d.open(); localStorage.clear(); });
const settle = () => new Promise((r) => setTimeout(r, 400));

describe('NativeMirror', () => {
  it('moves existing data in on first start, then mirrors adds, edits and deletes', async () => {
    await d.accounts.put(account('chk', 'checking'));
    await d.transactions.put(tx({ id: 't1', kind: 'expense', date: '2026-12-01', from: { accountId: 'chk' }, amount: crc(5_000), categoryId: 'food' }));
    const e = fakeEngine();
    const m = new NativeMirror(d, e.call);
    expect(await m.start()).toEqual({ migrated: 2, restored: 0 });
    expect(e.rows.size).toBe(2);

    await d.transactions.put(tx({ id: 't2', kind: 'income', date: '2026-12-02', to: { accountId: 'chk' }, amount: crc(600_000), categoryId: 'salary' }));
    await d.transactions.update('t1', { description: 'groceries', updatedAt: Date.now() });
    await d.transactions.delete('t2');
    await settle();
    expect(e.rows.has('transactions|t2')).toBe(false);
    expect(e.tombs.has('transactions|t2')).toBe(true);
    expect(e.rows.get('transactions|t1')!.json.description).toBe('groceries');
    m.stop();
  });

  it('rebuilds a wiped working copy from SQLite, and a deleted record does not come back', async () => {
    const e = fakeEngine();
    const first = new NativeMirror(d, e.call);
    await first.start();
    await d.accounts.bulkPut([account('a', 'checking'), account('b', 'cash')]);
    await d.accounts.delete('b');
    await settle(); first.stop();

    const fresh = new AufwindDB(`native-wiped-${n}`); await fresh.open();
    const again = new NativeMirror(fresh, e.call);
    expect((await again.start()).restored).toBe(1);
    expect((await fresh.accounts.toArray()).map((a) => a.id)).toEqual(['a']);
    again.stop();
  });

  it('a delete noted before a crash is not undone on the next start', async () => {
    const e = fakeEngine();
    const m = new NativeMirror(d, e.call);
    await d.accounts.put(account('x', 'cash'));
    await m.start();
    await d.accounts.delete('x');
    m.stop(); // closed before the 250 ms write happened
    const next = new NativeMirror(d, e.call);
    await next.start();
    expect(await d.accounts.get('x')).toBeUndefined();
    expect(e.rows.has('accounts|x')).toBe(false);
    next.stop();
  });
});

describe('planReminders', () => {
  it('heads-up now, then the day before and on the day', () => {
    const ev = [{ date: '2026-12-14', title: 'Rent', amount: crc(250_000), status: 'due', tone: 'expense' }] as never;
    const p = planReminders(ev, 0, '2026-12-09', '2026-12-10');
    expect(p.map((r) => [r.fireOn, r.title])).toEqual([['2026-12-09', 'In 5 days: Rent'], ['2026-12-13', 'Tomorrow: Rent'], ['2026-12-14', 'Today: Rent']]);
  });
  it('a bill due tomorrow gets no week heads-up', () => {
    const ev = [{ date: '2026-12-10', title: 'Phone', amount: 0, status: 'due', tone: 'expense' }] as never;
    expect(planReminders(ev, 2, '2026-12-09', '2026-12-10').map((r) => r.title)).toEqual(['Tomorrow: Phone', 'Today: Phone', 'Northstar Economy']);
  });
});
