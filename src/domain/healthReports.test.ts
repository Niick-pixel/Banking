import { describe, expect, it } from 'vitest';
import { dataHealth, possibleDuplicates, type HealthInput } from './health';
import { BUILTIN_REPORTS, DEFAULT_DASHBOARD, filterPredicate, filtersPredicate, moveCard, newSpec, OPS_FOR, FIELD_LABEL } from './savedReports';
import type { Entry, Labels } from './reportQuery';
import { TransactionSchema, AccountSchema, BudgetSchema, type Category, type Transaction } from './schemas';
import { PREF_DEFAULTS, resolvePref } from './prefs';
import { AREAS, AREA_BY_ID, NATURE_WEIGHT } from './spendAreas';
import { account, tx } from '../test/factories';

const cat = (id: string, name: string, group: Category['group'] = 'Living'): Category => ({ id, name, group, discretionary: false, sortOrder: 0, archived: false, createdAt: 0, updatedAt: 0 } as Category);

describe('possible duplicates', () => {
  const e = (date: string, description: string, extra: object = {}) => tx({ kind: 'expense', date, from: { accountId: 'chk' }, amount: 500_000, categoryId: 'food', description, ...extra });
  it('same account and amount within a day, with a similar description', () => {
    const a = e('2026-03-01', 'UBER *TRIP'), b = e('2026-03-02', 'Uber trip');
    expect(possibleDuplicates([a, b])).toEqual([[a, b]]);
    expect(possibleDuplicates([a, e('2026-03-01', '')])).toHaveLength(1); // an empty description could be anything
    expect(possibleDuplicates([a, e('2026-03-01', 'UBER *TRIP 2231')])).toHaveLength(1); // one contains the other
  });
  it('not when the days are apart, the shops differ, or it is a cuota', () => {
    const a = e('2026-03-01', 'UBER *TRIP');
    expect(possibleDuplicates([a, e('2026-03-03', 'UBER *TRIP')])).toEqual([]);
    expect(possibleDuplicates([a, e('2026-03-01', 'Walmart')])).toEqual([]);
    expect(possibleDuplicates([e('2026-03-01', 'Cuota', { installmentPlanId: 'p' }), e('2026-03-01', 'Cuota', { installmentPlanId: 'p' })])).toEqual([]);
    expect(possibleDuplicates([a, { ...e('2026-03-01', 'UBER *TRIP'), from: { accountId: 'visa' } } as Transaction])).toEqual([]);
  });
});

describe('data health', () => {
  const base: HealthInput = { accounts: [account('chk', 'checking', 1_000_000)], pots: [], categories: [cat('food', 'Food')], transactions: [], debts: [], snapshots: [], budgets: [], selfLoans: [] };
  it('clean data has nothing to say', () => {
    expect(dataHealth({ ...base, transactions: [tx({ kind: 'expense', date: '2026-03-01', from: { accountId: 'chk' }, amount: 100_000, categoryId: 'food' })] }, '2026-03-10')).toEqual([]);
  });
  it('a movement on a deleted account stops every other check', () => {
    const issues = dataHealth({ ...base, transactions: [tx({ kind: 'expense', date: '2026-03-01', from: { accountId: 'gone' }, amount: 100, categoryId: 'food', description: 'Lunch' })] }, '2026-03-10');
    expect(issues.map((i) => i.id)).toEqual(['orphans']);
    expect(issues[0]!.detail).toContain('2026-03-01 Lunch');
  });
  it('finds missing categories, negative balances, statement gaps and estimated dates — errors first', () => {
    const issues = dataHealth({
      ...base,
      transactions: [
        tx({ kind: 'expense', date: '2026-03-01', from: { accountId: 'chk' }, amount: 300_000, categoryId: 'deleted' }),
        { ...tx({ kind: 'expense', date: '2026-03-31', from: { accountId: 'chk' }, amount: 800_000, categoryId: 'food' }), dateEstimated: true },
        tx({ kind: 'transfer', date: '2026-03-02', from: { accountId: 'chk', potId: 'trip' }, to: { accountId: 'chk' }, amount: 50_000 }),
      ],
      pots: [{ id: 'trip', accountId: 'chk', name: 'Trip', owner: 'mine', purpose: '', archived: false, createdAt: 0, updatedAt: 0 }],
      snapshots: [{ id: 's', accountId: 'chk', date: '2026-03-05', balance: 600_000, source: 'statement', createdAt: 0, updatedAt: 0 }],
    }, '2026-04-10');
    const ids = issues.map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining(['uncategorized', 'pot-trip', 'neg-chk', 'stmt-chk', 'estimated']));
    expect(issues.find((i) => i.id === 'stmt-chk')!.title).toContain('differ by');
    const levels = issues.map((i) => ({ error: 0, warn: 1, info: 2 })[i.level]);
    expect(levels).toEqual([...levels].sort());
  });
});

describe('saved reports', () => {
  const labels = { category: (id: string) => (id === 'food' ? { name: 'Food', group: 'Living' } : undefined) } as unknown as Labels;
  const entry = (extra: Partial<Entry>): Entry => ({ txId: 't', date: '2026-03-01', month: '2026-03', kind: 'living', amount: 1_000_000, accountId: 'chk', description: 'Café Britt', place: 'cafe britt', tags: [], ...extra } as Entry);
  it('each filter as a test on a row', () => {
    expect(filterPredicate({ field: 'description', op: 'contains', value: 'cafe' }, labels)(entry({}))).toBe(true); // accents and case don't matter
    expect(filterPredicate({ field: 'description', op: 'is_not', value: 'café britt' }, labels)(entry({}))).toBe(false);
    expect(filterPredicate({ field: 'group', op: 'is', value: 'living' }, labels)(entry({ categoryId: 'food' }))).toBe(true);
    expect(filterPredicate({ field: 'category', op: 'is_not', value: 'food' }, labels)(entry({}))).toBe(true);
    expect(filterPredicate({ field: 'tag', op: 'is', value: 'trip' }, labels)(entry({ tags: ['trip'] }))).toBe(true);
    expect(filterPredicate({ field: 'account', op: 'is', value: 'visa' }, labels)(entry({}))).toBe(false);
  });
  it('amount filters are in colones and compare the size of the row', () => {
    const atLeast = filterPredicate({ field: 'amount', op: 'gte', value: '₡10,000' }, labels);
    expect(atLeast(entry({ amount: 1_000_000 }))).toBe(true);
    expect(atLeast(entry({ amount: -1_000_000 }))).toBe(true); // a refund of the same size
    expect(atLeast(entry({ amount: 999_999 }))).toBe(false);
    expect(filterPredicate({ field: 'amount', op: 'lte', value: '10000' }, labels)(entry({ amount: 1_000_001 }))).toBe(false);
  });
  it('blank filters are ignored; all others must match', () => {
    expect(filtersPredicate([{ field: 'description', op: 'contains', value: '  ' }], labels)).toBeUndefined();
    const p = filtersPredicate([{ field: 'description', op: 'contains', value: 'britt' }, { field: 'account', op: 'is', value: 'visa' }], labels)!;
    expect(p(entry({}))).toBe(false);
    expect(p(entry({ accountId: 'visa' }))).toBe(true);
  });
  it('built-ins have unique ids and the default dashboard only uses them', () => {
    const ids = BUILTIN_REPORTS.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => id.startsWith('b:'))).toBe(true);
    expect(DEFAULT_DASHBOARD.cards.every((c) => ids.includes(c.reportId))).toBe(true);
    expect(Object.keys(OPS_FOR).sort()).toEqual(Object.keys(FIELD_LABEL).sort());
    expect(newSpec('x')).toMatchObject({ id: 'x', filters: [], top: 8 });
  });
  it('moving a card keeps every card and stops at the ends', () => {
    const d = DEFAULT_DASHBOARD;
    const moved = moveCard(d, 0, 1);
    expect(moved.cards.map((c) => c.reportId).slice(0, 2)).toEqual([d.cards[1]!.reportId, d.cards[0]!.reportId]);
    expect([...moved.cards].map((c) => c.reportId).sort()).toEqual([...d.cards].map((c) => c.reportId).sort());
    expect(moveCard(d, 0, -1)).toBe(d);
    expect(moveCard(d, d.cards.length - 1, 1)).toBe(d);
    expect(d.cards[0]!.reportId).toBe('b:groups'); // the original isn't changed
  });
});

describe('schemas: what can never be saved', () => {
  const ok = { id: 't', date: '2026-03-01', currency: 'CRC', createdAt: 0, updatedAt: 0 };
  it('an expense needs exactly one of a category or splits that add up', () => {
    expect(TransactionSchema.safeParse({ ...ok, kind: 'expense', from: { accountId: 'a' }, amount: 100, categoryId: 'food' }).success).toBe(true);
    expect(TransactionSchema.safeParse({ ...ok, kind: 'expense', from: { accountId: 'a' }, amount: 100 }).success).toBe(false);
    expect(TransactionSchema.safeParse({ ...ok, kind: 'expense', from: { accountId: 'a' }, amount: 100, splits: [{ categoryId: 'x', amount: 60 }, { categoryId: 'y', amount: 30 }] }).success).toBe(false);
    expect(TransactionSchema.safeParse({ ...ok, kind: 'expense', from: { accountId: 'a' }, amount: 100, splits: [{ categoryId: 'x', amount: 60 }, { categoryId: 'y', amount: 40 }] }).success).toBe(true);
  });
  it('money is whole céntimos, positive except corrections', () => {
    expect(TransactionSchema.safeParse({ ...ok, kind: 'income', to: { accountId: 'a' }, amount: 10.5, categoryId: 'pay' }).success).toBe(false);
    expect(TransactionSchema.safeParse({ ...ok, kind: 'income', to: { accountId: 'a' }, amount: -10, categoryId: 'pay' }).success).toBe(false);
    expect(TransactionSchema.safeParse({ ...ok, kind: 'adjustment', side: { accountId: 'a' }, signedAmount: -10, reason: 'Bank fee' }).success).toBe(true);
    expect(TransactionSchema.safeParse({ ...ok, kind: 'adjustment', side: { accountId: 'a' }, signedAmount: 0, reason: 'x' }).success).toBe(false);
  });
  it('no transfer to the same place, no interest above the payment, real dates only', () => {
    expect(TransactionSchema.safeParse({ ...ok, kind: 'transfer', from: { accountId: 'a' }, to: { accountId: 'a' }, amount: 5 }).success).toBe(false);
    expect(TransactionSchema.safeParse({ ...ok, kind: 'transfer', from: { accountId: 'a' }, to: { accountId: 'a', potId: 'p' }, amount: 5 }).success).toBe(true);
    expect(TransactionSchema.safeParse({ ...ok, kind: 'debt_payment', from: { accountId: 'a' }, amount: 5, debtId: 'd', categoryId: 'c', interestPortion: 6 }).success).toBe(false);
    expect(TransactionSchema.safeParse({ ...ok, date: '2026-02-30', kind: 'income', to: { accountId: 'a' }, amount: 1, categoryId: 'pay' }).success).toBe(false);
  });
  it('fills defaults so older records still load', () => {
    const t = TransactionSchema.parse({ ...ok, kind: 'income', to: { accountId: 'a' }, amount: 1, categoryId: 'pay' });
    expect(t).toMatchObject({ description: '', notes: '', tags: [], dateEstimated: false });
    expect(AccountSchema.safeParse({ id: 'a', name: 'A', type: 'checking', currency: 'CRC', openingBalance: -5, openingDate: '2026-01-01', isLiquid: true, createdAt: 0, updatedAt: 0 }).success).toBe(true);
    expect(BudgetSchema.safeParse({ id: 'b', categoryId: 'c', month: '2026-13x', amount: 1, currency: 'CRC', createdAt: 0, updatedAt: 0 }).success).toBe(false);
  });
});

describe('preferences and spending areas', () => {
  it('a stored value that is not an object replaces the default; arrays are not merged', () => {
    expect(resolvePref('spendKeywords', [{ keyword: 'a', areaId: 'b' }])).toEqual([{ keyword: 'a', areaId: 'b' }]);
    expect(resolvePref('storeMargins', { min: 0.3 })).toEqual({ min: 0.3, max: PREF_DEFAULTS.storeMargins.max });
  });
  it('areas have unique ids, a known nature, and keywords already folded', () => {
    expect(AREA_BY_ID.size).toBe(AREAS.length);
    for (const a of AREAS) {
      expect(NATURE_WEIGHT[a.nature]).toBeGreaterThan(0);
      for (const k of a.keywords) expect(k).toBe(k.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim());
    }
  });
});
