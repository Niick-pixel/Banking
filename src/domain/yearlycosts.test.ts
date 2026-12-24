import { describe, expect, it } from 'vitest';
import { detectFromHistory, detectFromRecurring, dueDates, mergeCosts, yearPlan, type YearlyCost } from './yearlycosts';
import type { Category, RecurringRule, Transaction } from './schemas';

const base = { dateEstimated: false, currency: 'CRC' as const, tags: [], notes: '', createdAt: 0, updatedAt: 0 };
const exp = (id: string, date: string, amount: number, description: string, categoryId = 'c-x'): Transaction => ({ ...base, id, date, kind: 'expense', from: { accountId: 'chk' }, amount, categoryId, description });
const cats = [
  { id: 'c-x', name: 'Groceries', group: 'Living' },
  { id: 'c-car', name: 'Marchamo', group: 'Fixed' },
].map((c) => ({ ...c, sortOrder: 0, archived: false, createdAt: 0, updatedAt: 0 }) as Category);

describe('finding yearly costs', () => {
  const txs = [
    exp('m1', '2025-12-10', 180_000_00, 'INS pago', 'c-car'),
    exp('m2', '2026-12-08', 190_000_00, 'Pago derecho circulacion', 'c-car'),
    exp('d1', '2025-03-03', 12_000_00, 'Dominio ejemplo.cr'),
    exp('d2', '2026-03-05', 12_500_00, 'DOMINIO EJEMPLO.CR'),
    exp('s1', '2025-02-01', 90_000_00, 'Seguro hogar demo'),
    exp('s2', '2025-08-01', 90_000_00, 'Seguro hogar demo'),
    exp('s3', '2026-02-01', 95_000_00, 'Seguro hogar demo'),
    exp('s4', '2026-08-01', 95_000_00, 'Seguro hogar demo'),
    // groceries every month: not yearly
    ...Array.from({ length: 14 }, (_, i) => exp(`g${i}`, `${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-04`, 50_000_00, 'Super Demo')),
    // paid once two years ago and never again: stopped
    exp('o1', '2023-05-01', 40_000_00, 'Gym anual'), exp('o2', '2024-05-02', 40_000_00, 'Gym anual'),
  ];
  const found = detectFromHistory(txs, cats, '2026-12-20');
  it('groups by a yearly category, or by description, ~12 months apart', () => {
    expect(found.map((f) => f.name)).toEqual(['Dominio ejemplo.cr', 'Marchamo', 'Seguro hogar demo']);
    const m = found.find((f) => f.name === 'Marchamo')!;
    expect(m.months).toEqual([12]);
    expect(m.amount).toBe(185_000_00);
    expect(found.find((f) => f.name.startsWith('Seguro'))!.months).toEqual([2, 8]);
  });
  it('reads yearly recurring items', () => {
    const r = { id: 'r1', name: 'RTV', template: { kind: 'expense', amount: 15_000_00 }, schedule: { type: 'yearly', month: 4, day: 20 }, mode: 'remind', startDate: '2025-01-01', skipped: [], informational: false, active: true, createdAt: 0, updatedAt: 0 } as RecurringRule;
    expect(detectFromRecurring([r, { ...r, id: 'r2', schedule: { type: 'monthly', day: 1 } }])).toMatchObject([{ id: 'r:r1', months: [4], day: 20, amount: 15_000_00 }]);
  });
  it('puts yours first and drops found ones you removed or already have', () => {
    const mine: YearlyCost = { id: 'u1', name: 'marchamo', amount: 200_000_00, months: [12], day: 15, source: 'mine' };
    const merged = mergeCosts({ items: [mine], hidden: [found[0]!.id] }, found);
    expect(merged.map((x) => x.id)).toEqual(['u1', found[2]!.id]);
  });
});

describe('the 1/12 plan', () => {
  const costs: YearlyCost[] = [
    { id: 'a', name: 'Marchamo', amount: 240_000_00, months: [12], day: 31, source: 'mine', fund: 'sav|car' },
    { id: 'b', name: 'RTV', amount: 24_000_00, months: [3], day: 10, source: 'mine', fund: 'sav|car' },
    { id: 'c', name: 'Insurance', amount: 60_000_00, months: [1, 7], day: 5, source: 'mine' },
  ];
  it('lists due dates for the next 12 months, clamped to the month end', () => {
    expect(dueDates({ months: [2], day: 31 }, '2026-12-20')).toEqual(['2027-02-28']);
    expect(dueDates({ months: [1, 7], day: 5 }, '2026-12-20')).toEqual(['2027-01-05', '2027-07-05']);
  });
  it('works out the year, the monthly amount, what should be saved by now and what is covered', () => {
    const p = yearPlan(costs, '2026-12-20', (f) => (f === 'sav|car' ? 250_000_00 : 0));
    expect(p.total).toBe(240_000_00 + 24_000_00 + 120_000_00);
    expect(p.monthly).toBe(32_000_00);
    expect(p.next.map((r) => [r.cost.id, r.date])).toEqual([['a', '2026-12-31'], ['c', '2027-01-05'], ['b', '2027-03-10']]);
    const [a, c, b] = p.next;
    expect(a!.shouldHave).toBe(240_000_00); // due this month: all of it
    expect(c!.shouldHave).toBe(50_000_00); // twice a year, due next month: 5/6
    expect(b!.shouldHave).toBe(18_000_00); // due in 3 months: 9/12, the last three twelfths still to come
    expect(a!.covered).toBe(240_000_00);
    expect(b!.covered).toBe(10_000_00); // the shared fund pays the soonest first
    expect(p.held).toBe(250_000_00);
    expect(p.warnings.map((w) => [w.cost.id, w.short])).toEqual([['c', 60_000_00]]);
    expect(p.strip[0]).toMatchObject({ month: '2026-12', total: 240_000_00 });
    expect(p.strip[1]).toMatchObject({ month: '2027-01', total: 60_000_00 });
    expect(p.strip.reduce((s, m) => s + m.total, 0)).toBe(p.total);
  });
});
