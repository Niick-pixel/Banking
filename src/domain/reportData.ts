/**
 * Reports (v0.26): the long view nothing else in the app shows. Home, Activity and Budget answer
 * "this month"; Reports answers "how is it going over time, and what are my habits":
 *
 *   trend         the last N months side by side (income, living costs, saved, old debt, free)
 *   yearToDate    the year so far in totals, plus the same months last year when there is data
 *   vsNormal      each spending category this month against its own 3-month average
 *   topPlaces     where your living costs go most often (by description), over a window
 *   whenYouSpend  weekday pattern and first vs second half of the month
 *
 * All amounts are colones (céntimos). Living costs are what the rule book calls living (spent + cost of debt).
 */
import type { MonthFlow } from './ledger';
import type { Transaction } from './schemas';
import { classify, COLUMN, type RuleContext } from './rules';

export interface TrendPoint { month: string; income: number; living: number; saved: number; oldDebt: number; free: number; interest: number }

const shift = (mk: string, n: number) => {
  const [y, m] = mk.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

/** The `n` months ending at `end` (oldest first). Months with nothing logged come back as zeros. */
export function trend(flows: Map<string, MonthFlow>, end: string, n = 12): TrendPoint[] {
  const out: TrendPoint[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const mk = shift(end, -i), f = flows.get(mk);
    out.push({ month: mk, income: f?.income ?? 0, living: f?.expenses ?? 0, saved: f?.saved ?? 0, oldDebt: f?.oldDebtPaid ?? 0, free: f?.freeCash ?? 0, interest: f?.costOfDebt ?? 0 });
  }
  // Drop leading empty months (before you started tracking).
  while (out.length > 1 && !out[0]!.income && !out[0]!.living && !out[0]!.saved) out.shift();
  return out;
}

export interface YearTotals { months: number; income: number; living: number; saved: number; oldDebt: number; interest: number; herNet: number; savingsRate: number }

function sumYear(flows: Map<string, MonthFlow>, year: number, upToMonth: number): YearTotals {
  const t: YearTotals = { months: 0, income: 0, living: 0, saved: 0, oldDebt: 0, interest: 0, herNet: 0, savingsRate: 0 };
  for (let m = 1; m <= upToMonth; m++) {
    const f = flows.get(`${year}-${String(m).padStart(2, '0')}`);
    if (!f) continue;
    t.months++; t.income += f.income; t.living += f.expenses; t.saved += f.saved; t.oldDebt += f.oldDebtPaid; t.interest += f.costOfDebt;
    t.herNet += f.peoplePaid - f.peopleReceived;
  }
  t.savingsRate = t.income > 0 ? t.saved / t.income : 0;
  return t;
}

/** January up to `mk`, and the same stretch last year (null when last year has no data). */
export function yearToDate(flows: Map<string, MonthFlow>, mk: string): { now: YearTotals; lastYear: YearTotals | null } {
  const y = Number(mk.slice(0, 4)), m = Number(mk.slice(5));
  const last = sumYear(flows, y - 1, m);
  return { now: sumYear(flows, y, m), lastYear: last.months ? last : null };
}

export interface NormalRow { categoryId: string; now: number; avg: number; delta: number }

/**
 * This month per spending category vs the average of the 3 months before (months you had data).
 * `isSpending` says which categories count (Fixed / Living / Discretionary). Biggest change first.
 */
export function vsNormal(flows: Map<string, MonthFlow>, mk: string, isSpending: (categoryId: string) => boolean): NormalRow[] {
  const prev = [1, 2, 3].map((i) => flows.get(shift(mk, -i))).filter((f): f is MonthFlow => !!f);
  const f = flows.get(mk);
  const ids = new Set<string>([...(f?.byCategory.keys() ?? []), ...prev.flatMap((p) => [...p.byCategory.keys()])]);
  const rows: NormalRow[] = [];
  for (const id of ids) {
    if (!isSpending(id)) continue;
    const now = Math.max(0, f?.byCategory.get(id) ?? 0);
    const avg = prev.length ? Math.round(prev.reduce((s, p) => s + Math.max(0, p.byCategory.get(id) ?? 0), 0) / prev.length) : 0;
    if (!now && !avg) continue;
    rows.push({ categoryId: id, now, avg, delta: now - avg });
  }
  return rows.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
}

/** Living-cost movements (spent or cost of debt) in [from, to], each in colones. */
function living(txs: Transaction[], ctx: RuleContext, toBase: (t: Transaction) => number, from: string, to: string) {
  return txs.filter((t) => t.date >= from && t.date <= to && COLUMN[classify(t, ctx)] === 'living').map((t) => ({ t, amt: toBase(t) }));
}

/** A shop's name, tidied so "Walmart", "WALMART " and "walmart escazu" group together. */
export const placeKey = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').trim().split(/\s+/).slice(0, 2).join(' ');

export interface Place { name: string; total: number; count: number; avg: number; last: string }

/** Where your living costs go most, by description, between `from` and `to` (inclusive). */
export function topPlaces(txs: Transaction[], ctx: RuleContext, toBase: (t: Transaction) => number, from: string, to: string, n = 8): Place[] {
  const m = new Map<string, Place>();
  for (const { t, amt } of living(txs, ctx, toBase, from, to)) {
    const key = placeKey(t.description);
    if (!key) continue;
    const p = m.get(key) ?? { name: t.description.trim(), total: 0, count: 0, avg: 0, last: t.date };
    p.total += amt; p.count++; if (t.date > p.last) p.last = t.date;
    m.set(key, p);
  }
  return [...m.values()].map((p) => ({ ...p, avg: Math.round(p.total / p.count) })).sort((a, b) => b.total - a.total).slice(0, n);
}

export interface Habits {
  /** Monday first. Total living costs on each weekday over the window. */
  weekday: number[];
  /** Days 1–15 vs 16–end of month. */
  firstHalf: number; secondHalf: number;
  total: number; count: number;
}

/** When you spend: weekday and half of the month, over [from, to]. */
export function whenYouSpend(txs: Transaction[], ctx: RuleContext, toBase: (t: Transaction) => number, from: string, to: string): Habits {
  const h: Habits = { weekday: [0, 0, 0, 0, 0, 0, 0], firstHalf: 0, secondHalf: 0, total: 0, count: 0 };
  for (const { t, amt } of living(txs, ctx, toBase, from, to)) {
    if (t.dateEstimated) continue; // placed on the month's last day by the importer: no real day
    const d = new Date(`${t.date}T12:00:00Z`);
    h.weekday[(d.getUTCDay() + 6) % 7]! += amt;
    if (d.getUTCDate() <= 15) h.firstHalf += amt; else h.secondHalf += amt;
    h.total += amt; h.count++;
  }
  return h;
}
