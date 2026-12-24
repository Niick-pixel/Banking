import { isCardPaymentCategory } from './cards';
/**
 * The Monthly Tracker (budget vs actual), mirroring the workbook's 2026 Tracker
 * sheet, but derived from transactions instead of SUMIFS.
 */
import type { Budget, Category, Transaction } from './schemas';
import { CATEGORY_GROUPS } from './schemas';
import { monthlyFlows, type FlowContext } from './ledger';
import { daysInMonth, type ISODate } from '../lib/dates';

export interface TrackerRow {
  category: Category;
  budget: number;           // monthly budget (0 = none)
  months: number[];         // 12 actuals (signed: savings withdrawals negative)
  ytd: number;
  /** Shown for reference (card payments), left out of the section total and spending. */
  memo?: boolean;
  avg: number;              // ytd / months with data (like the workbook)
  vsBudget: number;         // budget − avg
  pctOfIncome: number;      // ytd / ytd income
  over: boolean[];          // per month: expense over budget / saving under budget
  monthBudgets: number[];   // 12 budgets: a month's own budget, else the default
}
export interface TrackerSection { group: Category['group']; rows: TrackerRow[]; subtotal: { budget: number; months: number[]; ytd: number; avg: number } }
export interface Tracker {
  year: number;
  monthsWithData: number;
  sections: TrackerSection[];
  /** expenses = real spending (interest included). loanPaid = loan principal paid back: debt going
   *  down, not money consumed, so it is its own line and never part of expenses. */
  income: number[]; expenses: number[]; loanPaid: number[];
  /** Card payments logged as expenses (old workbook rows): not spending, but the workbook's cash-basis total had them. */
  cardUntracked: number[]; saved: number[]; invested: number[]; net: number[]; freeCash: number[];
  ytd: { income: number; expenses: number; loanPaid: number; saved: number; invested: number; net: number; freeCash: number };
  /** expenses: Fixed + Living + Discretionary budgets. debt: Debt Service budgets (loan payments). */
  budgetTotals: { income: number; expenses: number; debt: number; saved: number; invested: number };
}

export function budgetFor(budgets: Budget[], categoryId: string, month: string): number {
  const specific = budgets.find((b) => b.categoryId === categoryId && b.month === month);
  if (specific) return specific.amount;
  return budgets.find((b) => b.categoryId === categoryId && b.month === '*')?.amount ?? 0;
}

const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);

export function computeTracker(year: number, txs: Transaction[], categories: Category[], budgets: Budget[], ctx: FlowContext): Tracker {
  const yearTx = txs.filter((t) => t.date.startsWith(`${year}-`));
  const flows = monthlyFlows(yearTx, { ...ctx, allTransactions: ctx.allTransactions ?? txs });
  const mk = (m: number) => `${year}-${String(m + 1).padStart(2, '0')}`;
  const income = Array.from({ length: 12 }, (_, m) => flows.get(mk(m))?.income ?? 0);
  const expenses = Array.from({ length: 12 }, (_, m) => flows.get(mk(m))?.expenses ?? 0);
  const loanPaid = Array.from({ length: 12 }, (_, m) => flows.get(mk(m))?.loanPaid ?? 0);
  const cardUntracked = Array.from({ length: 12 }, (_, m) => flows.get(mk(m))?.cardPaidUntracked ?? 0);
  const saved = Array.from({ length: 12 }, (_, m) => flows.get(mk(m))?.saved ?? 0);
  const invested = Array.from({ length: 12 }, (_, m) => flows.get(mk(m))?.invested ?? 0);
  const net = income.map((v, i) => v - expenses[i]!);
  const freeCash = Array.from({ length: 12 }, (_, m) => flows.get(mk(m))?.freeCash ?? 0);
  const monthsWithData = Math.max(1, income.filter((v) => v > 0).length);
  const ytdIncome = sum(income);

  const sections: TrackerSection[] = CATEGORY_GROUPS.map((group) => {
    const rows = categories.filter((c) => c.group === group && !c.archived).map((category): TrackerRow => {
      const months = Array.from({ length: 12 }, (_, m) => flows.get(mk(m))?.byCategory.get(category.id) ?? 0);
      const budget = budgetFor(budgets, category.id, '*');
      const ytd = sum(months);
      const avg = Math.round(ytd / monthsWithData);
      const monthBudgets = Array.from({ length: 12 }, (_, m) => budgetFor(budgets, category.id, mk(m)));
      const over = months.map((v, m) => {
        const b = monthBudgets[m]!;
        if (!b || !v) return false;
        if (group === 'Income') return false;
        if (group === 'Savings') return v < b;
        return v > b;
      });
      return { category, memo: isCardPaymentCategory(category) || undefined, budget, months, ytd, avg, vsBudget: budget - avg, pctOfIncome: ytdIncome ? ytd / ytdIncome : 0, over, monthBudgets };
    });
    const counted = rows.filter((r) => !r.memo);
    const months = Array.from({ length: 12 }, (_, m) => sum(counted.map((r) => r.months[m]!)));
    const ytd = sum(months);
    return { group, rows, subtotal: { budget: sum(counted.map((r) => r.budget)), months, ytd, avg: Math.round(ytd / monthsWithData) } };
  });
  const bt = (gs: Category['group'][]) => sum(sections.filter((s) => gs.includes(s.group)).map((s) => s.subtotal.budget));
  return {
    year, monthsWithData, sections, income, expenses, loanPaid, cardUntracked, saved, invested, net, freeCash,
    ytd: { income: ytdIncome, expenses: sum(expenses), loanPaid: sum(loanPaid), saved: sum(saved), invested: sum(invested), net: sum(net), freeCash: sum(freeCash) },
    budgetTotals: { income: bt(['Income']), expenses: bt(['Fixed', 'Living', 'Discretionary']), debt: bt(['Debt Service']), saved: bt(['Savings']), invested: bt(['Investment']) },
  };
}

export interface BudgetAlert { category: Category; spent: number; budget: number; pct: number; projected: number; level: 'warn' | 'full' | 'over' }

/** Current-month pace: "at this pace you'll spend ₡X". Alerts at `warnAt` (default 80%) and 100%. */
export function budgetAlerts(t: Tracker, today: ISODate, warnAt = 0.8): BudgetAlert[] {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  if (y !== t.year) return [];
  const dim = daysInMonth(y, m);
  const out: BudgetAlert[] = [];
  for (const s of t.sections) {
    if (!['Fixed', 'Living', 'Discretionary'].includes(s.group)) continue; // spending only: payments are in Plans
    for (const r of s.rows) {
      const spent = r.months[m - 1]!;
      const budget = r.monthBudgets[m - 1]!; // this month's own budget (v0.61: was the default, so a raised December still alerted)
      if (!budget || spent <= 0) continue;
      const pct = spent / budget;
      // Fixed costs are lumpy (rent lands once), so only project living/discretionary.
      const projected = ['Living', 'Discretionary'].includes(s.group) ? Math.round((spent / d) * dim) : spent;
      if (pct >= warnAt) out.push({ category: r.category, spent, budget, pct, projected, level: pct > 1 ? 'over' : pct === 1 ? 'full' : 'warn' });
    }
  }
  return out.sort((a, b) => b.pct - a.pct);
}

/**
 * Average monthly spending in `groups` (e.g. Fixed + Living, the essentials), over the year's FINISHED months
 * with income (before `currentMonth`): the month under way is only part-spent and would pull the average down.
 * Falls back to the tracker's own average (current month included) when no earlier month has income.
 */
export function finishedMonthsAverage(t: Tracker, groups: Category['group'][], currentMonth: string): number {
  const mk = (m: number) => `${t.year}-${String(m + 1).padStart(2, '0')}`;
  const sections = t.sections.filter((s) => groups.includes(s.group));
  const done = t.income.map((v, m) => (v > 0 && mk(m) < currentMonth ? m : -1)).filter((m) => m >= 0);
  if (!done.length) return sum(sections.map((s) => s.subtotal.avg));
  return Math.round(sum(done.map((m) => sum(sections.map((s) => s.subtotal.months[m]!)))) / done.length);
}
