/**
 * Monthly and yearly review (v0.40): the deterministic pieces — which things went well this month,
 * and how a year's months rank. No AI: every line is a comparison you can check in the reports.
 */
import { priv } from '../lib/money';
import type { MonthFlow } from './ledger';
import type { BudgetRow } from './statements';

export interface Win { key: string; text: string }

export interface WinInput {
  flow: MonthFlow;
  prevFlow?: MonthFlow;
  grid: BudgetRow[];            // budget grid for just this month
  savingsTarget: number;        // 0..1
  noSpendDays: number;
  netWorthChange?: number;      // cents, end of month vs end of the month before
}

const crcShort = (n: number) => priv(`₡${Math.round(n / 100).toLocaleString('en-US')}`);

/** Things that went well, in a fixed order. Empty when nothing qualifies — the page says so honestly. */
export function monthWins(i: WinInput): Win[] {
  const out: Win[] = [];
  const f = i.flow;
  const budgeted = i.grid.filter((r) => r.cells[0]?.ratio !== null && r.cells[0]?.ratio !== undefined);
  const within = budgeted.filter((r) => (r.cells[0]!.ratio ?? 2) <= 1);
  if (budgeted.length && within.length === budgeted.length) out.push({ key: 'budget-all', text: `Every budget held: ${within.length} of ${budgeted.length} categories within plan.` });
  else if (within.length) out.push({ key: 'budget-some', text: `${within.length} of ${budgeted.length} budgets held.` });
  if (f.income > 0 && f.saved / f.income >= i.savingsTarget) out.push({ key: 'saved', text: `Saved ${Math.round((f.saved / f.income) * 100)}% of income (target ${Math.round(i.savingsTarget * 100)}%).` });
  if (f.loanPaid > 0) out.push({ key: 'debt', text: `Paid ${crcShort(f.loanPaid)} of debt principal.` });
  if (i.prevFlow && i.prevFlow.expenses > 0 && f.expenses < i.prevFlow.expenses) out.push({ key: 'less', text: `Living costs ${crcShort(i.prevFlow.expenses - f.expenses)} lower than the month before.` });
  if (f.income > 0 && f.freeCash >= 0) out.push({ key: 'free', text: `Ended with ${crcShort(f.freeCash)} unassigned — no shortfall.` });
  if (i.noSpendDays >= 5) out.push({ key: 'nospend', text: `${i.noSpendDays} days with no living-cost spending.` });
  if (i.netWorthChange !== undefined && i.netWorthChange > 0) out.push({ key: 'nw', text: `Net worth up ${crcShort(i.netWorthChange)}.` });
  return out;
}

export interface MonthRank { month: string; income: number; living: number; net: number; savingsRate: number }

/** A year's months with activity, plus the best (highest earned − spent) and the hardest. */
export function rankMonths(flows: MonthFlow[]): { months: MonthRank[]; best?: MonthRank; worst?: MonthRank } {
  const months = flows.filter((f) => f.income || f.expenses).map((f) => ({ month: f.month, income: f.income, living: f.expenses, net: f.income - f.expenses, savingsRate: f.income > 0 ? f.saved / f.income : 0 }));
  if (!months.length) return { months };
  const sorted = [...months].sort((a, b) => b.net - a.net);
  return { months, best: sorted[0], worst: sorted.length > 1 ? sorted.at(-1) : undefined };
}

export const reviewKey = (mode: 'month' | 'year', period: string) => (mode === 'year' ? `Y${period}` : period);
