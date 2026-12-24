import { describe, expect, it } from 'vitest';
import { buildRoutine, lastPayday, nextPayday, routineDone, routinePayday, salaryLogged, toggleTick, type RoutineInput } from './payday';
import type { Category } from './schemas';
import { crc, tx } from '../test/factories';
import { formatMoney } from '../lib/money';

describe('paydays', () => {
  it('the payday on or before today', () => {
    expect(lastPayday('2026-12-14')).toBe('2026-11-30');
    expect(lastPayday('2026-12-15')).toBe('2026-12-15');
    expect(lastPayday('2026-12-30')).toBe('2026-12-15');
    expect(lastPayday('2026-12-31')).toBe('2026-12-31');
    expect(lastPayday('2027-01-03')).toBe('2026-12-31');
    expect(lastPayday('2027-03-01')).toBe('2027-02-28');
    expect(lastPayday('2028-02-29')).toBe('2028-02-29');
  });
  it('the next payday', () => {
    expect(nextPayday('2026-12-15')).toBe('2026-12-31');
    expect(nextPayday('2026-12-31')).toBe('2027-01-15');
    expect(nextPayday('2027-02-15')).toBe('2027-02-28');
    expect(nextPayday('2027-02-28')).toBe('2027-03-15');
  });
  it('the routine shows from payday for four days', () => {
    expect(routinePayday('2026-12-14')).toBeNull();
    expect(routinePayday('2026-12-15')).toBe('2026-12-15');
    expect(routinePayday('2026-12-18')).toBe('2026-12-15');
    expect(routinePayday('2026-12-19')).toBeNull();
    expect(routinePayday('2026-12-31')).toBe('2026-12-31');
    expect(routinePayday('2027-01-03')).toBe('2026-12-31');
    expect(routinePayday('2027-01-04')).toBeNull();
    expect(routinePayday('2026-12-16', 1)).toBeNull();
  });
});

describe('the checklist', () => {
  const base: RoutineInput = {
    payday: '2026-12-15', salaryLogged: false, checkInDue: 2, ticks: [], fmt: (n) => formatMoney(n, 'CRC'),
    bills: [{ date: '2026-12-20', title: 'Rent', amount: crc(250_000), paid: false }, { date: '2026-12-16', title: 'Phone', amount: crc(15_000), paid: true }],
    savings: [{ date: '2026-12-16', title: 'Ahorro Objetivo', amount: crc(70_000), paid: false }],
  };
  it('five steps, with what is left to pay before the next payday', () => {
    const s = buildRoutine(base);
    expect(s.map((x) => x.id)).toEqual(['salary', 'bills', 'savings', 'checkin', 'budget']);
    expect(s[1]!.detail).toBe('1 to pay through 30/12: ₡250,000.');
    expect(s[1]!.items).toHaveLength(2);
    expect(s[2]!.detail).toBe('₡70,000 planned this quincena.');
    expect(s[3]!.detail).toBe('Type what your bank shows for 2 accounts.');
    expect(s.map((x) => x.to)).toEqual(['quickadd:income', '/calendar', '/goals', '/check-in', '/tracker']);
    expect(routineDone(s)).toBe(0);
  });
  it('ticks, and steps the app can see are done on their own', () => {
    const s = buildRoutine({ ...base, salaryLogged: true, checkInDue: 0, ticks: ['budget'], bills: base.bills.map((b) => ({ ...b, paid: true })) });
    expect(s.map((x) => x.done)).toEqual([true, true, false, true, true]);
    expect(s.map((x) => x.auto)).toEqual([true, true, false, true, false]);
    expect(s[1]!.detail).toBe('All 2 paid through 30/12.');
    expect(routineDone(s)).toBe(4);
  });
  it('nothing scheduled', () => {
    const s = buildRoutine({ ...base, payday: '2026-12-31', bills: [], savings: [] });
    expect(s[1]!.detail).toBe('Nothing scheduled through 14/01.');
    expect(s[1]!.done).toBe(false);
    expect(s[2]!.detail).toMatch(/No automatic savings/);
  });
});

describe('salary logged', () => {
  const cats = [{ id: 'sal', name: 'Salary', group: 'Income' }, { id: 'oth', name: 'Gifts', group: 'Income' }] as Category[];
  const inc = (date: string, categoryId: string, description = '') => tx({ kind: 'income', date, to: { accountId: 'chk' }, amount: crc(500_000), categoryId, description });
  it('a salary income from two days before payday to today', () => {
    expect(salaryLogged([inc('2026-12-14', 'sal')], cats, '2026-12-15', '2026-12-16')).toBe(true);
    expect(salaryLogged([inc('2026-12-12', 'sal')], cats, '2026-12-15', '2026-12-16')).toBe(false);
    expect(salaryLogged([inc('2026-12-15', 'oth')], cats, '2026-12-15', '2026-12-16')).toBe(false);
    expect(salaryLogged([inc('2026-12-15', 'oth', 'Planilla diciembre')], cats, '2026-12-15', '2026-12-16')).toBe(true);
  });
});

describe('ticks per payday', () => {
  it('toggle and keep the latest paydays only', () => {
    let t = toggleTick({}, '2026-12-15', 'bills');
    t = toggleTick(t, '2026-12-15', 'budget');
    expect(t['2026-12-15']).toEqual(['bills', 'budget']);
    t = toggleTick(t, '2026-12-15', 'bills');
    expect(t['2026-12-15']).toEqual(['budget']);
    const many = Object.fromEntries(['2026-09-15', '2026-09-30', '2026-10-15', '2026-10-31', '2026-11-15', '2026-11-30'].map((d) => [d, ['budget' as const]]));
    expect(Object.keys(toggleTick(many, '2026-12-15', 'salary')).sort()).toEqual(['2026-09-30', '2026-10-15', '2026-10-31', '2026-11-15', '2026-11-30', '2026-12-15']);
  });
});
