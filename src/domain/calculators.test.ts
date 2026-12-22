import { describe, expect, it } from 'vitest';
import { cdp, futureValue, monthsToTarget, programmedSavings } from './calculators';
import { goalProgress } from './goals';
import type { Goal } from './schemas';

describe('CDP calculator', () => {
  it('interest = amount × rate × days / 360, then 15% withholding', () => {
    // ₡1,000,000 for 180 days at 6%: ₡30,000 gross, ₡4,500 withheld.
    const r = cdp(100_000_000, 180, 6);
    expect(r).toMatchObject({ gross: 3_000_000, withholding: 450_000, net: 2_550_000, maturity: 102_550_000 });
    expect(r.netAnnualPct).toBeCloseTo(5.1, 10);
  });
  it('no amount or no days gives zero, not NaN', () => {
    expect(cdp(0, 180, 6).netAnnualPct).toBe(0);
    expect(cdp(100_000, 0, 6)).toMatchObject({ gross: 0, net: 0, maturity: 100_000, netAnnualPct: 0 });
  });
  it('a different withholding rate is applied to the interest only', () => {
    expect(cdp(100_000_000, 180, 6, 8).withholding).toBe(240_000);
  });
});

describe('programmed savings', () => {
  const jan = { year: 2026, month: 1 };
  it('at 0% the final balance is exactly what you deposited', () => {
    expect(programmedSavings(1_000_000, 2, 0, 'monthly', jan)).toMatchObject({ deposited: 2_000_000, deposits: 2, interestGross: 0, final: 2_000_000 });
  });
  it('quincenal splits the month in two halves that add up exactly', () => {
    const r = programmedSavings(1_000_001, 2, 0, 'quincenal', jan);
    expect(r.deposits).toBe(4);
    expect(r.deposited).toBe(2_000_002);
  });
  it('weekly deposits monthly × 12 / 52 every 7 days', () => {
    // January + February 2026 = 59 days → deposits on days 1, 8, …, 57: 9 of them.
    const r = programmedSavings(1_000_000, 2, 0, 'weekly', jan);
    expect(r.deposits).toBe(9);
    expect(r.deposited).toBe(9 * Math.round(12_000_000 / 52));
  });
  it('depositing earlier in the month earns more for the same money', () => {
    const monthly = programmedSavings(10_000_000, 12, 5, 'monthly', jan);
    const quincenal = programmedSavings(10_000_000, 12, 5, 'quincenal', jan);
    expect(quincenal.deposited).toBe(monthly.deposited);
    expect(quincenal.interestGross).toBeGreaterThan(monthly.interestGross);
    expect(monthly.final).toBe(monthly.deposited + monthly.interestGross);
  });
  it('withholding comes off the final balance', () => {
    const r = programmedSavings(10_000_000, 12, 5, 'monthly', jan, 15);
    expect(r.withholding).toBe(Math.round(r.interestGross * 0.15));
    expect(r.final).toBe(r.deposited + r.interestGross - r.withholding);
  });
  it('crosses into the next year', () => {
    expect(programmedSavings(100, 3, 0, 'monthly', { year: 2026, month: 11 }).deposits).toBe(3);
  });
});

describe('future value and months to target', () => {
  it('compounds monthly, rounding interest each month', () => {
    // 1% a month: 1,000 → 2,010 → 3,030 (interest 10, then 20.1 rounds to 20).
    expect(futureValue(1_000, 3, 12)).toEqual({ final: 3_030, contributed: 3_000, interest: 30 });
    expect(futureValue(1_000, 3, 0)).toEqual({ final: 3_000, contributed: 3_000, interest: 0 });
  });
  it('counts a starting balance but not as a contribution', () => {
    expect(futureValue(0, 1, 12, 10_000)).toEqual({ final: 10_100, contributed: 0, interest: 100 });
  });
  it('months to target agrees with future value', () => {
    expect(monthsToTarget(3_030, 1_000, 12)).toBe(3);
    expect(monthsToTarget(3_031, 1_000, 12)).toBe(4);
    expect(monthsToTarget(5_000, 1_000, 0, 5_000)).toBe(0);
    expect(monthsToTarget(5_000, 0, 0)).toBe(Infinity);
  });
});

describe('goal progress', () => {
  const goal = (extra: Partial<Goal> = {}): Goal => ({ id: 'g', name: 'Trip', currency: 'CRC', target: 10_000_000, archived: false, createdAt: 0, updatedAt: 0, ...extra });
  it('works out what to save per month, rounded up to ₡1', () => {
    const p = goalProgress(goal({ targetDate: '2026-07-15' }), 4_000_000, '2026-01-15');
    expect(p).toMatchObject({ remaining: 6_000_000, pct: 0.4, monthsLeft: 6, requiredMonthly: 1_000_000, reached: false });
    expect(goalProgress(goal({ targetDate: '2026-07-15' }), 4_000_001, '2026-01-15').requiredMonthly).toBe(1_000_000);
    expect(goalProgress(goal({ targetDate: '2026-07-15' }), 3_999_000, '2026-01-15').requiredMonthly).toBe(1_000_200);
  });
  it('a month only counts once its day has come', () => {
    expect(goalProgress(goal({ targetDate: '2026-07-10' }), 0, '2026-01-15').monthsLeft).toBe(5);
  });
  it('projects the finish date from the planned monthly amount', () => {
    const p = goalProgress(goal({ targetDate: '2026-07-15', plannedMonthly: 1_200_000 }), 4_000_000, '2026-01-15');
    expect(p.projectedDate).toBe('2026-06-15'); // 5 deposits
    expect(p.onTrack).toBe(true);
    expect(goalProgress(goal({ targetDate: '2026-07-15', plannedMonthly: 900_000 }), 4_000_000, '2026-01-15').onTrack).toBe(false);
  });
  it('a past date asks for everything now; a reached goal asks for nothing', () => {
    expect(goalProgress(goal({ targetDate: '2025-12-01' }), 4_000_000, '2026-01-15')).toMatchObject({ monthsLeft: 0, requiredMonthly: 6_000_000 });
    const done = goalProgress(goal({ targetDate: '2026-07-15', plannedMonthly: 1 }), 12_000_000, '2026-01-15');
    expect(done).toEqual({ current: 12_000_000, pct: 1, remaining: 0, reached: true });
  });
});
