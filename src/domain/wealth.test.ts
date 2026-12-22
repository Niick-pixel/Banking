import { describe, expect, it } from 'vitest';
import { cardStack, SMALL, BIG } from './cardstack';
import { balanceSheet, emergencyFund, netWorthSeries, type BalanceSheet } from './networth';
import { peopleSummary, personName } from './people';
import { monthSummary } from './insights';
import { balancesNow, emptyFlow } from './ledger';
import type { Budget, Category, Pot } from './schemas';
import { account, debt, tx } from '../test/factories';

const cat = (id: string, name: string, group: Category['group'], discretionary = false): Category => ({ id, name, group, discretionary, sortOrder: 0, archived: false, createdAt: 0, updatedAt: 0 } as Category);

describe('card stacking', () => {
  const accounts = [account('chk', 'checking', 10_000_000), account('visa', 'credit_card', 0, { isLiquid: false })];
  const txs = [
    tx({ kind: 'expense', date: '2026-05-02', from: { accountId: 'visa' }, amount: 300_000, categoryId: 'food' }), // small
    tx({ kind: 'expense', date: '2026-05-03', from: { accountId: 'visa' }, amount: 1_000_000, categoryId: 'food' }), // medium
    tx({ kind: 'expense', date: '2026-05-04', from: { accountId: 'visa' }, amount: 3_000_000, categoryId: 'food' }), // big
    tx({ kind: 'expense', date: '2026-05-05', from: { accountId: 'visa' }, amount: 200_000, categoryId: 'food', installmentPlanId: 'plan' }), // a cuota
    tx({ kind: 'expense', date: '2026-05-06', from: { accountId: 'chk' }, amount: 1_500_000, categoryId: 'food' }), // debit
    tx({ kind: 'expense', date: '2026-06-02', from: { accountId: 'visa' }, amount: 100_000, categoryId: 'food' }),
    tx({ kind: 'transfer', date: '2026-06-20', from: { accountId: 'chk' }, to: { accountId: 'visa' }, amount: 2_000_000 }),
    tx({ kind: 'expense', date: '2026-07-05', from: { accountId: 'visa' }, amount: 50_000, categoryId: 'food' }),
    tx({ kind: 'expense', date: '2026-07-20', from: { accountId: 'visa' }, amount: 9_999_999, categoryId: 'food' }), // after today
  ];
  const s = cardStack({ transactions: txs, accounts, today: '2026-07-10', months: 2, flows: new Map([['2026-05', { income: 5_000_000, expenses: 6_000_000, saved: 500_000 }]]) });

  it('sorts card purchases into small, medium, big and cuotas', () => {
    expect(SMALL).toBe(500_000); expect(BIG).toBe(2_500_000);
    expect(s.months[0]).toMatchObject({ month: '2026-05', small: 300_000, medium: 1_000_000, big: 3_000_000, cuotas: 200_000, spent: 4_500_000, count: 4, smallCount: 1, paid: 0, stacked: 4_500_000 });
    expect(s.months[1]).toMatchObject({ month: '2026-06', spent: 100_000, paid: 2_000_000, stacked: -1_900_000 });
  });
  it('adds this month as a projection, ignoring future-dated movements', () => {
    expect(s.months).toHaveLength(3);
    expect(s.months[2]).toMatchObject({ month: '2026-07', spent: 50_000, projected: true });
  });
  it('averages complete months only', () => {
    expect(s.avgSpent).toBe(2_300_000);
    expect(s.avgPaid).toBe(1_000_000);
    expect(s.avgStacked).toBe(1_300_000);
    expect(s.smallPerMonth).toBe(1); // May's ₡3,000 and June's ₡1,000
    expect(s.smallSumPerMonth).toBe(200_000);
    expect(s.cardShare).toBeCloseTo(4_600_000 / 6_100_000, 10);
  });
  it('real limit = income − spending not on cards − savings, over months with income', () => {
    expect(s.realLimit).toBe(3_000_000);
  });
  it('no projection in the first two days of a month', () => {
    expect(cardStack({ transactions: txs, accounts, today: '2026-07-02', months: 2 }).months).toHaveLength(2);
  });
});

describe('net worth', () => {
  const accounts = [account('chk', 'checking', 100_000_000), account('visa', 'credit_card', 0, { isLiquid: false })];
  const ana = debt('ana', 50_000_000);
  const transactions = [
    tx({ kind: 'expense', date: '2026-01-10', from: { accountId: 'visa' }, amount: 3_000_000, categoryId: 'food' }),
    tx({ kind: 'expense', date: '2026-02-05', from: { accountId: 'chk' }, amount: 2_000_000, categoryId: 'food' }),
    tx({ kind: 'debt_payment', date: '2026-02-06', from: { accountId: 'chk' }, amount: 10_000_000, debtId: 'ana', categoryId: 'debt', interestPortion: 0 }),
  ];
  const snapshots = [{ id: 's', accountId: 'chk', date: '2026-01-31', balance: 95_000_000, source: 'statement' as const, createdAt: 0, updatedAt: 0 }];
  const inp = { accounts, snapshots, transactions, debts: [ana], installments: [] };

  it('a past month uses its statement; card balances and debts are liabilities', () => {
    const jan = balanceSheet(inp, 2026, 1, '2026-02-15')!;
    expect(jan.accounts.find((a) => a.accountId === 'chk')).toEqual({ accountId: 'chk', balance: 95_000_000, source: 'statement' });
    expect(jan).toMatchObject({ assets: 95_000_000, creditCards: 3_000_000, liabilities: 53_000_000, netWorth: 42_000_000 });
  });
  it('this month always uses the live balance, and debts as of today', () => {
    const feb = balanceSheet(inp, 2026, 2, '2026-02-15')!;
    expect(feb.accounts.every((a) => a.source === 'ledger')).toBe(true);
    expect(feb).toMatchObject({ assets: 88_000_000, liabilities: 43_000_000, netWorth: 45_000_000 });
    expect(feb.debts).toEqual([{ debtId: 'ana', balance: 40_000_000 }]);
  });
  it('the series starts at the first month with data and shows the change', () => {
    const series = netWorthSeries(inp, 2026, '2026-02-15');
    expect(series.map((b) => b.month)).toEqual(['2026-01', '2026-02']);
    expect(series[1]!.change).toBe(3_000_000);
    expect(netWorthSeries(inp, 2025, '2026-02-15')).toEqual([]);
  });
  it('no sheet before the first account opened', () => {
    expect(balanceSheet(inp, 2025, 6, '2026-02-15')).toBeNull();
  });
  it('emergency fund leaves out money set aside for someone else and counts cesantía apart', () => {
    const accs = [account('chk', 'checking'), account('ces', 'association_cesantia', 0, { isLiquid: false }), account('car', 'investment', 0, { isLiquid: false })];
    const sheet = { accounts: [{ accountId: 'chk', balance: 1_000_000 }, { accountId: 'ces', balance: 400_000 }, { accountId: 'car', balance: 9_000_000 }] } as BalanceSheet;
    const pots: Pot[] = [{ id: 'her', accountId: 'chk', name: 'Hers', owner: 'hers', purpose: '', archived: false, createdAt: 0, updatedAt: 0 }];
    const ef = emergencyFund(sheet, accs, pots, new Map([['her', 200_000]]), 200_000);
    expect(ef).toEqual({ liquid: 800_000, cesantia: 400_000, monthlyEssentials: 200_000, liquidMonths: 4, totalMonths: 6, earmarkedExcluded: 200_000 });
    expect(emergencyFund(sheet, accs, pots, new Map(), 0).liquidMonths).toBe(0);
  });
});

describe('people you owe', () => {
  const accounts = [account('chk', 'checking', 100_000_000)];
  const d = debt('gf', 50_000_000, { creditor: 'Ana - phone payoff', fundPotId: 'fund' });
  const pots: Pot[] = [{ id: 'fund', accountId: 'chk', name: 'For Ana', owner: 'hers', purpose: '', archived: false, createdAt: 0, updatedAt: 0 }];
  const txs = [
    { ...tx({ kind: 'debt_payment', date: '2026-02-01', from: { accountId: 'chk' }, amount: 10_000_000, debtId: 'gf', categoryId: 'debt', interestPortion: 0 }), tags: ['split'] },
    tx({ kind: 'debt_payment', date: '2026-02-02', from: { accountId: 'chk' }, amount: 5_000_000, debtId: 'gf', categoryId: 'debt', interestPortion: 0 }),
    tx({ kind: 'debt_draw', date: '2026-02-03', to: { accountId: 'chk' }, amount: 2_000_000, debtId: 'gf' }),
    tx({ kind: 'transfer', date: '2026-02-04', from: { accountId: 'chk' }, to: { accountId: 'chk', potId: 'fund' }, amount: 40_000_000 }),
  ];
  it('names the person from the creditor', () => {
    expect(personName({ creditor: 'Ana - phone payoff' })).toBe('Ana');
    expect(personName({ creditor: 'Ana – laptop' })).toBe('Ana');
    expect(personName({ creditor: 'Mom' })).toBe('Mom');
  });
  it('owed = start + received − paid; set aside never counts for more than owed', () => {
    const [p] = peopleSummary([d], txs, pots, balancesNow(accounts, txs, '2026-02-10'));
    expect(p).toMatchObject({ name: 'Ana', owed: 37_000_000, paid: 15_000_000, shares: 10_000_000, received: 2_000_000, setAside: 37_000_000, stillToPay: 0 });
  });
  it('leaves out banks and paid-off debts', () => {
    expect(peopleSummary([{ ...d, kind: 'bank' }, { ...d, id: 'x', status: 'paid' }], txs, pots, new Map())).toEqual([]);
  });
});

describe('monthly summary', () => {
  const cats = [cat('rent', 'Rent', 'Fixed'), cat('food', 'Food', 'Living'), cat('fun', 'Fun', 'Discretionary'), cat('loan', 'Loan', 'Debt Service' as Category['group'])];
  const month = { ...emptyFlow('2026-03'), income: 1_000_000, saved: 200_000, expenses: 600_000, byCategory: new Map([['rent', 300_000], ['food', 200_000], ['fun', 100_000], ['loan', 50_000]]) };
  const prev = { ...emptyFlow('2026-02'), income: 1_000_000, saved: 300_000, expenses: 400_000, byCategory: new Map([['rent', 300_000], ['food', 100_000]]) };
  const budgets: Budget[] = [{ id: 'b', categoryId: 'food', month: '*', amount: 150_000, currency: 'CRC', rollover: false, createdAt: 0, updatedAt: 0 }];
  const s = monthSummary(month, prev, cats, budgets, 0.2);

  it('works out the rates and the biggest spending, leaving debt payments out', () => {
    expect(s.savingsRate).toBe(0.2);
    expect(s.prevSavingsRate).toBe(0.3);
    expect(s.top.map((t) => t.category.id)).toEqual(['rent', 'food', 'fun']);
    expect(s.top[0]!.share).toBe(0.5);
    expect(s.avoidable).toBe(100_000);
    expect(s.expenseChange).toBe(0.5);
    expect(s.overBudget.map((o) => [o.category.id, o.budget])).toEqual([['food', 150_000]]);
  });
  it('says it in plain sentences', () => {
    const text = s.insights.map((i) => i.text);
    expect(text[0]).toBe('Saved 20% of income (target 20%), down from 30% last month.');
    expect(s.insights[0]!.tone).toBe('good');
    expect(text.some((t) => t.startsWith('Spending rose 50% vs last month, mostly Food'))).toBe(true);
    expect(text.some((t) => t.startsWith('Over budget: Food by'))).toBe(true);
  });
  it('an empty month gives no insights and no division by zero', () => {
    const e = monthSummary(undefined, undefined, cats, [], 0.2);
    expect(e).toMatchObject({ savingsRate: 0, avoidableShare: 0, insights: [], top: [] });
  });
});
