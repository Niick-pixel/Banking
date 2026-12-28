import { priv } from '../lib/money';
/**
 * Plan → What if: a 24-month runway simulator. It starts from today's real position (liquid money, the usual
 * monthly income and living costs, the debts you pay) and lets you stack what-ifs: income stops or drops from a
 * month, a one-off cost, a new loan, the dollar moves, living costs cut. Each month: money at the start, plus
 * income, minus living costs, debt payments, the new loan's cuota and one-off costs, gives the money left at
 * its end. The runway is the first month that ends below zero.
 *
 * All amounts are integer céntimos (dollars in cents where named `usd`). Rates are céntimos per 1 USD, like
 * the rest of the app. Pure: the page builds the base from the ledger.
 */
import { monthlyInterest, paymentForTerm } from './debts';
import type { Debt, Transaction } from './schemas';
import type { UsdMonth } from './dollars';

export const HORIZON = 24;

export interface WhatIfDebt {
  id: string; name: string; currency: 'CRC' | 'USD';
  /** Still owed, in the debt's currency. */
  balance: number;
  annualRateBps: number;
  /** The monthly payment, in the debt's currency. */
  payment: number;
}

/** Today's position and the usual month, before any what-if. */
export interface WhatIfBase {
  /** The first simulated month (YYYY-MM): next month. */
  startMonth: string;
  /** Liquid money held in colones, and in dollars (cents). */
  liquidCRC: number; liquidUSD: number;
  /** Usual monthly income, all of it in colones at the rates of the day (as Home counts it), and the part that came in dollars (cents). */
  income: number; incomeUSD: number;
  /** Usual monthly living costs without loan interest (loans are paid below), in colones, and the dollar part (cents). */
  living: number; livingUSD: number;
  debts: WhatIfDebt[];
  /** Today's rate, céntimos per USD (0 when none is known). */
  rate: number;
  /** How many full months the averages come from. */
  monthsAveraged: number;
}

export interface WhatIfLoan {
  amount: number; annualRateBps: number; months: number;
  /** First cuota in this month (1 = the first simulated month). */
  startMonth: number;
  /** The money lands in your account (otherwise it pays for something straight away, like a car). */
  received: boolean;
}
export interface WhatIfScenario {
  /** Income drops by `dropPct` (100 = stops) from month `fromMonth` (1-based). */
  income?: { fromMonth: number; dropPct: number };
  oneOffs?: { month: number; amount: number; label?: string }[];
  loan?: WhatIfLoan;
  /** The dollar moves to this rate (céntimos per USD), from the first month. */
  rate?: number;
  /** Living costs cut by this share, 0..100. */
  livingCutPct?: number;
}

export interface WhatIfMonth {
  n: number; month: string;
  start: number; income: number; living: number; debts: number; loan: number; oneOff: number; loanIn: number;
  net: number; end: number;
}
export interface WhatIfResult {
  months: WhatIfMonth[];
  /** Months until the money runs out: the first month that ends below zero (1 = the first month). Null when it lasts the 24 months. */
  runway: number | null;
  lowest: { n: number; month: string; end: number };
  /** The new loan's cuota (0 without a loan). */
  cuota: number;
  rate: number;
}

export function shiftMonth(mk: string, k: number): string {
  const [y, m] = mk.split('-').map(Number) as [number, number];
  const t = y * 12 + (m - 1) + k;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

/** Full months to average: of the `n` months before `currentMonth`, those that have any movement (newest first). */
export function monthsToAverage(flowMonths: Iterable<string>, currentMonth: string, n = 6): string[] {
  const have = new Set(flowMonths);
  const out: string[] = [];
  for (let k = 1; k <= n; k++) { const m = shiftMonth(currentMonth, -k); if (have.has(m)) out.push(m); }
  return out;
}

export const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);

const usdToCRC = (usd: number, rate: number) => Math.round((usd * rate) / 100);

/** Month by month for 24 months. */
export function simulate(base: WhatIfBase, sc: WhatIfScenario = {}): WhatIfResult {
  const r0 = base.rate;
  const R = sc.rate && sc.rate > 0 ? sc.rate : r0;
  const fxDelta = (usd: number) => (r0 > 0 ? Math.round((usd * (R - r0)) / 100) : 0);
  const cut = Math.max(0, Math.min(100, sc.livingCutPct ?? 0)) / 100;
  const baseIncome = base.income + fxDelta(base.incomeUSD);
  const baseLiving = Math.round((base.living + fxDelta(base.livingUSD)) * (1 - cut));
  const debts = base.debts.filter((d) => d.balance > 0 && d.payment > 0).map((d) => ({ ...d }));
  const loan = sc.loan && sc.loan.amount > 0 && sc.loan.months > 0 ? sc.loan : undefined;
  const cuota = loan ? paymentForTerm(loan.amount, loan.annualRateBps, loan.months) : 0;
  let loanBal = loan?.amount ?? 0;
  let cash = base.liquidCRC + (R > 0 ? usdToCRC(base.liquidUSD, R) : 0);
  const months: WhatIfMonth[] = [];
  for (let n = 1; n <= HORIZON; n++) {
    const start = cash;
    const drop = sc.income && n >= sc.income.fromMonth ? Math.max(0, Math.min(100, sc.income.dropPct)) / 100 : 0;
    const income = Math.round(baseIncome * (1 - drop));
    let debtPay = 0;
    for (const d of debts) {
      if (d.balance <= 0) continue;
      const interest = monthlyInterest(d.balance, d.annualRateBps);
      const pay = Math.min(d.payment, d.balance + interest);
      d.balance = Math.max(0, d.balance - (pay - interest));
      debtPay += d.currency === 'USD' ? usdToCRC(pay, R) : pay;
    }
    let loanPay = 0, loanIn = 0;
    if (loan) {
      if (n === loan.startMonth && loan.received) loanIn = loan.amount;
      if (n >= loan.startMonth && loanBal > 0) {
        const interest = monthlyInterest(loanBal, loan.annualRateBps);
        loanPay = Math.min(cuota, loanBal + interest);
        loanBal = Math.max(0, loanBal - (loanPay - interest));
      }
    }
    const oneOff = (sc.oneOffs ?? []).filter((o) => o.month === n && o.amount > 0).reduce((s, o) => s + o.amount, 0);
    const net = income + loanIn - baseLiving - debtPay - loanPay - oneOff;
    cash = start + net;
    months.push({ n, month: shiftMonth(base.startMonth, n - 1), start, income, living: baseLiving, debts: debtPay, loan: loanPay, oneOff, loanIn, net, end: cash });
  }
  const out = months.find((m) => m.end < 0);
  const low = months.reduce((a, b) => (b.end < a.end ? b : a), months[0]!);
  return { months, runway: out ? out.n : null, lowest: { n: low.n, month: low.month, end: low.end }, cuota, rate: R };
}

/** True when the scenario changes nothing. */
export const isEmptyScenario = (sc: WhatIfScenario) =>
  !(sc.income && sc.income.dropPct > 0) && !(sc.oneOffs ?? []).some((o) => o.amount > 0) && !(sc.loan && sc.loan.amount > 0) && !sc.rate && !sc.livingCutPct;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (mk: string) => `${MONTHS[Number(mk.slice(5, 7)) - 1]} ${mk.slice(0, 4)}`;
const fmt = (n: number) => priv(`${n < 0 ? '-' : ''}₡${Math.abs(Math.round(n / 100)).toLocaleString('en-US')}`);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** A month's usual result in month 1: income minus living costs, debts and the new loan (one-off costs and loan money left out). */
export const regularNet = (m: WhatIfMonth) => m.income - m.living - m.debts - m.loan;

/** A few plain sentences about the result, compared with things as they are. */
export function summarize(res: WhatIfResult, baseline: WhatIfResult, sc: WhatIfScenario): string[] {
  const lines: string[] = [];
  const last = res.months.at(-1)!, baseLast = baseline.months.at(-1)!;
  const first = res.months[0]!;
  if (res.runway === null) {
    lines.push(last.end >= first.start
      ? `Your money lasts the whole 24 months and grows to ${fmt(last.end)} by ${monthName(last.month)}.`
      : `Your money lasts the whole 24 months, but it shrinks to ${fmt(last.end)} by ${monthName(last.month)}.`);
  } else {
    const m = res.months[res.runway - 1]!;
    lines.push(`Runway: ${plural(res.runway, 'month')}. The money runs out in ${monthName(m.month)}, when it would reach ${fmt(m.end)}.`);
  }
  const outgo = first.living + first.debts + first.loan;
  const regular = first.income - outgo;
  if (regular < 0) lines.push(`A month starts ${fmt(-regular)} short: ${fmt(first.income)} comes in, ${fmt(outgo)} goes out.`);
  else lines.push(`A month leaves ${fmt(regular)} over: ${fmt(first.income)} comes in, ${fmt(outgo)} goes out.`);
  if (!isEmptyScenario(sc)) {
    const diff = last.end - baseLast.end;
    if (diff !== 0) lines.push(`Compared with things as they are, you'd have ${fmt(Math.abs(diff))} ${diff < 0 ? 'less' : 'more'} after 24 months.`);
    if (baseline.runway === null && res.runway !== null) lines.push(`As things are, the money would last the full 24 months.`);
    else if (baseline.runway !== null && res.runway === null) lines.push(`As things are, it would run out in month ${baseline.runway}: these changes fix that.`);
    else if (baseline.runway !== null && res.runway !== null && baseline.runway !== res.runway) lines.push(`As things are, it would run out in month ${baseline.runway}.`);
  }
  if (res.cuota > 0) lines.push(`The new loan's cuota is ${fmt(res.cuota)} a month.`);
  if (res.lowest.end < first.start && res.runway === null && res.lowest.n < HORIZON) lines.push(`The lowest point is ${fmt(res.lowest.end)} in ${monthName(res.lowest.month)}.`);
  return lines;
}

export interface WhatIfPreset { id: string; name: string; scenario: WhatIfScenario }

export interface BaseInput {
  today: string;
  /** l.flows: income, living costs (expenses) and the loan interest inside them, per month, in colones. */
  flows: Map<string, { income: number; expenses: number; interestPaid: number }>;
  /** The dollar part of the same months (dollars.ts usdFlowsByMonth over `months`). */
  usd?: Map<string, UsdMonth>;
  /** The averaged months (monthsToAverage). */
  months: string[];
  /** Liquid accounts (isLiquid, not cards) with today's balance, in their own currency. */
  liquid: { currency: string; balance: number }[];
  /** Active debts with what is still owed. */
  debts: { debt: Debt; balance: number }[];
  transactions: Transaction[];
  rate: number;
}

/** The usual month and today's position, from the ledger. */
export function buildBase(inp: BaseInput): WhatIfBase {
  const ms = inp.months;
  const fl = ms.map((m) => inp.flows.get(m)).filter((f): f is NonNullable<typeof f> => !!f);
  const u = ms.map((m) => inp.usd?.get(m) ?? { income: 0, living: 0, payments: 0 });
  const paid = new Map<string, number>();
  const want = new Set(ms);
  for (const t of inp.transactions) if (t.kind === 'debt_payment' && want.has(t.date.slice(0, 7)) && !t.tags.includes('settled')) paid.set(t.debtId, (paid.get(t.debtId) ?? 0) + t.amount);
  const debts: WhatIfDebt[] = inp.debts.filter((d) => d.balance > 0 && d.debt.status === 'active').map(({ debt: d, balance }) => ({
    id: d.id, name: d.creditor, currency: d.currency === 'USD' ? 'USD' : 'CRC', balance, annualRateBps: d.annualRateBps,
    payment: d.plannedMonthlyPayment ?? (ms.length ? Math.round((paid.get(d.id) ?? 0) / ms.length) : 0),
  }));
  return {
    startMonth: shiftMonth(inp.today.slice(0, 7), 1),
    liquidCRC: inp.liquid.filter((a) => a.currency === 'CRC').reduce((s, a) => s + a.balance, 0),
    liquidUSD: inp.liquid.filter((a) => a.currency === 'USD').reduce((s, a) => s + a.balance, 0),
    income: avg(fl.map((f) => f.income)), incomeUSD: avg(u.map((x) => x.income)),
    living: avg(fl.map((f) => f.expenses - f.interestPaid)), livingUSD: avg(u.map((x) => x.living)),
    debts, rate: inp.rate, monthsAveraged: fl.length,
  };
}
