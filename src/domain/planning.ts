/**
 * Planning (v0.41, overhaul phase 3): the money-ahead layer that YNAB, Monarch, Goodbudget and
 * Actual share. Pure functions, all amounts in CRC minor units (céntimos).
 *
 * - Targets per category: set aside X each week/month/year, refill up to X, or reach X by a month.
 * - Rollover envelopes: leftover money carries forward; overspending carries as a negative.
 * - Cost to Be Me: what all targets need in a month vs expected income.
 * - Age of Money (YNAB): how many days money rests in your cash accounts before it is spent (FIFO).
 * - Runway: days your liquid money covers essential spending.
 * - Crossover point (Actual): when investment income could pay your living costs (Hampel-filtered median).
 * - Debt plan: avalanche vs snowball vs minimums, with a month-by-month balance track.
 */
import type { Transaction } from './schemas';
import type { Entry } from './reportQuery';
import { monthsBetween, shiftMk } from './reportQuery';
import { legs } from './ledger';
import { monthlyInterest } from './debts';

// ── Targets ─────────────────────────────────────────────────────────────────
export type TargetKind = 'set_aside' | 'refill' | 'by_date';
export type TargetEvery = 'week' | 'month' | 'year';
export interface Target { categoryId: string; kind: TargetKind; amount: number; every?: TargetEvery; by?: string }

export const TARGET_LABEL: Record<TargetKind, string> = { set_aside: 'Set aside', refill: 'Refill up to', by_date: 'Have by a date' };
export const EVERY_LABEL: Record<TargetEvery, string> = { week: 'each week', month: 'each month', year: 'each year' };

/** A "set aside" target expressed per month. */
export function monthlyEquivalent(t: Target): number {
  if (t.kind !== 'set_aside') return t.amount;
  if (t.every === 'week') return Math.round((t.amount * 52) / 12);
  if (t.every === 'year') return Math.round(t.amount / 12);
  return t.amount;
}

/**
 * What a target asks you to assign in `month`, given what the envelope already holds at the start of
 * that month (`carried`, only meaningful with rollover).
 */
export function targetNeed(t: Target, month: string, carried: number): number {
  if (t.kind === 'set_aside') return monthlyEquivalent(t);
  if (t.kind === 'refill') return Math.max(0, t.amount - Math.max(0, carried));
  const by = t.by && t.by >= month ? t.by : month;
  const left = monthsBetween(month, by).length;
  return Math.max(0, Math.ceil((t.amount - Math.max(0, carried)) / left));
}

// ── Rollover envelopes ──────────────────────────────────────────────────────
export interface EnvelopeMonth { month: string; carried: number; assigned: number; spent: number; available: number }

/**
 * One category's envelope from `from` to `to`. With rollover, what's left (or overspent) at the end of a
 * month carries into the next; without it every month starts at zero.
 */
export function envelope(spentByMonth: Map<string, number>, assignedFor: (month: string) => number, rollover: boolean, from: string, to: string): EnvelopeMonth[] {
  const out: EnvelopeMonth[] = [];
  let carry = 0;
  for (const m of monthsBetween(from, to)) {
    const carried = rollover ? carry : 0;
    const assigned = assignedFor(m);
    const spent = spentByMonth.get(m) ?? 0;
    const available = carried + assigned - spent;
    out.push({ month: m, carried, assigned, spent, available });
    carry = available;
  }
  return out;
}

/** Living costs per category per month, from report entries (refunds count negative). */
export function spentByCategoryMonth(entries: Entry[]): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const e of entries) {
    if (e.kind !== 'living' || !e.categoryId) continue;
    let m = out.get(e.categoryId);
    if (!m) out.set(e.categoryId, (m = new Map()));
    m.set(e.month, (m.get(e.month) ?? 0) + e.amount);
  }
  return out;
}

export interface TargetRow { categoryId: string; target?: Target; need: number; assigned: number; spent: number; carried: number; available: number; underfunded: number; rollover: boolean; history: EnvelopeMonth[] }

/** Every category with a target or a budget this month, with its envelope and what's still needed. */
export function planMonth(input: {
  month: string; first: string; categoryIds: string[]; targets: Record<string, Target>;
  spent: Map<string, Map<string, number>>; assignedFor: (categoryId: string, month: string) => number; rollover: (categoryId: string) => boolean;
}): TargetRow[] {
  const from = input.first > shiftMk(input.month, -11) ? input.first : shiftMk(input.month, -11);
  return input.categoryIds.map((id) => {
    const roll = input.rollover(id);
    const history = envelope(input.spent.get(id) ?? new Map(), (m) => input.assignedFor(id, m), roll, from <= input.month ? from : input.month, input.month);
    const now = history.at(-1)!;
    const t = input.targets[id];
    const need = t ? targetNeed(t, input.month, now.carried) : now.assigned;
    return { categoryId: id, target: t, need, assigned: now.assigned, spent: now.spent, carried: now.carried, available: now.available, underfunded: Math.max(0, need - now.assigned), rollover: roll, history };
  });
}

export interface CostToBeMe { needed: number; income: number; gap: number; share: number }
/** Sum of this month's target needs (budget where no target) against expected income. */
export function costToBeMe(rows: TargetRow[], expectedIncome: number): CostToBeMe {
  const needed = rows.reduce((s, r) => s + r.need, 0);
  return { needed, income: expectedIncome, gap: expectedIncome - needed, share: expectedIncome > 0 ? needed / expectedIncome : 0 };
}

// ── Robust statistics ───────────────────────────────────────────────────────
export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/**
 * Hampel filter: a value further than `t` scaled MADs from the median of its window (k each side)
 * is an outlier and is replaced by that median. 1.4826 makes MAD comparable to a standard deviation.
 */
export function hampel(xs: number[], k = 3, t = 3): number[] {
  return xs.map((x, i) => {
    const w = xs.slice(Math.max(0, i - k), i + k + 1);
    const med = median(w);
    const mad = 1.4826 * median(w.map((v) => Math.abs(v - med)));
    return mad > 0 && Math.abs(x - med) > t * mad ? med : x;
  });
}

// ── Age of Money ────────────────────────────────────────────────────────────
export interface AgeOfMoney { days: number | null; series: { month: string; days: number | null }[]; matched: number }

const dayNum = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);

/**
 * YNAB's Age of Money: each outflow from the cash pool is matched to the oldest unspent inflow
 * (first in, first out); a day's age is outflow date − inflow date. The figure is the average age of
 * the last `window` outflows. Moves between pool accounts cancel out; money arriving from outside
 * the pool (income, loans drawn, savings coming back) is an inflow; money leaving it (spending,
 * card and debt payments, moves to investments) is an outflow. Opening balances count as inflows on
 * the account's opening date.
 */
export function ageOfMoney(input: {
  txs: Transaction[]; pool: Set<string>; openings: { accountId: string; date: string; amount: number }[];
  toCRC: (amount: number, accountId: string) => number; today: string; window?: number;
}): AgeOfMoney {
  const window = input.window ?? 10;
  type Ev = { date: string; amount: number };
  const evs: Ev[] = input.openings.filter((o) => input.pool.has(o.accountId) && o.amount > 0).map((o) => ({ date: o.date, amount: input.toCRC(o.amount, o.accountId) }));
  for (const tx of input.txs) {
    if (tx.date > input.today) continue;
    let net = 0;
    for (const lg of legs(tx)) if (input.pool.has(lg.accountId)) net += input.toCRC(lg.amount, lg.accountId);
    if (net) evs.push({ date: tx.date, amount: net });
  }
  evs.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount); // inflows first on the same day
  const queue: { day: number; left: number }[] = [];
  const ages: { date: string; age: number }[] = [];
  let head = 0;
  for (const e of evs) {
    if (e.amount > 0) { queue.push({ day: dayNum(e.date), left: e.amount }); continue; }
    let need = -e.amount, weighted = 0, got = 0;
    const d = dayNum(e.date);
    while (need > 0 && head < queue.length) {
      const q = queue[head]!;
      const take = Math.min(q.left, need);
      weighted += take * (d - q.day); got += take; q.left -= take; need -= take;
      if (q.left <= 0) head++;
    }
    if (got > 0) ages.push({ date: e.date, age: weighted / got });
  }
  const at = (date: string) => { const xs = ages.filter((a) => a.date <= date).slice(-window); return xs.length ? Math.round(xs.reduce((s, a) => s + a.age, 0) / xs.length) : null; };
  const first = ages[0]?.date.slice(0, 7);
  const thisMk = input.today.slice(0, 7);
  const series = first ? monthsBetween(first < shiftMk(thisMk, -11) ? shiftMk(thisMk, -11) : first, thisMk).map((m) => ({ month: m, days: at(m === thisMk ? input.today : `${m}-31`) })) : [];
  return { days: at(input.today), series, matched: ages.length };
}

/** Days of essential spending that liquid money covers. */
export const runwayDays = (liquid: number, monthlyEssentials: number) => (monthlyEssentials > 0 ? Math.max(0, Math.floor(liquid / (monthlyEssentials / 30.44))) : null);

// ── Crossover point ─────────────────────────────────────────────────────────
export interface CrossoverInput {
  balance: number; monthlyContribution: number; annualReturn: number; withdrawalRate: number;
  monthlyExpenses: number; annualInflation: number; maxYears?: number;
}
export interface CrossoverPoint { months: number | null; track: { m: number; balance: number; income: number; expenses: number }[]; target: number }

/**
 * When does balance × withdrawal rate ÷ 12 reach monthly expenses? Balance grows by the return and the
 * contribution every month; expenses grow with inflation. `target` is today's FI number (expenses × 12 ÷ rate).
 */
export function crossover(i: CrossoverInput): CrossoverPoint {
  const max = (i.maxYears ?? 60) * 12;
  const r = Math.pow(1 + i.annualReturn, 1 / 12) - 1, inf = Math.pow(1 + i.annualInflation, 1 / 12) - 1;
  let bal = i.balance, exp = i.monthlyExpenses, months: number | null = null;
  const track: CrossoverPoint['track'] = [];
  for (let m = 0; m <= max; m++) {
    const income = (bal * i.withdrawalRate) / 12;
    if (m % 12 === 0) track.push({ m, balance: Math.round(bal), income: Math.round(income), expenses: Math.round(exp) });
    if (months === null && exp > 0 && income >= exp) { months = m; if (m % 12) track.push({ m, balance: Math.round(bal), income: Math.round(income), expenses: Math.round(exp) }); }
    if (months !== null && m >= months + 36) break; // a few years past the crossover is enough for the chart
    bal = bal * (1 + r) + i.monthlyContribution;
    exp = exp * (1 + inf);
  }
  return { months, track, target: i.withdrawalRate > 0 ? Math.round((i.monthlyExpenses * 12) / i.withdrawalRate) : 0 };
}

// ── Debt plan ───────────────────────────────────────────────────────────────
export interface PlanDebt { id: string; name: string; balance: number; annualRateBps: number; minPayment: number }
export type PlanKind = 'avalanche' | 'snowball' | 'minimums';
export interface DebtPlan { kind: PlanKind; order: string[]; months: number | null; totalInterest: number; payoffMonth: Record<string, number>; track: { m: number; total: number; byDebt: Record<string, number> }[] }

/**
 * Pay every minimum, then send whatever is left of `budget` to the first debt in the order
 * (avalanche: highest rate; snowball: smallest balance). A cleared debt's minimum rolls to the next.
 * `minimums` pays only the minimums (the "do nothing extra" baseline). Same maths as payoffStrategy,
 * plus the month-by-month track for the chart.
 */
export function debtPlan(debts: PlanDebt[], budget: number, kind: PlanKind, maxMonths = 600): DebtPlan {
  const live = debts.filter((d) => d.balance > 0);
  const order = [...live].sort((a, b) => (kind === 'snowball' ? a.balance - b.balance || b.annualRateBps - a.annualRateBps : b.annualRateBps - a.annualRateBps || a.balance - b.balance)).map((d) => d.id);
  const bal = new Map(live.map((d) => [d.id, d.balance]));
  const payoffMonth: Record<string, number> = {};
  const snap = (m: number) => { const byDebt: Record<string, number> = {}; let total = 0; for (const [id, b] of bal) { byDebt[id] = Math.max(0, b); total += Math.max(0, b); } return { m, total, byDebt }; };
  const track = [snap(0)];
  const mins = live.reduce((s, d) => s + d.minPayment, 0);
  const cap = kind === 'minimums' ? mins : Math.max(budget, mins);
  let interest = 0, m = 0;
  const left = () => [...bal.values()].some((b) => b > 0);
  while (left() && m < maxMonths) {
    m++;
    for (const d of live) { const b = bal.get(d.id)!; if (b > 0) { const i = monthlyInterest(b, d.annualRateBps); bal.set(d.id, b + i); interest += i; } }
    let money = kind === 'minimums' ? live.filter((d) => bal.get(d.id)! > 0).reduce((s, d) => s + d.minPayment, 0) : cap;
    const start = money;
    for (const d of live) { const b = bal.get(d.id)!; if (b <= 0) continue; const pay = Math.min(d.minPayment, b, money); bal.set(d.id, b - pay); money -= pay; }
    if (kind !== 'minimums') for (const id of order) { if (money <= 0) break; const b = bal.get(id)!; if (b <= 0) continue; const pay = Math.min(b, money); bal.set(id, b - pay); money -= pay; }
    for (const d of live) if (bal.get(d.id)! <= 0 && payoffMonth[d.id] === undefined) payoffMonth[d.id] = m;
    track.push(snap(m));
    if (money === start) break;
  }
  const done = !left();
  return { kind, order, months: done ? m : null, totalInterest: interest, payoffMonth, track };
}

/** A sensible minimum for a credit card when none is known: 3 % of the balance, at least ₡5 000. */
export const cardMinimum = (owed: number) => Math.min(owed, Math.max(Math.round(owed * 0.03), 5_000_00));
