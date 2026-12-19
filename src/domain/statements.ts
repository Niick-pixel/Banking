/**
 * Financial statements (v0.40), from the same journal as everything else:
 *
 *   balance sheet      what you own and owe on a date, by class, with each account underneath
 *   income statement   income by source minus living costs by group → category, for a period
 *   cash-flow statement how "earned − spent" became "left over": saving, stock, debt, lending
 *                      (adds up to MonthFlow.freeCash exactly)
 *   trial balance      every book's balance per currency, debits = credits (the books balance)
 *   budget grid        each budgeted category, month by month: actual ÷ budget, hit rate, average overrun
 *
 * Amounts are céntimos. Balance-sheet amounts are colones at today's rate.
 */
import type { Account, Budget, Debt, Transaction } from './schemas';
import { debtOpeningPostings, postingsOf, type Book, type JournalContext } from './journal';
import type { BalanceSheet } from './networth';
import type { MonthFlow } from './ledger';
import { budgetFor } from './tracker';
import { monthsBetween, runQuery, type Entry, type Labels, type MonthRange } from './reportQuery';

export interface Line { key: string; label: string; amount: number; children?: Line[] }
const total = (ls: Line[]) => ls.reduce((s, l) => s + l.amount, 0);

// ── Balance sheet ───────────────────────────────────────────────────────────

const ASSET_CLASS: Record<Account['type'], string> = {
  checking: 'Cash & bank', cash: 'Cash & bank', savings: 'Savings', goal_savings: 'Savings', loan_fund: 'Savings',
  association_voluntary: 'Association & cesantía', association_cesantia: 'Association & cesantía',
  investment: 'Investments', receivable: 'Money I lent', credit_card: 'Cards in credit',
};
const ASSET_ORDER = ['Cash & bank', 'Savings', 'Association & cesantía', 'Investments', 'Money I lent', 'Cards in credit'];

export interface BalanceSheetStatement { month: string; assets: Line[]; liabilities: Line[]; totalAssets: number; totalLiabilities: number; equity: number }

/**
 * A month-end balance sheet (from networth.balanceSheet) grouped into classes. A card you owe on is a
 * liability; a card in credit (you paid more than you owed) is an asset. Debts are grouped into people and loans.
 */
export function balanceSheetStatement(b: BalanceSheet, accounts: Account[], debts: Debt[], toCRC: (amount: number, currency: string) => number): BalanceSheetStatement {
  const acc = new Map(accounts.map((a) => [a.id, a]));
  const classes = new Map<string, Line[]>();
  const cards: Line[] = [];
  for (const a of b.accounts) {
    const x = acc.get(a.accountId);
    if (!x) continue;
    const v = toCRC(a.balance, x.currency);
    if (x.type === 'credit_card' && v < 0) { cards.push({ key: x.id, label: x.name, amount: -v }); continue; }
    if (v === 0) continue;
    const cls = ASSET_CLASS[x.type];
    classes.set(cls, [...(classes.get(cls) ?? []), { key: x.id, label: x.name, amount: v }]);
  }
  const assets = ASSET_ORDER.filter((c) => classes.has(c)).map((c) => ({ key: c, label: c, amount: total(classes.get(c)!), children: classes.get(c)!.sort((p, q) => q.amount - p.amount) }));
  const people: Line[] = [], loans: Line[] = [];
  for (const d of b.debts) {
    const debt = debts.find((x) => x.id === d.debtId);
    const line = { key: d.debtId, label: debt?.creditor ?? 'Debt', amount: debt ? toCRC(d.balance, debt.currency) : d.balance };
    (debt?.kind === 'family' ? people : loans).push(line);
  }
  const liabilities: Line[] = [];
  if (cards.length) liabilities.push({ key: 'cards', label: 'Credit cards', amount: total(cards), children: cards });
  if (loans.length) liabilities.push({ key: 'loans', label: 'Loans', amount: total(loans), children: loans });
  if (people.length) liabilities.push({ key: 'people', label: 'People I owe', amount: total(people), children: people });
  if (b.tasaCeroPending) liabilities.push({ key: 'tasa', label: 'Tasa Cero still to bill', amount: b.tasaCeroPending });
  const totalAssets = total(assets), totalLiabilities = total(liabilities);
  return { month: b.month, assets, liabilities, totalAssets, totalLiabilities, equity: totalAssets - totalLiabilities };
}

// ── Income statement ────────────────────────────────────────────────────────

export interface IncomeStatement { income: Line[]; living: Line[]; totalIncome: number; totalLiving: number; net: number; interest: number }

/** Income by source, living costs by group with categories underneath, for a period. */
export function incomeStatement(entries: Entry[], range: MonthRange, labels: Labels): IncomeStatement {
  const inc = runQuery(entries, { range, measure: 'income', split: 'category' }, labels);
  const liv = runQuery(entries, { range, measure: 'living', split: 'category' }, labels);
  const groups = new Map<string, Line[]>();
  for (const r of liv.rows) {
    const g = r.key === '-' ? 'No group' : labels.category(r.key)?.group ?? 'No group';
    groups.set(g, [...(groups.get(g) ?? []), { key: r.key, label: r.label, amount: r.total }]);
  }
  const living = [...groups.entries()].map(([g, ls]) => ({ key: g, label: g, amount: total(ls), children: ls })).sort((a, b) => b.amount - a.amount);
  const interest = runQuery(entries, { range, measure: 'living', split: 'none', filter: (e) => e.costOfDebt }, labels).total;
  return { income: inc.rows.map((r) => ({ key: r.key, label: r.label === 'No category' ? 'Other income' : r.label, amount: r.total })), living, totalIncome: inc.total, totalLiving: liv.total, net: inc.total - liv.total, interest };
}

// ── Cash-flow statement ─────────────────────────────────────────────────────

export interface CashFlowSection { key: string; label: string; lines: Line[]; total: number }
export interface CashFlowStatement { sections: CashFlowSection[]; leftOver: number }

/**
 * How what you earned minus what you spent turned into what was left. Each line is signed: money that
 * left your spending accounts is negative. The sections always add up to MonthFlow.freeCash.
 */
export function cashFlowStatement(f: MonthFlow): CashFlowStatement {
  const sec = (key: string, label: string, lines: Line[]): CashFlowSection => ({ key, label, lines: lines.filter((l) => l.amount !== 0), total: total(lines) });
  const sections = [
    sec('living', 'Earning and spending', [{ key: 'income', label: 'Income', amount: f.income }, { key: 'living', label: 'Living costs', amount: -f.expenses }]),
    sec('saving', 'Saving', [{ key: 'saved', label: f.saved >= 0 ? 'Put into savings' : 'Taken from savings', amount: -f.saved }]),
    sec('stock', 'Stock to resell', [{ key: 'invested', label: 'Bought to resell', amount: -f.invested }]),
    sec('debt', 'Debt', [
      { key: 'loanPaid', label: 'Loan principal paid', amount: -(f.loanPaid - f.peoplePaid) },
      { key: 'peoplePaid', label: 'Paid to people I owe', amount: -f.peoplePaid },
      { key: 'cardOld', label: 'Card debt from before tracking', amount: -f.cardPaidPreApp },
      { key: 'drawn', label: 'Loans drawn', amount: f.loanDrawn },
      { key: 'peopleIn', label: 'Received from people I owe', amount: f.peopleReceived },
    ]),
    sec('lending', 'Lending', [{ key: 'lent', label: f.lentNet >= 0 ? 'Lent out (net)' : 'Paid back to me (net)', amount: -f.lentNet }]),
  ].filter((s) => s.lines.length);
  return { sections, leftOver: sections.reduce((s, x) => s + x.total, 0) };
}

// ── Trial balance ───────────────────────────────────────────────────────────

export interface TBRow { key: string; book: Book; currency: string; balance: number; debit: number; credit: number }
export interface TrialBalance { rows: TBRow[]; totals: Record<string, { debit: number; credit: number }>; balanced: boolean }

/**
 * Every book's balance on `asOf`, per currency: opening balances, debts' opening amounts and adjustments,
 * and every movement. Debits (positive) must equal credits (negative) in each currency.
 */
export function trialBalanceStatement(accounts: Account[], txs: Transaction[], debts: Debt[], ctx: JournalContext, asOf: string): TrialBalance {
  const m = new Map<string, TBRow>();
  const add = (key: string, book: Book, currency: string, amount: number) => {
    const id = `${key}|${currency}`;
    const r = m.get(id) ?? { key, book, currency, balance: 0, debit: 0, credit: 0 };
    r.balance += amount; m.set(id, r);
  };
  for (const a of accounts) if (a.openingBalance && a.openingDate <= asOf) {
    add(`acct:${a.id}`, a.type === 'credit_card' ? 'liability' : 'asset', a.currency, a.openingBalance);
    add('equity:opening', 'equity', a.currency, -a.openingBalance);
  }
  for (const d of debts) for (const e of debtOpeningPostings(d)) if (e.date <= asOf) for (const p of e.postings) add(p.key, p.book, p.currency, p.amount);
  for (const t of txs) if (t.date <= asOf) for (const p of postingsOf(t, ctx)) add(p.key, p.book, p.currency, p.amount);
  const totals: TrialBalance['totals'] = {};
  const rows = [...m.values()].filter((r) => r.balance !== 0).map((r) => ({ ...r, debit: Math.max(0, r.balance), credit: Math.max(0, -r.balance) }));
  for (const r of rows) { const t = (totals[r.currency] ??= { debit: 0, credit: 0 }); t.debit += r.debit; t.credit += r.credit; }
  const order: Book[] = ['asset', 'liability', 'equity', 'income', 'expense'];
  rows.sort((a, b) => order.indexOf(a.book) - order.indexOf(b.book) || a.currency.localeCompare(b.currency) || a.key.localeCompare(b.key));
  return { rows, totals, balanced: Object.values(totals).every((t) => t.debit === t.credit) };
}

// ── Budget vs actual, year grid ─────────────────────────────────────────────

export interface BudgetCell { month: string; budget: number; actual: number; ratio: number | null }
export interface BudgetRow { categoryId: string; name: string; group: string; cells: BudgetCell[]; budgeted: number; hit: number; avgOver: number; actual: number; budget: number }

/**
 * Each category with a budget in the range: actual living costs vs budget per month. Hit = months within
 * budget out of months budgeted; avgOver = average overrun in the months that went over.
 */
export function budgetGrid(entries: Entry[], budgets: Budget[], range: MonthRange, labels: Labels, isSpending: (categoryId: string) => boolean): BudgetRow[] {
  const months = monthsBetween(range.from, range.to);
  const q = runQuery(entries, { range, measure: 'living', split: 'category' }, labels);
  const actualOf = new Map(q.rows.map((r) => [r.key, r.byMonth]));
  const ids = [...new Set(budgets.map((b) => b.categoryId))].filter(isSpending);
  const rows: BudgetRow[] = [];
  for (const id of ids) {
    const cells = months.map((mk) => {
      const budget = budgetFor(budgets, id, mk), actual = Math.max(0, actualOf.get(id)?.get(mk) ?? 0);
      return { month: mk, budget, actual, ratio: budget > 0 ? actual / budget : null };
    });
    const withBudget = cells.filter((c) => c.budget > 0);
    if (!withBudget.length) continue;
    const over = withBudget.filter((c) => c.actual > c.budget);
    const c = labels.category(id);
    rows.push({
      categoryId: id, name: c?.name ?? 'Category', group: c?.group ?? '', cells, budgeted: withBudget.length,
      hit: withBudget.length - over.length,
      avgOver: over.length ? Math.round(over.reduce((s, x) => s + x.actual - x.budget, 0) / over.length) : 0,
      actual: cells.reduce((s, x) => s + x.actual, 0), budget: cells.reduce((s, x) => s + x.budget, 0),
    });
  }
  return rows.sort((a, b) => a.hit / a.budgeted - b.hit / b.budgeted || b.avgOver - a.avgOver);
}

/** A readable name for a journal key ("acct:chk" → the account's name). */
export function bookLabel(key: string, names: { account: (id: string) => string | undefined; category: (id: string) => string | undefined; debt: (id: string) => string | undefined }): string {
  const [kind, id = ''] = key.split(':') as [string, string?];
  switch (kind) {
    case 'acct': return names.account(id) ?? 'Account';
    case 'cat': return id === 'uncategorized' ? 'No category' : names.category(id) ?? 'Category';
    case 'debt': return names.debt(id) ?? 'Debt';
    case 'inventory': return 'Stock to resell';
    case 'equity': return id === 'opening' ? 'Opening balances' : id === 'fx' ? 'Currency exchange' : id === 'corrections' ? 'Corrections' : 'Equity';
    default: return key;
  }
}
