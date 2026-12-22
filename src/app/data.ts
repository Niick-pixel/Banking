import { liveQuery } from 'dexie';
import { useMemo, useSyncExternalStore } from 'react';
import { buildLedger, loadRaw, type Ledger, type Raw } from './ledgerCore';
import type { Transaction } from '../domain/schemas';

export type { Ledger } from './ledgerCore';
export { buildLedger } from './ledgerCore';

// One shared clock: screens that show the time of day can refresh each minute (and when the window comes
// back into focus). The ledger itself is rebuilt only when the data or the date changes, never just because
// a minute passed: rebuilding meant recomputing every total and re-running the Coach once a minute.
let minute = 0;
const listeners = new Set<() => void>();
const bump = () => { minute++; for (const f of listeners) f(); checkDay(); };
if (typeof window !== 'undefined') {
  setInterval(bump, 60_000);
  window.addEventListener('focus', bump);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) bump(); });
}
const subscribeMinute = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const useMinute = () => useSyncExternalStore(subscribeMinute, () => minute, () => 0);

// The shared store: one live database subscription and one ledger for every screen. Before, each of the ~60
// places that read the ledger loaded every table and recomputed every total on its own.
let raw: Raw | undefined;
let day = typeof window !== 'undefined' ? todayISO() : '';
let current: Ledger = buildLedger(undefined, day);
let sub: { unsubscribe: () => void } | null = null;
const ledgerListeners = new Set<() => void>();
const publish = () => { current = buildLedger(raw, day); for (const f of ledgerListeners) f(); };
function checkDay() { const t = todayISO(); if (t !== day) { day = t; if (raw) publish(); } }
function ensureSubscribed() {
  if (sub) return;
  sub = liveQuery(loadRaw).subscribe({
    next: (r) => { raw = r; publish(); },
    // A failed read (e.g. the database was deleted to lock the app): drop it so the next screen subscribes again.
    error: (e) => { console.error(e); sub = null; },
  });
}
const subscribeLedger = (f: () => void) => { ledgerListeners.add(f); ensureSubscribed(); return () => { ledgerListeners.delete(f); }; };

export function useLedger(): Ledger {
  return useSyncExternalStore(subscribeLedger, () => current, () => current);
}

/**
 * Work derived from the ledger, done once per ledger version however many widgets ask for it.
 * `key` must name everything besides the ledger that the result depends on.
 */
const memo = new WeakMap<Ledger, Map<string, unknown>>();
export function onLedger<T>(l: Ledger, key: string, fn: () => T): T {
  let m = memo.get(l);
  if (!m) memo.set(l, (m = new Map()));
  if (!m.has(key)) m.set(key, fn());
  return m.get(key) as T;
}

/** Learned suggestions: most-used category for words in the description, then overall frequency. */
export function suggestCategories(txs: Transaction[], description: string, kind: Transaction['kind']): string[] {
  const words = description.toLowerCase().split(/\W+/).filter((w) => w.length > 2);
  const score = new Map<string, number>();
  for (const t of txs.slice(0, 2000)) {
    if (t.kind !== kind || !('categoryId' in t) || !t.categoryId) continue;
    const d = t.description.toLowerCase();
    const hit = words.filter((w) => d.includes(w)).length;
    score.set(t.categoryId, (score.get(t.categoryId) ?? 0) + 1 + hit * 25);
  }
  return [...score.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

import { dataHealth } from '../domain/health';
import { todayISO } from '../lib/dates';
import { usePref } from './prefs';

export const healthKey = (h: { id: string; title: string }) => `${h.id}|${h.title}`;

/** Every data-health check, including the ones you dismissed. */
export function useHealthAll() {
  const l = useLedger();
  return useMemo(() => onLedger(l, 'health', () => {
    try { return dataHealth({ accounts: l.accounts, pots: l.pots, categories: l.categories, transactions: l.transactions, debts: l.debts, snapshots: l.snapshots, budgets: l.budgets, selfLoans: l.selfLoans, rates: l.rates }, todayISO()); }
    catch (e) { console.error(e); return []; }
  }), [l]);
}

/** The checks still worth showing (dismissed ones stay hidden until their numbers change). */
export function useHealth() {
  const all = useHealthAll();
  const [dismissed] = usePref('healthDismissed');
  return useMemo(() => { const d = new Set(dismissed); return all.filter((h) => !d.has(healthKey(h))); }, [all, dismissed]);
}
