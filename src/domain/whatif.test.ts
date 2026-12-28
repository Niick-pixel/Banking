import { describe, expect, it } from 'vitest';
import { buildBase, isEmptyScenario, monthsToAverage, shiftMonth, simulate, summarize, type WhatIfBase } from './whatif';
import { paymentForTerm } from './debts';
import { crc, debt, tx } from '../test/factories';

// A fictional person: ₡2M liquid plus $1 000, ₡1M income a month, ₡800k living costs, a ₡100k car loan cuota.
const base: WhatIfBase = {
  startMonth: '2027-01', liquidCRC: crc(2_000_000), liquidUSD: 1_000_00,
  income: crc(1_000_000), incomeUSD: 0, living: crc(800_000), livingUSD: 0,
  debts: [{ id: 'car', name: 'Car loan', currency: 'CRC', balance: crc(5_000_000), annualRateBps: 1200, payment: crc(100_000) }],
  rate: 50_000, monthsAveraged: 6,
};

describe('shiftMonth / monthsToAverage', () => {
  it('moves across years', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-05', 24)).toBe('2028-05');
  });
  it('takes the full months before this one that have data', () => {
    expect(monthsToAverage(['2026-12', '2026-11', '2026-10', '2026-07', '2026-01'], '2026-12', 6)).toEqual(['2026-11', '2026-10', '2026-07']);
  });
});

describe('simulate', () => {
  it('as things are: money grows by income − living − debt each month', () => {
    const r = simulate(base);
    expect(r.months).toHaveLength(24);
    expect(r.months[0]!.month).toBe('2027-01');
    expect(r.months[0]!.start).toBe(crc(2_000_000) + crc(500_000)); // $1 000 at ₡500
    expect(r.months[0]!.net).toBe(crc(100_000));
    expect(r.runway).toBeNull();
    expect(r.months.at(-1)!.end).toBe(crc(2_500_000) + 24 * crc(100_000));
  });

  it('income stops from month 3: runs out when the money is gone', () => {
    const r = simulate(base, { income: { fromMonth: 3, dropPct: 100 } });
    // Months 1–2: +100k each → 2.7M. Then −900k a month: 1.8M, 0.9M, 0, then below zero in month 6.
    expect(r.months[1]!.end).toBe(crc(2_700_000));
    expect(r.months[4]!.end).toBe(crc(0));
    expect(r.runway).toBe(6);
    expect(summarize(r, simulate(base), { income: { fromMonth: 3, dropPct: 100 } })[0]).toMatch(/Runway: 6 months\. The money runs out in June 2027/);
  });

  it('a drop of 50 % halves the income from that month', () => {
    const r = simulate(base, { income: { fromMonth: 1, dropPct: 50 } });
    expect(r.months[0]!.income).toBe(crc(500_000));
  });

  it('a one-off cost lands in its month only', () => {
    const r = simulate(base, { oneOffs: [{ month: 2, amount: crc(1_000_000) }] });
    expect(r.months[1]!.oneOff).toBe(crc(1_000_000));
    expect(r.months[2]!.oneOff).toBe(0);
    expect(r.months.at(-1)!.end).toBe(simulate(base).months.at(-1)!.end - crc(1_000_000));
  });

  it('a new loan: its French cuota from its month, the money in if received, and it ends', () => {
    const loan = { amount: crc(1_200_000), annualRateBps: 2400, months: 12, startMonth: 2, received: true };
    const r = simulate(base, { loan });
    const cuota = paymentForTerm(crc(1_200_000), 2400, 12);
    expect(r.cuota).toBe(cuota);
    expect(r.months[0]!.loan).toBe(0);
    expect(r.months[1]!.loanIn).toBe(crc(1_200_000));
    expect(r.months[1]!.loan).toBe(cuota);
    expect(r.months[12]!.loan).toBeGreaterThan(0); // 12th cuota (rounded up, the last is smaller or equal)
    expect(r.months[12]!.loan).toBeLessThanOrEqual(cuota);
    expect(r.months[13]!.loan).toBe(0);
    const paid = r.months.reduce((s, m) => s + m.loan, 0);
    expect(paid).toBeGreaterThan(crc(1_200_000));
    expect(paid).toBeLessThan(crc(1_400_000));
  });

  it('a loan that pays for something (not received) only costs cuotas', () => {
    const r = simulate(base, { loan: { amount: crc(1_200_000), annualRateBps: 0, months: 12, startMonth: 1, received: false } });
    expect(r.months[0]!.loanIn).toBe(0);
    expect(r.months[0]!.loan).toBe(crc(100_000));
  });

  it('the dollar moves: dollar savings, income, costs and debts follow the new rate', () => {
    const b: WhatIfBase = { ...base, incomeUSD: 1_000_00, livingUSD: 200_00, debts: [{ id: 'u', name: 'Dollar loan', currency: 'USD', balance: 10_000_00, annualRateBps: 0, payment: 100_00 }] };
    const r = simulate(b, { rate: 60_000 });
    expect(r.months[0]!.start).toBe(crc(2_000_000) + crc(600_000));
    expect(r.months[0]!.income).toBe(crc(1_000_000) + crc(100_000)); // $1 000 × ₡100 more
    expect(r.months[0]!.living).toBe(crc(800_000) + crc(20_000));
    expect(r.months[0]!.debts).toBe(crc(60_000));
  });

  it('cutting living costs by 10 %', () => {
    expect(simulate(base, { livingCutPct: 10 }).months[0]!.living).toBe(crc(720_000));
  });

  it('debts stop once paid off', () => {
    const b = { ...base, debts: [{ id: 'd', name: 'Aunt', currency: 'CRC' as const, balance: crc(250_000), annualRateBps: 0, payment: crc(100_000) }] };
    const r = simulate(b);
    expect(r.months.map((m) => m.debts).slice(0, 4)).toEqual([crc(100_000), crc(100_000), crc(50_000), 0]);
  });

  it('isEmptyScenario', () => {
    expect(isEmptyScenario({})).toBe(true);
    expect(isEmptyScenario({ income: { fromMonth: 1, dropPct: 0 } })).toBe(true);
    expect(isEmptyScenario({ livingCutPct: 5 })).toBe(false);
  });
});

describe('summarize', () => {
  it('says it lasts and compares with things as they are', () => {
    const sc = { oneOffs: [{ month: 1, amount: crc(500_000) }] };
    const lines = summarize(simulate(base, sc), simulate(base), sc);
    expect(lines[0]).toMatch(/lasts the whole 24 months/);
    expect(lines.join(' ')).toMatch(/₡500,000 less after 24 months/);
  });
});

describe('buildBase', () => {
  it('averages the months, takes loan interest out of living costs and finds debt payments', () => {
    const flows = new Map([
      ['2026-11', { income: crc(1_000_000), expenses: crc(810_000), interestPaid: crc(10_000) }],
      ['2026-10', { income: crc(1_200_000), expenses: crc(610_000), interestPaid: crc(10_000) }],
    ]);
    const d1 = debt('aunt', crc(500_000));
    const d2 = debt('bank', crc(3_000_000), { kind: 'bank', plannedMonthlyPayment: crc(150_000), annualRateBps: 1500 });
    const txs = [
      tx({ kind: 'debt_payment', date: '2026-11-05', from: { accountId: 'c' }, amount: crc(60_000), debtId: 'aunt', categoryId: 'loan', interestPortion: 0 }),
      tx({ kind: 'debt_payment', date: '2026-10-05', from: { accountId: 'c' }, amount: crc(40_000), debtId: 'aunt', categoryId: 'loan', interestPortion: 0 }),
    ];
    const b = buildBase({
      today: '2026-12-28', flows, months: ['2026-11', '2026-10'],
      usd: new Map([['2026-11', { income: 200_00, living: 50_00, payments: 0 }], ['2026-10', { income: 0, living: 50_00, payments: 0 }]]),
      liquid: [{ currency: 'CRC', balance: crc(900_000) }, { currency: 'USD', balance: 300_00 }],
      debts: [{ debt: d1, balance: crc(400_000) }, { debt: d2, balance: crc(2_000_000) }], transactions: txs, rate: 51_000,
    });
    expect(b.startMonth).toBe('2027-01');
    expect(b.income).toBe(crc(1_100_000));
    expect(b.living).toBe(crc(700_000));
    expect(b.incomeUSD).toBe(100_00);
    expect(b.livingUSD).toBe(50_00);
    expect(b.liquidCRC).toBe(crc(900_000));
    expect(b.liquidUSD).toBe(300_00);
    expect(b.debts.find((d) => d.id === 'aunt')!.payment).toBe(crc(50_000));
    expect(b.debts.find((d) => d.id === 'bank')!.payment).toBe(crc(150_000));
    expect(b.monthsAveraged).toBe(2);
  });
});
