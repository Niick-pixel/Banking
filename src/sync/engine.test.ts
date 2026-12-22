import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { AufwindDB } from '../db/db';
import { MemoryBackend } from './backends';
import { SyncEngine, type KV } from './engine';
import { VAULT_FILE } from './vault';
import { account, crc, tx } from '../test/factories';

const memKV = (): KV => { const m = new Map<string, string>(); return { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v) }; };
let n = 0;
const engines: SyncEngine[] = [];
async function device(name: string, backend: MemoryBackend, clock: { t: number }) {
  const db = new AufwindDB(`sync-${name}-${++n}`);
  await db.open();
  const e = new SyncEngine(db, backend, { deviceId: name, deviceName: name, appVersion: 'test', kv: memKV(), now: () => clock.t, debounceMs: 60_000 });
  engines.push(e);
  await e.start();
  return { db, e };
}
afterEach(() => { engines.splice(0).forEach((e) => e.stop()); });

const expense = (id: string, amount: number, at: number) => ({ ...tx({ kind: 'expense', date: '2026-11-10', from: { accountId: 'c' }, amount, categoryId: 'g' }), id, updatedAt: at, createdAt: at });

describe('vault sync between two devices', () => {
  it('first device creates the vault; the second picks it up', async () => {
    const cloud = new MemoryBackend(); const clock = { t: 1000 };
    const pc = await device('pc', cloud, clock);
    await pc.db.accounts.add(account('c', 'checking'));
    await pc.db.transactions.add(expense('t1', crc(5000), 1000));
    await pc.e.syncNow();
    expect(cloud.files.has(VAULT_FILE)).toBe(true);
    const laptop = await device('laptop', cloud, clock);
    expect(await laptop.db.transactions.get('t1')).toBeTruthy();
    expect(laptop.e.status.phase).toBe('idle');
  });

  it('concurrent edits on both devices merge; deletes propagate', async () => {
    const cloud = new MemoryBackend(); const clock = { t: 1000 };
    const pc = await device('pc', cloud, clock);
    await pc.db.accounts.add(account('c', 'checking'));
    await pc.db.transactions.bulkAdd([expense('keep', 100, 1000), expense('gone', 200, 1000)]);
    await pc.e.syncNow();
    const laptop = await device('laptop', cloud, clock);
    clock.t = 2000;
    await laptop.db.transactions.add(expense('fromLaptop', 300, 2000));   // laptop offline edit
    clock.t = 2100;
    await pc.db.transactions.add(expense('fromPc', 400, 2100));           // pc edit
    await pc.db.transactions.delete('gone');
    await pc.e.syncNow();      // pc writes rev 2
    await laptop.e.syncNow();  // laptop sees rev 2 while dirty → merge, writes rev 3
    await pc.e.syncNow();      // pc loads rev 3
    for (const d of [pc, laptop]) {
      const ids = (await d.db.transactions.toArray()).map((t) => t.id).sort();
      expect(ids).toEqual(['fromLaptop', 'fromPc', 'keep']);
    }
  });

  it('a damaged vault never overwrites local data', async () => {
    const cloud = new MemoryBackend(); const clock = { t: 1000 };
    const pc = await device('pc', cloud, clock);
    await pc.db.accounts.add(account('c', 'checking'));
    await pc.e.syncNow();
    cloud.files.set(VAULT_FILE, cloud.files.get(VAULT_FILE)!.slice(0, 50));
    await pc.db.transactions.add(expense('t', 1, 1000));
    await pc.e.syncNow();
    expect(pc.e.status.phase).toBe('error');
    expect(await pc.db.transactions.count()).toBe(1);
  });

  it('daily backup before the first write of a new day; restore makes a backup the truth everywhere', async () => {
    const cloud = new MemoryBackend(); const clock = { t: Date.UTC(2026, 10, 14, 10) };
    const pc = await device('pc', cloud, clock);
    await pc.db.accounts.add(account('c', 'checking'));
    await pc.db.transactions.add(expense('old', 1, clock.t));
    await pc.e.syncNow();
    clock.t = Date.UTC(2026, 10, 15, 10);
    await pc.db.transactions.add(expense('new', 2, clock.t));
    await pc.e.syncNow();
    const backups = await pc.e.listBackups();
    expect(backups).toContain('2026-11-15.aufwind');
    const laptop = await device('laptop', cloud, clock);
    clock.t += 1000;
    await pc.e.restore('2026-11-15.aufwind'); // contains only "old"
    await laptop.e.syncNow();
    expect((await laptop.db.transactions.toArray()).map((t) => t.id)).toEqual(['old']);
    expect((await pc.e.listBackups()).some((b) => b.startsWith('pre-restore'))).toBe(true);
  });

  it('merges a OneDrive conflicted copy and files it under backups', async () => {
    const cloud = new MemoryBackend(); const clock = { t: 1000 };
    const pc = await device('pc', cloud, clock);
    await pc.db.accounts.add(account('c', 'checking'));
    await pc.db.transactions.add(expense('a', 1, 1000));
    await pc.e.syncNow();
    // Simulate: another device's write landed as a conflict copy containing an extra record.
    const other = new MemoryBackend(); const oc = { t: 1500 };
    const o = await device('other', other, oc);
    await o.db.accounts.add(account('c', 'checking'));
    await o.db.transactions.add(expense('b', 2, 1500));
    await o.e.syncNow();
    cloud.files.set('aufwind-data-LAPTOP.aufwind', other.files.get(VAULT_FILE)!);
    await pc.e.syncNow();
    expect(pc.e.status.conflictedCopies).toEqual(['aufwind-data-LAPTOP.aufwind']);
    await pc.e.mergeConflictedCopy('aufwind-data-LAPTOP.aufwind');
    expect((await pc.db.transactions.toArray()).map((t) => t.id).sort()).toEqual(['a', 'b']);
    expect(pc.e.status.conflictedCopies).toEqual([]);
  });
});

describe('offline and changes made during a save', () => {
  it('offline: nothing is tried, changes are counted and kept; back online they are saved', async () => {
    const cloud = new MemoryBackend(); const clock = { t: 1000 }; let online = true;
    const db = new AufwindDB(`sync-offline-${++n}`); await db.open();
    const e = new SyncEngine(db, cloud, { deviceId: 'phone', deviceName: 'phone', appVersion: 'test', kv: memKV(), now: () => clock.t, debounceMs: 60_000, online: () => online });
    engines.push(e); await e.start();
    online = false;
    await db.accounts.add(account('c', 'checking'));
    await db.transactions.add(expense('t1', crc(1200), 1100));
    await db.transactions.add(expense('t2', crc(3400), 1200));
    await e.syncNow();
    expect(e.status.phase).toBe('offline');
    expect(e.status.pending).toBe(3);
    expect(e.status.dirty).toBe(true);
    expect(e.status.message).toBeUndefined(); // not shown as an error
    online = true;
    await e.syncNow();
    expect(e.status).toMatchObject({ phase: 'idle', pending: 0, dirty: false });
    const laptop = await device('laptop', cloud, clock);
    expect((await laptop.db.transactions.toArray()).map((t) => t.id).sort()).toEqual(['t1', 't2']);
  });

  it('a change made while a save is uploading is saved too, not marked as saved', async () => {
    const cloud = new MemoryBackend(); const clock = { t: 1000 };
    const pc = await device('pc', cloud, clock);
    await pc.db.accounts.add(account('c', 'checking'));
    await pc.e.syncNow();
    // Make the next upload slow, and add a movement while it's in flight.
    const write = cloud.writeMain.bind(cloud);
    let once = true;
    cloud.writeMain = async (text: string) => { if (once) { once = false; await pc.db.transactions.add(expense('during', crc(777), 1500)); } return write(text); };
    await pc.db.transactions.add(expense('before', crc(100), 1400));
    await pc.e.syncNow();
    expect(pc.e.status).toMatchObject({ dirty: false, pending: 0 });
    const laptop = await device('laptop', cloud, clock);
    expect((await laptop.db.transactions.toArray()).map((t) => t.id).sort()).toEqual(['before', 'during']);
  });
});

