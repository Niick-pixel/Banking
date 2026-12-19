import { describe, expect, it } from 'vitest';
import { ageOfMoney, cardMinimum, costToBeMe, crossover, debtPlan, envelope, hampel, median, monthlyEquivalent, planMonth, runwayDays, targetNeed, type PlanDebt } from './planning';
import { payoffStrategy } from './debts';
import type { Transaction } from './schemas';

describe('targets', () => {
  it('normalises set-aside targets to a month', () => {
    expect(monthlyEquivalent({ categoryId: 'a', kind: 'set_aside', amount: 1200, every: 'year' })).toBe(100);
    expect(monthlyEquivalent({ categoryId: 'a', kind: 'set_aside', amount: 1200, every: 'week' })).toBe(5200);
    expect(monthlyEquivalent({ categoryId: 'a', kind: 'set_aside', amount: 300, every: 'month' })).toBe(300);
  });
  it('refill asks for the gap, by-date spreads what is left over the months to go', () => {
    expect(targetNeed({ categoryId: 'a', kind: 'refill', amount: 1000 }, '2026-05', 400)).toBe(600);
    expect(targetNeed({ categoryId: 'a', kind: 'refill', amount: 1000 }, '2026-05', 1400)).toBe(0);
    expect(targetNeed({ categoryId: 'a', kind: 'by_date', amount: 1200, by: '2026-08' }, '2026-05', 0)).toBe(300);
    expect(targetNeed({ categoryId: 'a', kind: 'by_date', amount: 1200, by: '2026-01' }, '2026-05', 200)).toBe(1000); // overdue → all now
  });
});

describe('rollover envelopes', () => {
  const spent = new Map([['2026-01', 80], ['2026-02', 150], ['2026-03', 50]]);
  it('carries leftovers and overspending forward', () => {
    const e = envelope(spent, () => 100, true, '2026-01', '2026-03');
    expect(e.map((x) => x.available)).toEqual([20, -30, 20]);
    expect(e[2]!.carried).toBe(-30);
  });
  it('starts every month fresh without rollover', () => {
    expect(envelope(spent, () => 100, false, '2026-01', '2026-03').map((x) => x.available)).toEqual([20, -50, 50]);
  });
  it('plans a month: refill target uses the carried balance; cost to be me adds needs', () => {
    const rows = planMonth({ month: '2026-03', first: '2026-01', categoryIds: ['a', 'b'], targets: { a: { categoryId: 'a', kind: 'refill', amount: 500 } },
      spent: new Map([['a', new Map([['2026-01', 100]])]]), assignedFor: (id, m) => (id === 'a' && m === '2026-01' ? 300 : id === 'b' ? 200 : 0), rollover: (id) => id === 'a' });
    expect(rows[0]).toMatchObject({ carried: 200, need: 300, underfunded: 300 });
    expect(rows[1]).toMatchObject({ need: 200, underfunded: 0 });
    expect(costToBeMe(rows, 1000)).toMatchObject({ needed: 500, gap: 500, share: 0.5 });
  });
});

describe('statistics', () => {
  it('median and Hampel filter replace a one-off spike', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    const f = hampel([100, 102, 98, 101, 500, 99, 100]);
    expect(f[4]).toBe(100.5); // median of its window [102, 98, 101, 500, 99, 100]
    expect(f[0]).toBe(100);
  });
});

const tx = (o: Partial<Transaction> & { kind: Transaction['kind'] }): Transaction => ({ id: Math.random().toString(36), date: '2026-01-01', amount: 0, description: '', tags: [], createdAt: 0, updatedAt: 0, ...o } as unknown as Transaction);

describe('age of money', () => {
  it('matches spending to the oldest money first', () => {
    const txs = [
      tx({ kind: 'income', date: '2026-01-01', amount: 1000, to: { accountId: 'chk' }, categoryId: 'sal' }),
      tx({ kind: 'income', date: '2026-02-01', amount: 1000, to: { accountId: 'chk' }, categoryId: 'sal' }),
      tx({ kind: 'expense', date: '2026-02-11', amount: 500, from: { accountId: 'chk' }, categoryId: 'food' }),
      tx({ kind: 'transfer', date: '2026-02-12', amount: 300, from: { accountId: 'chk' }, to: { accountId: 'sav' } }),
      tx({ kind: 'expense', date: '2026-02-20', amount: 1000, from: { accountId: 'chk' }, categoryId: 'food' }),
    ];
    const a = ageOfMoney({ txs, pool: new Set(['chk', 'sav']), openings: [], toCRC: (n) => n, today: '2026-02-28', window: 10 });
    // 500 from Jan 1 on Feb 11 = 41 days; 1000 on Feb 20: 500 from Jan 1 (50 d) + 500 from Feb 1 (19 d) = 34.5
    expect(a.matched).toBe(2);
    expect(a.days).toBe(38); // (41 + 34.5) / 2 = 37.75
  });
  it('is null with no spending', () => {
    expect(ageOfMoney({ txs: [], pool: new Set(['x']), openings: [{ accountId: 'x', date: '2026-01-01', amount: 10 }], toCRC: (n) => n, today: '2026-02-01' }).days).toBeNull();
  });
  it('runway in days', () => {
    expect(runwayDays(3044, 3044)).toBe(30);
    expect(runwayDays(100, 0)).toBeNull();
  });
});

describe('crossover', () => {
  it('is now when the balance already pays the costs', () => {
    expect(crossover({ balance: 1_200_000, monthlyContribution: 0, annualReturn: 0, withdrawalRate: 0.04, monthlyExpenses: 4_000, annualInflation: 0 }).months).toBe(0);
  });
  it('arrives when contributions build the FI number', () => {
    const c = crossover({ balance: 0, monthlyContribution: 1_000, annualReturn: 0, withdrawalRate: 0.04, monthlyExpenses: 100, annualInflation: 0 });
    expect(c.target).toBe(30_000);
    expect(c.months).toBe(30);
  });
  it('never with no money and no contributions', () => {
    expect(crossover({ balance: 0, monthlyContribution: 0, annualReturn: 0.05, withdrawalRate: 0.04, monthlyExpenses: 100, annualInflation: 0.03, maxYears: 5 }).months).toBeNull();
  });
});

describe('debt plan', () => {
  const debts: PlanDebt[] = [
    { id: 'card', name: 'Card', balance: 500_000_00, annualRateBps: 4800, minPayment: 25_000_00 },
    { id: 'car', name: 'Car', balance: 2_000_000_00, annualRateBps: 1200, minPayment: 60_000_00 },
    { id: 'mom', name: 'Mom', balance: 200_000_00, annualRateBps: 0, minPayment: 20_000_00 },
  ];
  it('matches the existing payoff engine for avalanche and snowball', () => {
    for (const kind of ['avalanche', 'snowball'] as const) {
      const a = debtPlan(debts, 200_000_00, kind);
      const b = payoffStrategy(debts.map((d) => ({ id: d.id, balance: d.balance, annualRateBps: d.annualRateBps, minPayment: d.minPayment })), 200_000_00, kind);
      expect(a.months).toBe(b.months);
      expect(a.totalInterest).toBe(b.totalInterest);
      expect(a.order).toEqual(b.order);
      expect(a.track.at(-1)!.total).toBe(0);
    }
  });
  it('avalanche pays the least interest; minimums the most', () => {
    const av = debtPlan(debts, 200_000_00, 'avalanche'), sn = debtPlan(debts, 200_000_00, 'snowball'), mn = debtPlan(debts, 0, 'minimums');
    expect(av.totalInterest).toBeLessThanOrEqual(sn.totalInterest);
    expect(mn.totalInterest).toBeGreaterThan(av.totalInterest);
    expect(sn.order[0]).toBe('mom');
    expect(av.order[0]).toBe('card');
  });
  it('card minimum is 3 % with a ₡5 000 floor', () => {
    expect(cardMinimum(1_000_000_00)).toBe(30_000_00);
    expect(cardMinimum(20_000_00)).toBe(5_000_00);
    expect(cardMinimum(3_000_00)).toBe(3_000_00);
  });
});
