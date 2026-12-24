import { db } from '../db/db';
import { PREF_DEFAULTS, type FxPrefs } from '../domain/prefs';
import { usdRateFor, type RateQuote } from '../fx/rates';
import { todayISO } from '../lib/dates';
import { infoOf, lastKnownRate, type RateInfo } from '../fx/rateLabel';

const store = {
  get: (date: string) => db.rates.get(`rate-${date}`),
  put: async (r: Parameters<typeof db.rates.put>[0]) => { await db.rates.put(r); },
};

export async function currentFxPrefs(): Promise<FxPrefs> {
  const row = await db.prefs.get('fx');
  return { ...PREF_DEFAULTS.fx, ...((row?.value as Partial<FxPrefs>) ?? {}) };
}

/** USD→CRC rate for a day, using your Settings → Exchange rates choices. */
export async function rateForDay(date: string, prefs?: FxPrefs): Promise<RateQuote | null> {
  return usdRateFor(date, prefs ?? await currentFxPrefs(), store, { today: todayISO() });
}

/**
 * Today's rate for showing (the $⇄₡ calculator, Settings, check-in), with where it came from. When nothing
 * answers, the newest rate saved on this device, marked "offline, last known". Null when you type rates yourself.
 */
export async function rateWithInfo(date: string, prefs?: FxPrefs): Promise<{ rate: number; info: RateInfo } | null> {
  const p = prefs ?? await currentFxPrefs();
  if (p.source === 'manual') return null;
  try { const q = await rateForDay(date, p); if (q) return { rate: q.rate, info: infoOf(q) }; } catch { /* offline: use the last known */ }
  return lastKnownRate(await db.rates.where('date').belowOrEqual(date).toArray(), date, p.side);
}
