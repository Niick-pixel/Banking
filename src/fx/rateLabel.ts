/**
 * Where a $⇄₡ rate came from and which day it is for, in a few words: "BCCR venta, 24 Dec",
 * "Saved rate: market, 22 Dec", "Offline, last known: BCCR venta, 20 Dec", "Typed by you".
 */
import type { ExchangeRate } from '../domain/schemas';
import type { RateQuote, RateSource } from './rates';

/** fresh: just fetched · saved: from the rates saved on this device · offline: nothing answered, the latest saved one · typed: by you. */
export type RateOrigin = 'fresh' | 'saved' | 'offline' | 'typed';
export interface RateInfo { source: RateSource; side: 'sell' | 'buy'; rateDate: string; origin: RateOrigin }

const MS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "24 Dec", or "24 Dec 2025" when it isn't this year. */
export function shortDay(iso: string, today: string): string {
  const d = `${Number(iso.slice(8, 10))} ${MS[Number(iso.slice(5, 7)) - 1]}`;
  return iso.slice(0, 4) === today.slice(0, 4) ? d : `${d} ${iso.slice(0, 4)}`;
}

export function sourceWords(source: RateSource, side: 'sell' | 'buy'): string {
  return source === 'BCCR' ? `BCCR ${side === 'sell' ? 'venta' : 'compra'}` : source === 'market' ? 'market rate' : 'your rate';
}

export function rateLabel(info: RateInfo | null | undefined, today: string): string {
  if (!info) return 'No rate yet';
  if (info.origin === 'typed') return 'Typed by you';
  const what = `${sourceWords(info.source, info.side)}, ${shortDay(info.rateDate, today)}`;
  const cap = what[0]!.toUpperCase() + what.slice(1);
  return info.origin === 'fresh' ? cap : info.origin === 'saved' ? `Saved rate: ${what}` : `Offline, last known: ${what}`;
}

export function infoOf(q: RateQuote): RateInfo {
  return { source: q.source, side: q.side, rateDate: q.rateDate, origin: q.cached ? 'saved' : 'fresh' };
}

/** The newest saved rate on or before `date` (for when nothing answers). */
export function lastKnownRate(rates: ExchangeRate[], date: string, side: 'sell' | 'buy'): { rate: number; info: RateInfo } | null {
  let best: ExchangeRate | undefined;
  for (const r of rates) if (r.date <= date && (!best || r.date > best.date)) best = r;
  return best ? { rate: side === 'buy' ? best.buy : best.sell, info: { source: best.source, side, rateDate: best.date, origin: 'offline' } } : null;
}
