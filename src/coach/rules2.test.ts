/** Coach 2.0 rules (R24–R50), challenges and checkup, on the shared household fixtures. */
import { describe, expect, it } from 'vitest';
import { buildContext } from './context';
import { evaluateRules } from './engine';
import { ACC, BUDGETS, CATS, crcK, ex, history, inc, input, save } from './fixtures';
import { progressOf, baselineFor, ideas, type Challenge } from './challenges';
import { checkup, quarterOf, scale, toRecord } from './checkup';
import { RULES } from './rules';
import { PLAIN } from './plain';
import { areaOf } from './areas';
import type { CoachInput } from './types';
import { PENSION_DEFAULT } from '../domain/pension';
import type { Account, Budget, RecurringRule } from '../domain/schemas';

const H = ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'];
const fired = (inp: CoachInput, id: string) => evaluateRules(buildContext(inp)).insights.filter((i) => i.ruleId === id);
const cats = new Map(CATS.map((c) => [c.id, c]));

describe('catalog', () => {
  it('every rule has plain words and an area; ids are unique', () => {
    const ids = RULES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) if (id.startsWith('R')) { expect(PLAIN[id], id).toBeDefined(); expect(areaOf({ ruleId: id, severity: 'info' }), id).toBeDefined(); }
    expect(ids.filter((x) => /^R(2[4-9]|[34]\d|50)$/.test(x)).length).toBe(27); // R24–R50
  });
  it('no rule throws on the plain household', () => {
    const r = evaluateRules(buildContext(input(history(H), '2026-11-20')));
    expect(r.errors).toEqual([]);
  });
});

describe('planning rules', () => {
  it('R24 flags a target its budget does not cover; R25 when the plan outgrows income', () => {
    const inp = { ...input(history(H), '2026-11-10'), targets: { groc: { categoryId: 'groc', kind: 'set_aside' as const, amount: crcK(200_000), every: 'month' as const } } };
    const r = fired(inp, 'R24');
    expect(r[0]?.impactCRC).toBe(crcK(65_000)); // 200k − 135k budget
    const big = { ...inp, targets: { ...inp.targets, rent: { categoryId: 'rent', kind: 'set_aside' as const, amount: crcK(600_000), every: 'month' as const } } };
    expect(fired(big, 'R25')).toHaveLength(1);
    expect(fired(inp, 'R25')).toHaveLength(0);
  });
  it('R27 short runway when liquid money is thin', () => {
    const poor = { ...input(history(H), '2026-11-10'), accounts: ACC.map((a) => (a.id === 'chk' ? { ...a, openingBalance: crcK(-3_000_000) } : a)) as Account[] };
    expect(fired(poor, 'R27')).toHaveLength(1);
    expect(fired(input(history(H), '2026-11-10'), 'R27')).toHaveLength(0);
  });
  it('R32 rollover category overspent two months running', () => {
    const budgets: Budget[] = BUDGETS.map((b) => (b.categoryId === 'food' ? { ...b, rollover: true } : b));
    const txs = [...history(H), ex('2026-09-10', 'food', 120_000, 'Party'), ex('2026-10-10', 'food', 120_000, 'Party')];
    // May–Aug leave ₡13k each to carry; two ₡120k parties still end Sep and Oct below zero.
    expect(fired({ ...input(txs, '2026-11-05'), budgets }, 'R32')).toHaveLength(1);
    expect(fired(input(txs, '2026-11-05'), 'R32')).toHaveLength(0); // without rollover nothing carries
  });
});

describe('cards, bills, habits', () => {
  const card: Account = { id: 'visa', name: 'Visa', institution: 'BAC', type: 'credit_card', currency: 'CRC', openingBalance: crcK(-450_000), openingDate: '2026-01-01', isLiquid: false, archived: false, cardLimit: crcK(1_000_000), cardStatementDay: 18, cardDueDay: 12, createdAt: 0, updatedAt: 0 } as Account;
  it('R28 utilisation before the statement; R30 interest on the card', () => {
    const inp = { ...input([...history(H), ex('2026-11-05', 'other', 9_500, 'Intereses corrientes', false, { accountId: 'visa' })], '2026-11-15'), accounts: [...ACC, card] };
    expect(fired(inp, 'R28')[0]?.title).toMatch(/at 4\d% of its limit/);
    expect(fired(inp, 'R30')[0]?.impactCRC).toBe(crcK(9_500) * 12);
  });
  it('R33 yearly bill within 60 days not set aside; R47 bills bunched', () => {
    const marchamo: RecurringRule = { id: 'm', name: 'Marchamo', template: { kind: 'expense', from: { accountId: 'chk' }, amount: crcK(250_000), categoryId: 'other' }, schedule: { type: 'yearly', month: 12, day: 20 }, mode: 'remind', startDate: '2026-01-01', skipped: [], informational: false, active: true, createdAt: 0, updatedAt: 0 };
    expect(fired(input(history(H), '2026-11-10', { recurring: [marchamo] }), 'R33')).toHaveLength(1);
    const m = (id: string, day: number, amt: number): RecurringRule => ({ ...marchamo, id, name: id, schedule: { type: 'monthly', day }, template: { ...marchamo.template, amount: crcK(amt) } });
    expect(fired(input(history(H), '2026-11-10', { recurring: [m('a', 1, 185_000), m('b', 5, 10_000), m('c', 20, 10_000)] }), 'R47')).toHaveLength(1);
    expect(fired(input(history(H), '2026-11-10', { recurring: [m('a', 1, 100_000), m('c', 20, 100_000)] }), 'R47')).toHaveLength(0);
  });
  it('R38 weekend pattern and R39 small leaks', () => {
    const wk: ReturnType<typeof ex>[] = [];
    for (let d = 1; d <= 28; d++) { const iso = `2026-11-${String(d).padStart(2, '0')}`; const day = new Date(`${iso}T00:00:00Z`).getUTCDay(); wk.push(ex(iso, 'food', [0, 6].includes(day) ? 30_000 : 2_000, `Snack ${d}`)); }
    const inp = input([...history(H), ...wk], '2026-11-28');
    expect(fired(inp, 'R38')).toHaveLength(1);
    expect(fired(inp, 'R39')).toHaveLength(0); // the small ones are under 15 % here
  });
  it('R41 savings rate sliding three months running', () => {
    const months = ['2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09'];
    const txs = months.flatMap((m, i) => [inc(`${m}-15`, 'sal1', 600_000), save(`${m}-16`, 'smine', 200_000 - i * 25_000, 'deposit', 'mine')]);
    expect(fired(input(txs, '2026-10-05'), 'R41')).toHaveLength(1);
  });
  it('R45 aguinaldo estimate in November', () => {
    const r = fired(input(history(H), '2026-11-20'), 'R45');
    expect(r[0]?.impactCRC).toBe(Math.round((crcK(660_000) * 6) / 12));
  });
  it('R46 budget unused for 3 months', () => {
    const budgets = [...BUDGETS, { id: 'b-xinc', categoryId: 'unn', month: '*', amount: crcK(50_000), currency: 'CRC', rollover: false, createdAt: 0, updatedAt: 0 } as Budget];
    expect(fired({ ...input(history(H), '2026-11-10'), budgets }, 'R46').some((i) => i.dedupeKey.startsWith('R46:unn'))).toBe(true);
  });
});

describe('challenges', () => {
  const base = { id: 'c', title: 't', start: '2026-11-01', status: 'active' as const };
  it('skip-a-category: clean days count up; one slip loses it', () => {
    const c: Challenge = { ...base, kind: 'no_category', days: 14, categoryId: 'food' };
    const clean = progressOf(c, [], cats, '2026-11-07');
    expect(clean).toMatchObject({ status: 'active', elapsed: 7, streak: 7, onPace: true });
    expect(progressOf(c, [], cats, '2026-11-20').status).toBe('won');
    expect(progressOf(c, [ex('2026-11-04', 'food', 5_000)], cats, '2026-11-07').status).toBe('lost');
  });
  it('no-spend days: wins at the target, loses when it can no longer be reached', () => {
    const c: Challenge = { ...base, kind: 'no_spend_days', days: 10, target: 5 };
    const spendOn = (days: number[]) => days.map((d) => ex(`2026-11-${String(d).padStart(2, '0')}`, 'groc', 1_000));
    expect(progressOf(c, spendOn([2, 4]), cats, '2026-11-07').status).toBe('won'); // 5 clean of 7
    expect(progressOf(c, spendOn([1, 2, 3, 4, 5, 6]), cats, '2026-11-06').status).toBe('lost'); // 0 clean, 4 days left
  });
  it('weekly cap: each 7-day block under the amount', () => {
    const c: Challenge = { ...base, kind: 'weekly_cap', days: 14, categoryId: 'groc', amount: crcK(50_000) };
    expect(progressOf(c, [ex('2026-11-02', 'groc', 40_000), ex('2026-11-09', 'groc', 45_000)], cats, '2026-11-15').status).toBe('won');
    expect(progressOf(c, [ex('2026-11-02', 'groc', 40_000), ex('2026-11-03', 'groc', 20_000)], cats, '2026-11-05').status).toBe('lost');
  });
  it('baseline is the median of the 3 windows before; ideas come from your data', () => {
    const txs = history(H);
    const b = baselineFor({ id: 'x', kind: 'no_category', title: '', start: '2026-11-01', days: 30, categoryId: 'food' }, txs, cats);
    expect(b).toBe(crcK(27_000));
    expect(ideas(txs, CATS, '2026-11-01').map((i) => i.kind)).toContain('no_spend_days');
  });
  it('R50 halfway check-in', () => {
    const c: Challenge = { ...base, kind: 'no_category', days: 14, categoryId: 'unn' };
    const r = fired({ ...input(history(H), '2026-11-08'), challenges: [c] }, 'R50');
    expect(r[0]?.severity).toBe('win');
  });
});

describe('checkup', () => {
  it('scale is linear and clamped, in either direction', () => {
    expect(scale(5, 0, 10)).toBe(5);
    expect(scale(-1, 0, 10)).toBe(0);
    expect(scale(0.25, 0.4, 0.1)).toBe(5); // lower is better
    expect(scale(0.05, 0.4, 0.1)).toBe(10);
    expect(quarterOf('2026-11-20')).toBe('2026-Q4');
    expect(quarterOf('2026-01-01')).toBe('2026-Q1');
  });
  it('scores ten pillars on the household; total is the mean of scored pillars × 10', () => {
    const r = checkup(buildContext(input(history(H), '2026-11-20')));
    expect(r.pillars).toHaveLength(10);
    expect(r.quarter).toBe('2026-Q4');
    const scored = r.pillars.filter((p) => p.score !== null);
    expect(scored.length).toBeGreaterThanOrEqual(5);
    for (const p of scored) { expect(p.score).toBeGreaterThanOrEqual(0); expect(p.score).toBeLessThanOrEqual(10); expect(p.next.to).toMatch(/^\//); }
    expect(r.total).toBe(Math.round((scored.reduce((s, p) => s + p.score!, 0) / scored.length) * 10));
    const rec = toRecord(r, '2026-11-20');
    expect(rec.total).toBe(r.total);
    expect(Object.keys(rec.pillars)).toHaveLength(10);
  });
  it('a bigger cushion scores higher', () => {
    const base = input(history(H), '2026-11-20');
    const rich = { ...base, accounts: ACC.map((a) => (a.id === 'chk' ? { ...a, openingBalance: crcK(20_000_000) } : a)) as Account[] };
    const c0 = checkup(buildContext(base)).pillars.find((p) => p.id === 'cushion')!;
    const c1 = checkup(buildContext(rich)).pillars.find((p) => p.id === 'cushion')!;
    expect(c1.score!).toBeGreaterThan(c0.score ?? 0);
    expect(c1.score).toBe(10);
  });
});

describe('R58 FCL window', () => {
  const pension = { ...PENSION_DEFAULT, salary: crcK(1_000_000), startDate: '2022-01-20', fcl: crcK(800_000), statementDate: '2026-11-30', operator: 'Vida Plena' };
  it('tells you within 60 days of the 5-year anniversary, not before', () => {
    const r = fired({ ...input(history(H), '2026-12-01'), pension }, 'R58');
    expect(r).toHaveLength(1);
    expect(r[0]?.title).toBe('Your FCL can be taken out in 50 days');
    expect(r[0]?.body).toMatch(/5 years.*Vida Plena/);
    expect(fired({ ...input(history(H), '2026-10-01'), pension }, 'R58')).toHaveLength(0);
    expect(fired(input(history(H), '2026-12-01'), 'R58')).toHaveLength(0);
  });
});
