import { liveQuery } from 'dexie';
import { useSyncExternalStore } from 'react';
import { db } from '../db/db';
import { PREF_DEFAULTS, resolvePref, type PrefKey } from '../domain/prefs';

type PrefValue<K extends PrefKey> = (typeof PREF_DEFAULTS)[K];
type Rec = { id: string; value: unknown; updatedAt: number };

// One shared store for every synced preference: a single live query on the prefs table, instead of one per
// usePref call (there are ~50). Each value keeps the same identity until that preference really changes, so
// screens that depend on a preference don't recompute on every render.
let recs = new Map<string, Rec>();
let loaded = false;
let sub: { unsubscribe: () => void } | null = null;
const listeners = new Set<() => void>();
const merged = new WeakMap<Rec, unknown>();

function ensure() {
  if (sub) return;
  sub = liveQuery(() => db.prefs.toArray()).subscribe({
    next: (rows) => {
      const next = new Map<string, Rec>();
      // Keep the old record object when nothing in it changed, so its merged value (and identity) survives.
      for (const r of rows as Rec[]) { const old = recs.get(r.id); next.set(r.id, old && old.updatedAt === r.updatedAt && JSON.stringify(old.value) === JSON.stringify(r.value) ? old : r); }
      recs = next; loaded = true;
      for (const f of listeners) f();
    },
    error: (e) => { console.error(e); sub = null; },
  });
}
const subscribe = (f: () => void) => { listeners.add(f); ensure(); return () => { listeners.delete(f); }; };

/** A preference's value: the stored one laid over its default (see resolvePref). */
export function prefValue<K extends PrefKey>(key: K): PrefValue<K> {
  const rec = recs.get(key);
  if (!rec || rec.value === undefined) return PREF_DEFAULTS[key];
  if (merged.has(rec)) return merged.get(rec) as PrefValue<K>;
  const v = resolvePref(key, rec.value);
  merged.set(rec, v);
  return v;
}

const setters = new Map<string, (v: unknown) => Promise<void>>();
function setterFor<K extends PrefKey>(key: K): (v: PrefValue<K>) => Promise<void> {
  let s = setters.get(key);
  if (!s) setters.set(key, (s = async (v: unknown) => { await db.prefs.put({ id: key, value: v, updatedAt: Date.now() }); }));
  return s as (v: PrefValue<K>) => Promise<void>;
}

/** Synced preference with a default. Returns [value, set]; both keep their identity until the value changes. */
export function usePref<K extends PrefKey>(key: K): [PrefValue<K>, (v: PrefValue<K>) => Promise<void>] {
  const value = useSyncExternalStore(subscribe, () => prefValue(key), () => PREF_DEFAULTS[key]);
  return [value, setterFor(key)];
}

/** True once the stored preferences have been read (until then usePref returns defaults). */
export function usePrefsLoaded(): boolean {
  return useSyncExternalStore(subscribe, () => loaded, () => false);
}
