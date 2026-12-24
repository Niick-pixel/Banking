import { describe, expect, it } from 'vitest';
import { monthlyFlows } from './ledger';
import { flowContextFor } from './rules';
import { entriesOf, monthsBetween, sumFlows } from './reportQuery';
import { budgetGrid } from './statements';
import type { Budget, Transaction } from './schemas';
import { aguinaldo, defaultReviewYear, longestUnderBudget, reviewYears, yearReview, yearWindow, type YearReviewInput } from './yearreview';
import { account, crc, debt, tx } from '../test/factories';

// A fictional household that starts tracking in March 2025.
const accounts = [
  account('chk', 'checking', crc(500_000), { openingDate: '2025-03-01' }),
  account('sav', 'goal_savings', 0, { openingDate: '2025-03-01' }),
  account('usd', 'checking', 0, { openingDate: '2025-03-01', currency: 'USD' }),
];
const debts = [
  debt('aunt', crc(300_000), { creditor: 'Aunt Rosa', startDate: '2025-03-01' }),
  debt('bank', crc(5_000_000), { creditor: 'Banco Ejemplo', kind: 'bank', startDate: '2025-03-01' }),
];
const C = { accountId: 'chk' };
const names: Record<string, string> = { salary: 'Salary', food: 'Groceries', rent: 'Rent', fun: 'Going out', car: 'Car', loan: 'Loans', sv: 'Savings' };
const spend = (date: string, amount: number, categoryId: string, description: string) => tx({ kind: 'expense', date, from: C, amount: crc(amount), categoryId, description });

function build(): Transaction[] {
  const out: Transaction[] = [];
  for (const mk of monthsBetween('2025-03', '2026-12')) {
    const y = mk.slice(0, 4);
    out.push(tx({ kind: 'income', date: `${mk}-15`, to: C, amount: crc(1_000_000), categoryId: 'salary', description: 'Salary' }));
    out.push(spend(`${mk}-01`, 300_000, 'rent', 'Rent'));
    // Groceries: twice a month at the same shop; less in 2026.
    out.push(spend(`${mk}-05`, y === '2025' ? 100_000 : 80_000, 'food', 'Super Ejemplo'));
    out.push(spend(`${mk}-20`, y === '2025' ? 100_000 : 80_000, 'food', 'SUPER EJEMPLO centro'));
    // Going out grows in 2026.
    out.push(spend(`${mk}-12`, y === '2025' ? 50_000 : 120_000, 'fun', 'Soda La Esquina'));
    out.push(tx({ kind: 'debt_payment', date: `${mk}-10`, from: C, amount: crc(110_000), debtId: 'bank', categoryId: 'loan', interestPortion: crc(10_000) }));
  }
  // A big one-off in 2026, and the aguinaldo in December 2026 (where it went: savings, the aunt, a bit more spending).
  out.push(spend('2026-06-18', 900_000, 'car', 'New tyres'));
  out.push(tx({ kind: 'income', date: '2026-12-18', to: C, amount: crc(1_000_000), categoryId: 'salary', description: 'Aguinaldo' }));
  out.push(tx({ kind: 'savings', direction: 'deposit', date: '2026-12-19', from: C, to: { accountId: 'sav' }, amount: crc(400_000), categoryId: 'sv' }));
  out.push(tx({ kind: 'debt_payment', date: '2026-12-20', from: C, amount: crc(300_000), debtId: 'aunt', categoryId: 'loan', interestPortion: 0 }));
  out.push(spend('2026-12-22', 100_000, 'fun', 'Posada'));
  // A dollar purchase: counted in colones at the day's rate.
  out.push(tx({ kind: 'expense', date: '2026-04-10', from: { accountId: 'usd' }, amount: 10_000, currency: 'USD', categoryId: 'fun', description: 'Concert tickets' } as never));
  return out;
}

const txs = build();
const rates = [{ date: '2025-01-01', sell: 50_000 }]; // ₡500 a dollar, in céntimos
const ctx = flowContextFor({ accounts, debts, transactions: txs, rates });
const flows = monthlyFlows(txs, ctx);
const entries = entriesOf(txs, ctx);
const toCRC = (a: number, c: string) => (c === 'USD' ? a * 500 : a);
const input = (year: number, extra: Partial<YearReviewInput> = {}): YearReviewInput => ({
  year, today: '2026-12-24', flows, entries, transactions: txs, categoryName: (id) => names[id],
  netWorth: { accounts, snapshots: [], transactions: txs, debts, installments: [], toCRC }, ...extra,
});

describe('which year and which months', () => {
  it('opens on this year, or last year in January', () => {
    expect(defaultReviewYear('2026-12-24')).toBe(2026);
    expect(defaultReviewYear('2027-01-10')).toBe(2026);
    expect(defaultReviewYear('2027-02-01')).toBe(2027);
  });
  it('lists the years with data up to now', () => {
    expect(reviewYears(flows, '2026-12-24')).toEqual([2025, 2026]);
    expect(reviewYears(new Map(), '2026-12-24')).toEqual([2026]);
  });
  it('cuts the year to the first data month and to today', () => {
    expect(yearWindow(2025, '2026-12-24', '2025-03')).toEqual({ from: '2025-03', to: '2025-12' });
    expect(yearWindow(2026, '2026-08-02', '2025-03')).toEqual({ from: '2026-01', to: '2026-08' });
    expect(yearWindow(2024, '2026-08-02', '2025-03')).toBeUndefined();
    expect(yearWindow(2026, '2026-08-02', undefined)).toBeUndefined();
  });
});

describe('year in review', () => {
  const r = yearReview(input(2026));

  it('uses the same month flows as Home and Reports', () => {
    const f = sumFlows(flows, { from: '2026-01', to: '2026-12' });
    expect(r.empty).toBe(false);
    expect(r.partial).toBe(false);
    expect(r.income).toBe(f.income);
    expect(r.living).toBe(f.expenses);
    expect(r.saved).toBe(f.income - f.expenses);
    expect(r.savingsRate).toBeCloseTo(r.saved / r.income);
    expect(r.income).toBe(crc(13_000_000));
  });

  it('converts dollars into the living costs', () => {
    const fun = r.categories.find((c) => c.id === 'fun')!;
    expect(fun.total).toBe(crc(12 * 120_000 + 100_000) + 10_000 * 500);
  });

  it('ranks categories with their share and the change vs the year before', () => {
    expect(r.categories[0]!.id).toBe('rent');
    expect(r.categories.reduce((s, c) => s + c.share, 0)).toBeCloseTo(1);
    expect(r.prev).toBeUndefined(); // 2025 only has March to December: no fair comparison with all of 2026
    expect(r.categories[0]!.change).toBeUndefined();
    expect(r.months).toBe(12);
  });

  it('compares with the same months of the year before when they all have data', () => {
    const partial = yearReview(input(2026, { today: '2026-08-31' }));
    expect(partial.window).toEqual({ from: '2026-01', to: '2026-08' });
    expect(partial.prev).toBeUndefined(); // Jan–Feb 2025 have no data
    // A flows map where 2025 starts in January:
    const early = [tx({ kind: 'income', date: '2025-01-15', to: C, amount: crc(1), categoryId: 'salary' }), ...txs];
    const f2 = monthlyFlows(early, ctx);
    const q = yearReview(input(2026, { flows: f2, entries: entriesOf(early, ctx), transactions: early }));
    expect(q.prev).toBeDefined();
    const food = q.categories.find((c) => c.id === 'food')!;
    expect(food.change).toBe(crc(12 * 160_000) - crc(10 * 200_000));
    expect(q.highlights.find((h) => h.key === 'grew')!.text).toContain('Going out grew the most');
    expect(q.highlights.find((h) => h.key === 'shrank')!.text).toContain('Groceries shrank the most');
  });

  it('has 12 month bars, a best and a hardest month', () => {
    expect(r.bars).toHaveLength(12);
    expect(r.bars.every((b) => b.inWindow)).toBe(true);
    expect(r.best!.month).toBe('2026-12');
    expect(r.worst!.month).toBe('2026-06');
  });

  it('net worth from the start of the year to today, and the debts', () => {
    expect(r.netWorth!.startLabel).toBe('the start of 2026');
    expect(r.netWorth!.endLabel).toBe('today');
    expect(r.netWorth!.change).toBe(r.netWorth!.end - r.netWorth!.start);
    const d = r.debts!;
    expect(d.paidOff).toEqual(['Aunt Rosa']);
    expect(d.loanInterest).toBe(crc(12 * 10_000));
    expect(d.interestAndFees).toBe(crc(12 * 10_000));
    const bank = d.lines.find((x) => x.key === 'bank')!;
    expect(bank.start - bank.end).toBe(crc(12 * 100_000));
    expect(d.start - d.end).toBe(crc(12 * 100_000 + 300_000));
  });

  it('writes plain highlights', () => {
    const t = Object.fromEntries(r.highlights.map((h) => [h.key, h.text]));
    expect(r.highlights.length).toBeGreaterThanOrEqual(4);
    expect(t.biggest).toBe('Your biggest single purchase was ₡900,000 for New tyres (Car), on 18 June.');
    expect(t.shop).toMatch(/^You went to SUPER EJEMPLO centro most often: 24 times/);
    expect(t.aguinaldo).toContain('December brought ₡1,000,000 more than a usual month');
    expect(t.aguinaldo).toContain('₡400,000 into savings');
    expect(t.aguinaldo).toContain('₡400,000 to debts'); // the aunt (300k) and the bank's principal (100k)
    // Bills aren't shopping: leave rent and the car out and the biggest purchase is something else.
    const shops = yearReview(input(2026, { isPurchase: (id) => id !== 'rent' && id !== 'car' }));
    expect(shops.highlights.find((h) => h.key === 'biggest')!.text).toContain('₡120,000 for Soda La Esquina');
    expect(t.logged).toMatch(/^You logged \d+ movements in 2026, about \d+ a week\.$/);
  });

  it('works for the first, partial year', () => {
    const p = yearReview(input(2025));
    expect(p.window).toEqual({ from: '2025-03', to: '2025-12' });
    expect(p.partial).toBe(true);
    expect(p.months).toBe(10);
    expect(p.bars.filter((b) => b.inWindow)).toHaveLength(10);
    expect(p.netWorth!.startLabel).toBe('the end of March 2025');
    // Accounts added after the first movements: net worth starts at the first month-end with an account.
    const late = accounts.map((a) => ({ ...a, openingDate: '2025-05-01' }));
    const q = yearReview(input(2025, { netWorth: { accounts: late, snapshots: [], transactions: txs, debts, installments: [], toCRC } }));
    expect(q.netWorth!.startLabel).toBe('the end of May 2025');
    expect(p.highlights.find((h) => h.key === 'aguinaldo')).toBeUndefined(); // December 2025 was a usual month
    expect(p.highlights.find((h) => h.key === 'logged')!.text).toContain('from March to December');
  });

  it('is empty, kindly, with no data', () => {
    const e = yearReview({ year: 2026, today: '2026-12-24', flows: new Map(), entries: [], transactions: [], categoryName: () => undefined });
    expect(e.empty).toBe(true);
    expect(e.highlights).toEqual([]);
    expect(yearReview(input(2024)).empty).toBe(true);
  });
});

describe('budget streaks', () => {
  const budgets: Budget[] = [{ id: 'b', categoryId: 'food', month: '*', amount: crc(170_000), currency: 'CRC', rollover: false, createdAt: 0, updatedAt: 0 }];
  const labels = { category: (id: string) => ({ name: names[id] ?? id, group: 'Living' }), account: (id: string) => ({ name: id }) };
  it('counts the longest run with every budget held', () => {
    const range = { from: '2025-03', to: '2026-12' };
    const grid = budgetGrid(entries, budgets, range, labels, () => true);
    // 2025: 200k a month (over); 2026: 160k (under) → 12 in a row.
    const s = longestUnderBudget(grid, monthsBetween(range.from, range.to));
    expect(s).toEqual({ length: 12, from: '2026-01', to: '2026-12' });
    const r = yearReview(input(2026, { grid: budgetGrid(entries, budgets, { from: '2026-01', to: '2026-12' }, labels, () => true) }));
    expect(r.highlights.find((h) => h.key === 'streak')!.text).toContain('12 months in a row (January to December)');
    const r25 = yearReview(input(2025, { grid: budgetGrid(entries, budgets, { from: '2025-03', to: '2025-12' }, labels, () => true) }));
    expect(r25.highlights.find((h) => h.key === 'streak')!.text).toContain('No month kept every budget');
  });
});

describe('aguinaldo', () => {
  const f = (income: number, extra: object = {}) => ({ ...monthlyFlows([], ctx).get('x'), month: 'm', income, expenses: 500, saved: 0, loanPaid: 0, cardPaidOld: 0, ...extra }) as never;
  it('needs a December well above a usual month', () => {
    const months = ['2026-09', '2026-10', '2026-11', '2026-12'];
    expect(aguinaldo(months, [f(1000), f(1000), f(1000), f(1200)])).toBeUndefined();
    expect(aguinaldo(months.slice(1), [f(1000), f(1000), f(3000)])).toBeUndefined(); // too few months to know "usual"
    expect(aguinaldo(months, [f(1000), f(1000), f(1000), f(2000, { saved: 300, expenses: 900 })])).toEqual({ extra: 1000, saved: 300, debt: 0, spent: 400, left: 300 });
  });
});
