import { describe, expect, it } from 'vitest';
import { monthlyFlows } from './ledger';
import { flowContextFor } from './rules';
import { entriesOf, sumFlows, type Labels } from './reportQuery';
import { balanceSheet } from './networth';
import { balanceSheetStatement, bookLabel, budgetGrid, cashFlowStatement, incomeStatement, trialBalanceStatement } from './statements';
import { filtersPredicate, moveCard, runSpec, BUILTIN_REPORTS, DEFAULT_DASHBOARD, newSpec } from './savedReports';
import type { Budget, Transaction } from './schemas';
import { account, crc, debt, tx } from '../test/factories';

const accounts = [
  account('chk', 'checking', crc(1_000_000)),
  account('sav', 'goal_savings', crc(200_000)),
  account('card', 'credit_card', -crc(50_000)),
  account('rec', 'receivable'),
  account('usd', 'savings', 100_000, { currency: 'USD' }),
];
const debts = [debt('gf', crc(300_000)), debt('bank', crc(1_000_000), { kind: 'bank' })];
const C = { accountId: 'chk' };
const cats: Record<string, { name: string; group: string }> = {
  salary: { name: 'Salary', group: 'Income' }, groc: { name: 'Groceries', group: 'Living' }, rent: { name: 'Rent', group: 'Fixed' },
  fun: { name: 'Fun', group: 'Discretionary' }, loan: { name: 'Loans', group: 'Debt Service' }, sv: { name: 'Savings', group: 'Savings' },
};
const labels: Labels = { category: (id) => cats[id], account: (id) => ({ name: id }) };
const spend = (date: string, amount: number, categoryId: string, description = '', from = C) => tx({ kind: 'expense', date, from, amount: crc(amount), categoryId, description });
const txs: Transaction[] = [
  tx({ kind: 'income', date: '2026-10-15', to: C, amount: crc(900_000), categoryId: 'salary' }),
  tx({ kind: 'income', date: '2026-11-15', to: C, amount: crc(900_000), categoryId: 'salary' }),
  spend('2026-10-01', 200_000, 'rent', 'Rent'), spend('2026-11-01', 200_000, 'rent', 'Rent'),
  spend('2026-10-05', 120_000, 'groc', 'Walmart'), spend('2026-11-07', 80_000, 'groc', 'Walmart Escazu'),
  spend('2026-11-08', 40_000, 'fun', 'Cinema', { accountId: 'card' }),
  tx({ kind: 'transfer', date: '2026-11-21', from: C, to: { accountId: 'card' }, amount: crc(60_000) }),
  tx({ kind: 'debt_payment', date: '2026-11-25', from: C, amount: crc(100_000), debtId: 'bank', categoryId: 'loan', interestPortion: crc(15_000) }),
  tx({ kind: 'debt_payment', date: '2026-11-26', from: C, amount: crc(50_000), debtId: 'gf', categoryId: 'loan', interestPortion: 0 }),
  tx({ kind: 'savings', direction: 'deposit', date: '2026-11-16', from: C, to: { accountId: 'sav' }, amount: crc(150_000), categoryId: 'sv' }),
  spend('2026-11-28', 25_000, 'fun', 'Concert', { accountId: 'sav' }),
  { ...tx({ kind: 'transfer', date: '2026-11-12', from: C, to: { accountId: 'rec' }, amount: crc(20_000) }), lendingId: 'l1' } as Transaction,
  tx({ kind: 'debt_draw', date: '2026-11-13', to: C, amount: crc(40_000), debtId: 'gf' }),
  tx({ kind: 'transfer', date: '2026-11-14', from: C, to: { accountId: 'usd' }, amount: crc(52_000), toAmount: 10_000 }),
];
const ctx = flowContextFor({ accounts, debts, transactions: txs });
const flows = monthlyFlows(txs, ctx);
const entries = entriesOf(txs, ctx);
const nov = { from: '2026-11', to: '2026-11' };
const jctx = { accountType: (id: string) => accounts.find((a) => a.id === id)?.type, accountCurrency: (id: string) => accounts.find((a) => a.id === id)?.currency };

describe('cash-flow statement', () => {
  it('adds up to free cash, month by month and over a range', () => {
    for (const r of [nov, { from: '2026-10', to: '2026-10' }, { from: '2026-10', to: '2026-11' }]) {
      const f = sumFlows(flows, r);
      expect(cashFlowStatement(f).leftOver).toBe(f.freeCash);
    }
  });
  it('shows people and loans apart, and money that came in from people as positive', () => {
    const s = cashFlowStatement(flows.get('2026-11')!);
    const debt = s.sections.find((x) => x.key === 'debt')!;
    expect(debt.lines.find((l) => l.key === 'peoplePaid')!.amount).toBe(-crc(50_000));
    expect(debt.lines.find((l) => l.key === 'loanPaid')!.amount).toBe(-crc(85_000));
    expect(debt.lines.find((l) => l.key === 'peopleIn')!.amount).toBe(crc(40_000));
  });
});

describe('income statement', () => {
  it('income minus living costs equals the month net; groups hold their categories', () => {
    const s = incomeStatement(entries, nov, labels);
    expect(s.net).toBe(flows.get('2026-11')!.net);
    expect(s.totalLiving).toBe(flows.get('2026-11')!.expenses);
    const disc = s.living.find((g) => g.key === 'Discretionary')!;
    expect(disc.children!.map((c) => c.key)).toEqual(['fun']);
    expect(s.interest).toBe(crc(15_000));
  });
});

describe('trial balance', () => {
  it('debits equal credits in every currency', () => {
    const tb = trialBalanceStatement(accounts, txs, debts, jctx, '2026-11-30');
    expect(tb.balanced).toBe(true);
    expect(Object.keys(tb.totals).sort()).toEqual(['CRC', 'USD']);
    const chk = tb.rows.find((r) => r.key === 'acct:chk')!;
    expect(chk.debit).toBeGreaterThan(0);
    expect(tb.rows.find((r) => r.key === 'debt:gf')!.credit).toBe(crc(300_000 - 50_000 + 40_000));
  });
  it('stops at the date given', () => {
    const tb = trialBalanceStatement(accounts, txs, debts, jctx, '2026-10-31');
    expect(tb.balanced).toBe(true);
    expect(tb.rows.some((r) => r.key === 'cat:fun')).toBe(false);
  });
  it('names books plainly', () => {
    const n = { account: (id: string) => (id === 'chk' ? 'Checking' : undefined), category: () => 'Fun', debt: () => 'Bank' };
    expect(bookLabel('acct:chk', n)).toBe('Checking');
    expect(bookLabel('equity:opening', n)).toBe('Opening balances');
    expect(bookLabel('cat:uncategorized', n)).toBe('No category');
  });
});

describe('balance sheet', () => {
  it('groups accounts into classes and debts into loans and people; equity = own − owe', () => {
    const b = balanceSheet({ accounts, snapshots: [], transactions: txs, debts, installments: [] }, 2026, 11, '2026-12-19')!;
    const s = balanceSheetStatement(b, accounts, debts, (a, c) => (c === 'USD' ? a * 520 : a));
    expect(s.assets.map((a) => a.label)).toEqual(['Cash & bank', 'Savings', 'Money I lent']);
    expect(s.assets.find((a) => a.label === 'Savings')!.children!.find((c) => c.key === 'usd')!.amount).toBe(110_000 * 520);
    expect(s.liabilities.map((x) => x.key)).toEqual(['cards', 'loans', 'people']);
    expect(s.liabilities.find((x) => x.key === 'cards')!.amount).toBe(crc(30_000)); // 50k + 40k − 60k paid
    expect(s.equity).toBe(s.totalAssets - s.totalLiabilities);
  });
});

describe('budget vs actual grid', () => {
  const B = (categoryId: string, month: string, amount: number): Budget => ({ id: `${categoryId}${month}`, categoryId, month, amount: crc(amount), currency: 'CRC', rollover: false, createdAt: 0, updatedAt: 0 } as Budget);
  it('hit rate and average overrun per category', () => {
    const rows = budgetGrid(entries, [B('groc', '*', 100_000), B('rent', '*', 200_000), B('groc', '2026-11', 120_000)], { from: '2026-10', to: '2026-11' }, labels, (id) => id !== 'sv');
    const groc = rows.find((r) => r.categoryId === 'groc')!;
    expect(groc.cells.map((c) => c.budget)).toEqual([crc(100_000), crc(120_000)]);
    expect(groc.hit).toBe(1); // Oct over (120k vs 100k), Nov under (80k vs 120k)
    expect(groc.avgOver).toBe(crc(20_000));
    expect(rows[0]!.categoryId).toBe('groc'); // worst hit rate first
    expect(rows.find((r) => r.categoryId === 'rent')!.hit).toBe(2);
  });
});

describe('saved reports', () => {
  it('filters: all must match; amounts are in colones', () => {
    const p = filtersPredicate([{ field: 'group', op: 'is', value: 'living' }, { field: 'amount', op: 'gte', value: '100000' }], labels)!;
    expect(entries.filter(p).map((e) => e.description)).toEqual(['Walmart']);
    expect(filtersPredicate([{ field: 'place', op: 'contains', value: '' }], labels)).toBeUndefined();
    const q = filtersPredicate([{ field: 'description', op: 'contains', value: 'walmart' }, { field: 'account', op: 'is_not', value: 'card' }], labels)!;
    expect(entries.filter(q)).toHaveLength(2);
  });
  it('runs a spec against a live range and folds the tail', () => {
    const r = runSpec(entries, { ...newSpec('x'), split: 'category', range: { preset: 'last-month' }, top: 1 }, labels, '2026-12-19');
    expect(r.range).toEqual(nov);
    expect(r.rows).toHaveLength(2);
    expect(r.total).toBe(flows.get('2026-11')!.expenses);
  });
  it('built-ins all run; the default dashboard only points at built-ins', () => {
    for (const s of BUILTIN_REPORTS) expect(() => runSpec(entries, s, labels, '2026-12-19')).not.toThrow();
    expect(DEFAULT_DASHBOARD.cards.every((c) => BUILTIN_REPORTS.some((b) => b.id === c.reportId))).toBe(true);
  });
  it('moves cards within bounds', () => {
    const d = moveCard(DEFAULT_DASHBOARD, 0, 1);
    expect(d.cards[1]!.reportId).toBe('b:groups');
    expect(moveCard(DEFAULT_DASHBOARD, 0, -1)).toBe(DEFAULT_DASHBOARD);
  });
});
