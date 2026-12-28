/**
 * Coach alerts grouped by what they are about, so each one answers "what is this for?" at a glance,
 * and which number to show as its trend.
 */
import type { MonthFlow } from '../domain/ledger';
import type { Insight } from './types';

export type AreaId = 'spending' | 'cashflow' | 'bills' | 'savings' | 'debts' | 'income' | 'data' | 'wins';
export interface Area { id: AreaId; label: string; blurb: string }

export const AREAS: Record<AreaId, Area> = {
  spending: { id: 'spending', label: 'Spending', blurb: 'Categories going over budget, unusual purchases, small buys adding up.' },
  cashflow: { id: 'cashflow', label: 'Cash until payday', blurb: 'Whether what you have covers bills, savings and your cushion until the next quincena.' },
  bills: { id: 'bills', label: 'Bills', blurb: 'Recurring payments: missing, due soon, or new subscriptions.' },
  savings: { id: 'savings', label: 'Savings', blurb: 'Saving first after payday, your emergency fund and year-end costs.' },
  debts: { id: 'debts', label: 'Debts', blurb: 'How much of your income goes to debt and when each one is paid off.' },
  income: { id: 'income', label: 'Income', blurb: 'Unusual money coming in that needs a plan.' },
  data: { id: 'data', label: 'Keep the app right', blurb: 'Balances, duplicates and categories that make every other number correct.' },
  wins: { id: 'wins', label: 'Wins', blurb: 'Things that went well.' },
};
export const AREA_ORDER: AreaId[] = ['cashflow', 'spending', 'bills', 'savings', 'debts', 'income', 'data', 'wins'];

const BY_RULE: Record<string, AreaId> = {
  A1: 'data', A2: 'savings', A3: 'savings',
  R1: 'spending', R2: 'spending', R3: 'spending', R4: 'spending', R5: 'cashflow', R6: 'cashflow', R7: 'cashflow',
  R8: 'bills', R9: 'savings', R10: 'debts', R11: 'debts', R12: 'debts', R13: 'bills', R14: 'spending', R15: 'income',
  R16: 'savings', R17: 'data', R18: 'data', R19: 'bills', R20: 'savings', R21: 'wins', R22: 'spending', R23: 'spending',
  R24: 'savings', R25: 'cashflow', R26: 'cashflow', R27: 'savings', R28: 'debts', R29: 'debts', R30: 'debts', R31: 'debts',
  R32: 'spending', R33: 'bills', R34: 'bills', R35: 'data', R36: 'data', R37: 'spending', R38: 'spending', R39: 'spending', R40: 'income',
  R41: 'savings', R42: 'savings', R43: 'debts', R44: 'debts', R45: 'income', R46: 'spending', R47: 'bills', R48: 'savings', R49: 'income', R50: 'spending', R51: 'debts', R58: 'income',
};
export const areaOf = (i: Pick<Insight, 'ruleId' | 'severity'>): AreaId => (i.severity === 'win' ? 'wins' : BY_RULE[i.ruleId] ?? 'spending');

/** The category an alert is about, if any (from its action, or the movement it points at). */
export function categoryOf(i: Insight, txCategory?: (id: string) => string | undefined): string | undefined {
  const p = (i.action?.payload ?? {}) as Record<string, unknown>;
  if (typeof p.categoryId === 'string') return p.categoryId;
  const qa = p.quickAdd as { categoryId?: unknown } | undefined;
  if (qa && typeof qa.categoryId === 'string') return qa.categoryId;
  if (typeof p.transactionId === 'string' && txCategory) return txCategory(p.transactionId);
  return undefined;
}

export interface Trend {
  /** What the numbers are, e.g. "Groceries spent" or "Spent on debt". */
  label: string;
  months: { month: string; value: number }[];
  /** This month so far, and where it ends at this pace (only for running totals). */
  now: number;
  pace?: number;
  /** Average of the previous complete months that had data. */
  avg: number;
  /** (pace or now) vs avg, e.g. 0.23 = 23% more than usual. Undefined without history. */
  change?: number;
  /** True when going up is bad (spending, debt); false when up is good (savings, income). */
  upIsBad: boolean;
}

/**
 * The trend that explains an alert: the category's monthly totals when it is about one category, otherwise
 * the area's own line (total spending, debt payments, savings, income or what was left).
 */
export function trendFor(i: Insight, flows: Map<string, MonthFlow>, today: string, catId?: string, catName?: string): Trend | null {
  const area = areaOf(i);
  if (area === 'data' || area === 'wins') return null;
  // A bill is one charge: the whole month's spending says nothing about it. Show its category, or nothing.
  if (area === 'bills' && !catId && !i.series) return null;
  const cur = today.slice(0, 7);
  const keys: string[] = [];
  for (let k = 5; k >= 0; k--) {
    const [y, m] = cur.split('-').map(Number) as [number, number];
    const idx = y * 12 + (m - 1) - k;
    keys.push(`${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`);
  }
  let pick: (f: MonthFlow) => number, label: string, upIsBad = true, running = true;
  if (catId) { pick = (f) => f.byCategory.get(catId) ?? 0; label = `${catName ?? 'This category'} per month`; running = area !== 'bills'; }
  else if (area === 'debts') { pick = (f) => f.debtService; label = 'Paid on debts per month'; }
  else if (area === 'savings') { pick = (f) => f.saved; label = 'Saved per month'; upIsBad = false; }
  else if (area === 'income') { pick = (f) => f.income; label = 'Income per month'; upIsBad = false; running = false; }
  else if (area === 'cashflow') { pick = (f) => f.freeCash; label = 'Left after spending and saving'; upIsBad = false; running = false; }
  else { pick = (f) => f.expenses - f.interestPaid; label = 'Spent per month (without debt)'; }
  let months = keys.map((month) => ({ month, value: flows.get(month) ? pick(flows.get(month)!) : 0 }));
  if (i.series && !catId) { const sm = new Map(i.series.months.map((m) => [m.month, m.value])); months = keys.map((month) => ({ month, value: sm.get(month) ?? 0 })); label = i.series.label; upIsBad = i.series.upIsBad ?? true; running = true; }
  const prev = months.slice(0, -1).filter((x) => x.value !== 0);
  const avg = prev.length ? Math.round(prev.reduce((s, x) => s + x.value, 0) / prev.length) : 0;
  const now = months.at(-1)!.value;
  const day = Number(today.slice(8, 10));
  const [yy, mm] = cur.split('-').map(Number) as [number, number];
  const dim = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const pace = running && now > 0 && day < dim ? Math.round((now / day) * dim) : undefined;
  const base = pace ?? now;
  // Nothing logged yet this month says nothing about the trend.
  const change = prev.length && avg && now !== 0 ? (base - avg) / Math.abs(avg) : undefined;
  return { label, months, now, pace, avg, change, upIsBad };
}
