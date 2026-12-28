import { describe, expect, it } from 'vitest';
import { addYears, countdownText, grow, monthsBetween, nextFclWindow, pensionSummary, realPct, PENSION_DEFAULT } from './pension';

describe('pension dates', () => {
  it('counts whole months', () => {
    expect(monthsBetween('2026-01-15', '2026-03-14')).toBe(1);
    expect(monthsBetween('2026-01-15', '2026-03-15')).toBe(2);
    expect(monthsBetween('2026-03-15', '2026-01-15')).toBe(0);
  });
  it('29 February anniversaries fall on 28 February', () => {
    expect(addYears('2024-02-29', 5)).toBe('2029-02-28');
    expect(addYears('2024-02-29', 4)).toBe('2028-02-29');
  });
  it('the next FCL window is every 5 years from the start', () => {
    expect(nextFclWindow('2019-03-01', '2026-12-28')).toMatchObject({ date: '2029-03-01', years: 10, previous: '2024-03-01', today: false });
    expect(nextFclWindow('2021-12-28', '2026-12-28')).toMatchObject({ date: '2026-12-28', years: 5, days: 0, today: true, previous: '' });
    expect(nextFclWindow('2022-02-25', '2026-12-28')?.days).toBe(59);
    expect(nextFclWindow('', '2026-12-28')).toBeNull();
  });
  it('countdown words', () => {
    expect(countdownText('2026-12-28', '2027-01-20')).toBe('23 days');
    expect(countdownText('2026-12-28', '2029-03-28')).toBe('2 years, 3 months');
    expect(countdownText('2026-12-28', '2026-12-28')).toBe('today');
  });
});

describe('pension money', () => {
  it('grows with monthly contributions', () => {
    expect(grow(100_000, 0, 0, 12)).toEqual({ value: 100_000, contributed: 0, growth: 0 });
    expect(grow(0, 1_000, 0, 12).value).toBe(12_000);
    const g = grow(1_000_000, 0, 12, 12);
    expect(g.value).toBe(1_120_000);
    expect(g.growth).toBe(120_000);
  });
  it('real return removes inflation', () => {
    expect(realPct(5, 3)).toBeCloseTo(1.94, 2);
    expect(realPct(3, 3)).toBe(0);
  });
  it('summary: FCL 1.5 % and ROP 4.25 % of gross since the statement', () => {
    const p = { ...PENSION_DEFAULT, salary: 1_000_000_00, startDate: '2019-03-01', statementDate: '2026-09-30', fcl: 500_000_00, rop: 3_000_000_00, returnPct: 0, inflationPct: 0, birthYear: 1990 };
    const s = pensionSummary(p, '2026-12-28');
    expect(s.sinceStatement).toBe(2);
    expect(s.fclMonthly).toBe(15_000_00);
    expect(s.ropMonthly).toBe(42_500_00);
    expect(s.fcl.value).toBe(530_000_00);
    expect(s.rop.value).toBe(3_085_000_00);
    expect(s.next?.date).toBe('2029-03-01');
    // 26 whole months from 28 Dec 2026 to 1 Mar 2029
    expect(s.fclAtNext).toBe(530_000_00 + 26 * 15_000_00);
    expect(s.retire?.year).toBe(2055);
    expect(s.retire?.months).toBe((2055 - 2026) * 12 - 11);
    expect(s.retire?.rop).toBe(3_085_000_00 + s.retire!.months * 42_500_00);
    expect(s.yearsWithEmployer).toBe(7);
  });
  it('no statement date means the balances are as of today', () => {
    const s = pensionSummary({ ...PENSION_DEFAULT, salary: 100_00, fcl: 1_000 }, '2026-12-28');
    expect(s.sinceStatement).toBe(0);
    expect(s.fcl.value).toBe(1_000);
    expect(s.retire).toBeNull();
  });
});
