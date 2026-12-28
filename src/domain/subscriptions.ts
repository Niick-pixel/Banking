/**
 * Subscription watch (Reports → Subscriptions): charges that come back every month or every year from the
 * same place at about the same price (streaming, the phone plan, the gym, cloud storage, a yearly domain).
 *
 * Found in the movement history: the same description (case, accents, reference numbers ignored), a steady
 * gap between charges (25–36 days = monthly, 335–395 days = yearly), at most one charge per cycle, and a
 * similar price (the earlier charges within ±10 % of each other; the latest may have moved, which is how a
 * price rise shows). Dollar charges are compared in dollars (the colón amount moves with the rate) and shown
 * in colones with today's rate (`toCRC`). Pure; the page reads the ledger and the `subscriptions` preference.
 */
import type { Category, RecurringRule, Transaction } from './schemas';
import { fold } from './userRules';
import { addDays, daysBetween, daysInMonth, parseISO, toISO, type ISODate } from '../lib/dates';

export type Cadence = 'monthly' | 'yearly';

export interface Charge { date: ISODate; /** In the charge's own currency (minor units). */ price: number; currency: string; txId: string; /** The colón amount saved with it, when there is one. */ crc?: number }

export interface PriceChange {
  date: ISODate;
  from: number;
  to: number;
  /** to − from, in the subscription's currency. */
  diff: number;
  /** The yearly difference in colones. */
  yearlyCRC: number;
  pct: number;
}

export interface Subscription {
  key: string;
  name: string;
  cadence: Cadence;
  currency: string;
  /** The latest price, in its own currency. */
  price: number;
  priceCRC: number;
  yearlyCRC: number;
  charges: Charge[];
  last: ISODate;
  next: ISODate;
  /** Days from today to `next` (0 = today). */
  daysToNext: number;
  /** The latest price change, when it went up. */
  increase?: PriceChange;
  categoryId?: string;
  accountId?: string;
  /** A recurring item with the same name exists (Calendar → bills). */
  tracked: boolean;
}

/** What the page stores: the subscriptions you said you no longer use (by key). */
export interface SubscriptionsPref { notUsing: string[] }

/** Description → grouping key: no accents or case, no reference numbers (3+ digits) or punctuation, first 3 words. */
export function subKey(description: string): string {
  return fold(description)
    .replace(/\b(www|com|net|cr|https?)\b/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !/\d{3,}/.test(w))
    .slice(0, 3)
    .join(' ');
}

const title = (s: string) => s.replace(/\s+/g, ' ').trim();
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };

/** The same day `n` months later (clamped to the month's end). */
export function addMonths(d: ISODate, n: number, anchorDay = parseISO(d).day): ISODate {
  const { year, month } = parseISO(d);
  const idx = year * 12 + (month - 1) + n;
  const y = Math.floor(idx / 12), m = (idx % 12) + 1;
  return toISO(y, m, Math.min(anchorDay, daysInMonth(y, m)));
}

const GAP: Record<Cadence, [number, number]> = { monthly: [25, 36], yearly: [335, 395] };
/** How long after the expected date a subscription still counts as running. */
const GRACE: Record<Cadence, number> = { monthly: 45, yearly: 400 };
const STEADY = 0.10;
const MOVED = 0.02;

/** The trailing run of charges with a steady gap of this cadence. */
function trailingRun(rows: Charge[], cadence: Cadence): Charge[] {
  const [lo, hi] = GAP[cadence];
  let i = rows.length - 1;
  while (i > 0) { const g = daysBetween(rows[i - 1]!.date, rows[i]!.date); if (g < lo || g > hi) break; i--; }
  return rows.slice(i);
}

/**
 * About the same price all along, allowing one change (a price rise or a cheaper plan): the charges before
 * the latest jump of more than 10 % stay within ±10 % of each other, and so do the ones from it on.
 */
function steady(run: Charge[]): boolean {
  const p = run.map((c) => c.price);
  let j = 0;
  for (let i = p.length - 1; i > 0; i--) if (Math.abs(p[i]! - p[i - 1]!) / p[i - 1]! > STEADY) { j = i; break; }
  const near = (xs: number[]) => { const m = median(xs); return m > 0 && xs.every((x) => Math.abs(x - m) / m <= STEADY); };
  const before = p.slice(0, j), after = p.slice(j);
  if (!near(after) || (before.length && !near(before))) return false;
  if (!before.length) return true;
  const ch = (median(after) - median(before)) / median(before);
  return ch >= -0.3 && ch <= 0.6;
}

/** The latest price change in the run (comparing each charge with the one before), when it is a rise. */
function lastIncrease(run: Charge[], perYear: number, toCRC: (a: number, c: string) => number): PriceChange | undefined {
  const last = run.at(-1)!;
  for (let i = run.length - 1; i > 0; i--) {
    const a = run[i - 1]!.price, b = run[i]!.price;
    if (Math.abs(b - a) / a <= MOVED) continue;
    if (b < a) return undefined;
    return { date: run[i]!.date, from: a, to: b, diff: b - a, yearlyCRC: Math.round(inCRC(b - a, last, toCRC) * perYear), pct: (b - a) / a };
  }
  return undefined;
}

export interface DetectOptions {
  today: ISODate;
  toCRC: (amount: number, currency: string) => number;
  recurring?: RecurringRule[];
  /** Used to leave out rent, loans and groceries (by category name). */
  categories?: Category[];
}

/** Bills that repeat but aren't subscriptions: housing, loans, the supermarket. */
export const NOT_SUBSCRIPTION = /\b(rent|alquiler|hipoteca|mortgage|loans?|prestamos?|groceries|grocery|supermercado|abarrotes)\b/;

/** In colones at today's rate; when no rate is known, at the rate of the charge itself. */
function inCRC(amount: number, ref: Charge, toCRC: (a: number, c: string) => number): number {
  const v = toCRC(amount, ref.currency);
  return v || (ref.crc && ref.price ? (amount * ref.crc) / ref.price : 0);
}

/** Every subscription found in the history, the soonest renewal first. */
export function detectSubscriptions(txs: Transaction[], { today, toCRC, recurring = [], categories = [] }: DetectOptions): Subscription[] {
  const skipCat = new Set(categories.filter((c) => NOT_SUBSCRIPTION.test(fold(c.name))).map((c) => c.id));
  const groups = new Map<string, { names: Map<string, number>; rows: Charge[]; categoryId?: string; accountId?: string; lastDate: string }>();
  for (const t of txs) {
    if (t.kind !== 'expense' || t.date > today || t.installmentPlanId || t.tags.includes('migrated-summary') || !t.description) continue;
    if (t.categoryId && skipCat.has(t.categoryId)) continue;
    const key = subKey(t.description);
    if (key.length < 2) continue;
    const g = groups.get(key) ?? { names: new Map<string, number>(), rows: [], lastDate: '' };
    const nm = title(t.description);
    g.names.set(nm, (g.names.get(nm) ?? 0) + 1);
    const usd = t.fx?.currency === 'USD';
    g.rows.push({ date: t.date, price: usd ? t.fx!.amount : t.amount, currency: usd ? 'USD' : t.currency, txId: t.id, crc: t.currency === 'CRC' ? t.amount : undefined });
    if (t.date >= g.lastDate) { g.lastDate = t.date; g.categoryId = t.categoryId ?? t.splits?.[0]?.categoryId; g.accountId = t.from.accountId; }
    groups.set(key, g);
  }
  const tracked = new Set(recurring.filter((r) => r.active).map((r) => subKey(r.name)));
  const out: Subscription[] = [];
  for (const [key, g] of groups) {
    if (g.rows.length < 2) continue;
    const rows = g.rows.sort((a, b) => a.date.localeCompare(b.date));
    // One currency per subscription: the latest charge's.
    const cur = rows.at(-1)!.currency;
    const same = rows.filter((r) => r.currency === cur);
    let cadence: Cadence | null = null;
    let run: Charge[] = [];
    const m = trailingRun(same, 'monthly');
    if (m.length >= 3 && steady(m)) { cadence = 'monthly'; run = m; }
    else {
      const y = trailingRun(same, 'yearly');
      if (y.length >= 2 && steady(y)) { cadence = 'yearly'; run = y; }
    }
    if (!cadence) continue;
    const last = run.at(-1)!;
    if (daysBetween(last.date, today) > GRACE[cadence]) continue; // stopped
    const anchor = parseISO(last.date).day;
    let next = cadence === 'monthly' ? addMonths(last.date, 1, anchor) : addMonths(last.date, 12, anchor);
    while (next < today) next = cadence === 'monthly' ? addMonths(next, 1, anchor) : addMonths(next, 12, anchor);
    const perYear = cadence === 'monthly' ? 12 : 1;
    const priceCRC = Math.round(inCRC(last.price, last, toCRC));
    const name = [...g.names].sort((a, b) => b[1] - a[1])[0]![0];
    out.push({
      key, name, cadence, currency: cur, price: last.price, priceCRC, yearlyCRC: priceCRC * perYear,
      charges: run, last: last.date, next, daysToNext: daysBetween(today, next),
      increase: lastIncrease(run, perYear, toCRC), categoryId: g.categoryId, accountId: g.accountId, tracked: tracked.has(key),
    });
  }
  return out.sort((a, b) => a.next.localeCompare(b.next) || b.yearlyCRC - a.yearlyCRC);
}

export interface SubscriptionSummary {
  perYear: number;
  perMonth: number;
  /** The yearly cost of the ones you said you no longer use. */
  couldSave: number;
  notUsingCount: number;
  /** Renewing in the next `days` days, soonest first. */
  renewals: Subscription[];
  /** Price rises in the last year, newest first. */
  increases: Subscription[];
}

export function summarize(subs: Subscription[], notUsing: string[], today: ISODate, days = 30): SubscriptionSummary {
  const off = new Set(notUsing);
  const perYear = subs.reduce((s, x) => s + x.yearlyCRC, 0);
  const idle = subs.filter((x) => off.has(x.key));
  const yearAgo = addDays(today, -365);
  return {
    perYear, perMonth: Math.round(perYear / 12),
    couldSave: idle.reduce((s, x) => s + x.yearlyCRC, 0), notUsingCount: idle.length,
    renewals: subs.filter((x) => x.daysToNext <= days),
    increases: subs.filter((x) => x.increase && x.increase.date >= yearAgo).sort((a, b) => b.increase!.date.localeCompare(a.increase!.date)),
  };
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "in March" (this year or last), "in March 2025" (older). */
export function whenText(d: ISODate, today: ISODate): string {
  const { year, month } = parseISO(d);
  return daysBetween(d, today) < 330 ? `in ${MONTHS[month - 1]}` : `in ${MONTHS[month - 1]} ${year}`;
}
