import { describe, expect, it } from 'vitest';
import { commitmentForMonth, cuotaDate, dueCuotaTransactions, planProgress, schedule, splitCuotas, stepDownSentence, stepDownTimeline, monthWords } from './installments';
import { TransactionSchema, type InstallmentPlan } from './schemas';
import { crc } from '../test/factories';

const plan = (o: Partial<InstallmentPlan> = {}): InstallmentPlan => ({
  id: 'p1', cardAccountId: 'card', description: 'PC upgrade', merchant: '', categoryId: 'personal', currency: 'CRC',
  total: crc(480_000), months: 6, purchaseDate: '2026-09-10', firstChargeDate: '2026-09-28', status: 'active', notes: '',
  createdAt: 0, updatedAt: 0, ...o,
});

describe('Tasa Cero split', () => {
  it('even split', () => {
    expect(splitCuotas(crc(480_000), 6)).toEqual({ regular: crc(80_000), last: crc(80_000), months: 6 });
  });
  it('last cuota absorbs the remainder, total exact to the céntimo', () => {
    const total = crc(322_412.48);
    for (const months of [3, 6, 10, 12, 18, 24, 36]) {
      const rows = schedule(total, months, '2026-01-31');
      expect(rows.reduce((s, r) => s + r.amount, 0)).toBe(total);
      expect(rows.at(-1)!.remainingAfter).toBe(0);
      expect(rows.slice(0, -1).every((r) => r.amount % 100 === 0)).toBe(true);
    }
    expect(splitCuotas(total, 10)).toEqual({ regular: crc(32_241), last: crc(32_243.48), months: 10 });
  });
  it('dates clamp to month end', () => {
    expect(cuotaDate('2026-01-31', 2)).toBe('2026-02-28');
    expect(cuotaDate('2026-11-30', 3)).toBe('2027-01-30');
    expect(cuotaDate('2026-12-15', 13)).toBe('2027-12-15');
  });
});

describe('posting cuotas', () => {
  it('only due cuotas post, with deterministic ids, as valid card expenses', () => {
    const txs = dueCuotaTransactions(plan(), '2026-11-14', 0);
    expect(txs.map((t) => t.date)).toEqual(['2026-09-28', '2026-10-28']);
    expect(new Set(txs.map((t) => t.id)).size).toBe(2);
    expect(dueCuotaTransactions(plan(), '2026-11-14', 5).map((t) => t.id)).toEqual(txs.map((t) => t.id));
    for (const t of txs) expect(TransactionSchema.safeParse(t).success).toBe(true);
  });
  it('progress', () => {
    const p = planProgress(plan(), '2026-11-14');
    expect(p).toMatchObject({ billed: crc(160_000), billedCount: 2, pending: crc(320_000), nextDate: '2026-11-28', endDate: '2027-02-28' });
  });
  it('cancelled plans post nothing', () => {
    expect(dueCuotaTransactions(plan({ status: 'cancelled' }), '2027-12-01', 0)).toEqual([]);
  });
  it('monthly commitment across plans', () => {
    const plans = [plan(), plan({ id: 'p2', total: crc(30_000), months: 3, firstChargeDate: '2026-11-05' })];
    expect(commitmentForMonth(plans, 2026, 11)).toBe(crc(90_000));
    expect(commitmentForMonth(plans, 2027, 3)).toBe(0);
  });
});

describe('end-dates timeline', () => {
  // Phone: 3 × ₡25,000 from Jan; Fridge: 6 × ₡40,000 from Jan; TV: 12 × ₡10,000 from Mar.
  const phone = plan({ id: 'ph', description: 'Phone', total: crc(75_000), months: 3, firstChargeDate: '2027-01-20' });
  const fridge = plan({ id: 'fr', description: 'Fridge', total: crc(240_000), months: 6, firstChargeDate: '2027-01-05' });
  const tv = plan({ id: 'tv', description: 'TV', total: crc(120_000), months: 12, firstChargeDate: '2027-03-10' });

  it('steps down as each plan ends, with the last payment marked', () => {
    const t = stepDownTimeline([phone, fridge, tv], '2027-01');
    expect(t.months.length).toBe(15); // TV ends Feb 2028 (index 13), then the month after
    expect(t.months.slice(0, 8).map((m) => m.total / 100)).toEqual([65_000, 65_000, 75_000, 50_000, 50_000, 50_000, 10_000, 10_000]);
    expect(t.months[2]!.ending.map((e) => [e.description, e.frees / 100])).toEqual([['Phone', 25_000]]);
    expect(t.months[5]!.ending.map((e) => e.description)).toEqual(['Fridge']);
    expect(t.months[13]!.total).toBe(crc(10_000)); expect(t.months[14]!.total).toBe(0);
    expect(t.endings.map((e) => e.month)).toEqual(['2027-03', '2027-06', '2028-02']);
  });
  it('summary: from this month to after the last ending', () => {
    const t = stepDownTimeline([phone, fridge], '2027-01');
    expect(t.months.length).toBe(12);
    expect(t).toMatchObject({ now: crc(65_000), then: 0, thenMonth: '2027-07', allFree: true });
  });
  it('the last cuota absorbs the rounding and is what it frees', () => {
    const odd = plan({ id: 'o', description: 'Odd', total: crc(100_000.5), months: 3, firstChargeDate: '2027-01-01' });
    const t = stepDownTimeline([odd], '2027-01');
    expect(t.months.slice(0, 4).map((m) => m.total)).toEqual([crc(33_333), crc(33_333), crc(33_334.5), 0]);
    expect(t.endings[0]!.frees).toBe(crc(33_334.5));
  });
  it('caps at max months; a plan ending later is not marked, and the total after stays', () => {
    const long = plan({ id: 'l', description: 'Long', total: crc(360_000), months: 36, firstChargeDate: '2027-01-15' });
    const t = stepDownTimeline([long, phone], '2027-01');
    expect(t.months.length).toBe(24);
    expect(t.endings.map((e) => e.description)).toEqual(['Phone']);
    expect(t).toMatchObject({ now: crc(35_000), then: crc(10_000), thenMonth: '2027-04', allFree: false });
  });
  it('skips cancelled and finished plans, starts mid-plan, converts dollars', () => {
    const usd = plan({ id: 'u', description: 'Laptop', currency: 'USD', total: 60_000, months: 6, firstChargeDate: '2026-10-01' });
    const done = plan({ id: 'd', total: crc(30_000), months: 3, firstChargeDate: '2026-01-01' });
    const t = stepDownTimeline([usd, done, plan({ id: 'c', status: 'cancelled' })], '2027-01', { toCRC: (a, c) => (c === 'USD' ? a * 500 : a) });
    expect(t.months.slice(0, 4).map((m) => m.total)).toEqual([100 * 100 * 500, 100 * 100 * 500, 100 * 100 * 500, 0]);
    expect(t.endings.map((e) => e.planId)).toEqual(['u']);
  });
  it('nothing running', () => {
    const t = stepDownTimeline([], '2027-01');
    expect(t).toMatchObject({ now: 0, then: 0, thenMonth: undefined, allFree: false });
    expect(t.months.length).toBe(12);
  });
});

describe('end-dates in plain words', () => {
  const a = plan({ id: 'a', description: 'Phone', total: crc(75_000), months: 3, firstChargeDate: '2027-01-20' });
  const b = plan({ id: 'b', description: 'TV', total: crc(360_000), months: 36, firstChargeDate: '2027-01-15' });
  it('drop, free, steady, none', () => {
    expect(stepDownSentence(stepDownTimeline([a, b], '2027-01'), '2027')).toBe('By April your Tasa Cero payments drop from ₡35,000 to ₡10,000 a month.');
    expect(stepDownSentence(stepDownTimeline([a], '2027-01'), '2027')).toBe("By April you're free of Tasa Cero: the ₡25,000 a month you pay now is yours again.");
    expect(stepDownSentence(stepDownTimeline([b], '2027-01'), '2027')).toBe('Your Tasa Cero cuotas stay at ₡10,000 a month for the next 24 months.');
    expect(stepDownSentence(stepDownTimeline([], '2027-01'), '2027')).toBe('No Tasa Cero cuotas in the coming months.');
  });
  it('month words add the year only when it is not this year', () => {
    expect(monthWords('2027-03', '2027')).toBe('March');
    expect(monthWords('2028-01', '2027')).toBe('January 2028');
  });
});

describe('v0.62: the step-down sentence when nothing is charged yet this month', () => {
  it('starts from the first month with a cuota, never "₡0 a month you pay now"', () => {
    const t = { months: [{ month: '2026-12', total: 0, ending: [] }, { month: '2027-01', total: 90_000_00, ending: [] }, { month: '2027-12', total: 0, ending: [] }], endings: [], now: 0, then: 0, thenMonth: '2027-12', allFree: true };
    const s = stepDownSentence(t as never, '2026');
    expect(s).not.toContain('₡0 a month');
    expect(s).toContain('₡90,000 a month');
  });
});
