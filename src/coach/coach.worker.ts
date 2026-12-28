/// <reference lib="webworker" />
/**
 * The Coach, off the main thread. Checking ~36 rules over years of history took a few hundred milliseconds
 * after every change, and the window froze while it ran. Here it reads the same database (the worker gets
 * change notices like any screen), builds the same ledger and inputs with the same code as the app, and sends
 * back only the result: alerts, safe-to-spend, forecast and what to notify.
 *
 * Messages in:  { type: 'clock', today, hour }   (the app's date and local hour; set before the first run)
 * Messages out: { type: 'run', result, today, hour, stamp } | { type: 'error', message }
 */
import { liveQuery } from 'dexie';
import { db } from '../db/db';
import { buildLedger, loadRaw, type Raw } from '../app/ledgerCore';
import { resolvePref } from '../domain/prefs';
import { runCoach } from './engine';
import { setPrivate } from '../lib/money';
import { COACH_PREF_KEYS, coachInputOf, coachPrefsKey, type CoachPrefValues } from './input';

declare const self: DedicatedWorkerGlobalScope;

let today = '';
let hour = 0;
let raw: Raw | undefined;
let prefs: CoachPrefValues | undefined;
let lastKey = '';
let rawSeen: Raw | undefined;
let stamp = 0;

function run() {
  if (!raw || !prefs || !today) return;
  // Same data, same preferences, same clock: the answer would be the same, so don't redo it.
  const key = `${today}|${hour}|${coachPrefsKey(prefs)}`;
  if (key === lastKey && rawSeen === raw) return;
  lastKey = key; rawSeen = raw;
  if (!raw.accounts.length || !prefs.coach.enabled) { self.postMessage({ type: 'run', result: null, today, hour, stamp: ++stamp }); return; }
  try {
    const l = buildLedger(raw, today);
    const { ctx: _ctx, ...result } = runCoach(coachInputOf(l, prefs, today, hour), { iso: new Date().toISOString(), hour });
    self.postMessage({ type: 'run', result, today, hour, stamp: ++stamp });
  } catch (e) {
    self.postMessage({ type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
}

liveQuery(loadRaw).subscribe({ next: (r) => { raw = r; run(); }, error: (e) => self.postMessage({ type: 'error', message: String(e) }) });
liveQuery(() => db.prefs.bulkGet([...COACH_PREF_KEYS])).subscribe({
  next: (rows) => {
    const p = {} as Record<string, unknown>;
    COACH_PREF_KEYS.forEach((k, i) => { p[k] = resolvePref(k, rows[i]?.value); });
    prefs = p as unknown as CoachPrefValues;
    run();
  },
  error: (e) => self.postMessage({ type: 'error', message: String(e) }),
});

self.onmessage = (e: MessageEvent<{ type: 'clock'; today: string; hour: number } | { type: 'privacy'; on: boolean }>) => {
  // Privacy mode lives in the page's localStorage, which a worker can't read: the page tells it.
  if (e.data?.type === 'privacy') { setPrivate(e.data.on); run(); return; }
  if (e.data?.type !== 'clock') return;
  today = e.data.today; hour = e.data.hour;
  run();
};
