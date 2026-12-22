// v0.45: the caches that make big histories fast must never hand back a stale answer.
import { describe, expect, it } from 'vitest';
import { cardDebtSplit } from './rules';
import { legs, monthlyFlows } from './ledger';
import { flowContextFor } from './rules';
import { classify } from './weakspots';
import { PREF_DEFAULTS, resolvePref } from './prefs';
import { buildLedger, type Raw } from '../app/ledgerCore';
import { coachInputOf, coachPrefsKey, ruleStateOf, type CoachPrefValues } from '../coach/input';
import type { Account, Category, Transaction } from './schemas';

const acc = (id: string, type: Account['type'], extra: Partial<Account> = {}): Account => ({ id, name: id, institution: '', type, currency: 'CRC', openingBalance: 0, openingDate: '2026-01-01', isLiquid: type !== 'credit_card', archived: false, createdAt: 0, updatedAt: 0, ...extra });
let n = 0;
const exp = (date: string, amount: number, from: string, categoryId = 'food', description = 'Lunch'): Transaction => ({ id: `t${++n}`, kind: 'expense', date, from: { accountId: from }, amount, categoryId, currency: 'CRC', tags: [], notes: '', description, dateEstimated: false, createdAt: n, updatedAt: n } as Transaction);
const pay = (date: string, amount: number): Transaction => ({ id: `p${++n}`, kind: 'transfer', date, from: { accountId: 'chk' }, to: { accountId: 'visa' }, amount, currency: 'CRC', tags: [], notes: '', description: 'Card payment', dateEstimated: false, createdAt: n, updatedAt: n } as Transaction);
const cat = (id: string, name: string, group: Category['group'] = 'Living'): Category => ({ id, name, group, discretionary: false, sortOrder: 0, archived: false, createdAt: 0, updatedAt: 0 } as Category);

describe('card split cache', () => {
  const accounts = [acc('chk', 'checking'), acc('visa', 'credit_card')];
  const txs = [exp('2026-01-05', 10_000, 'visa'), exp('2026-02-03', 5_000, 'visa'), pay('2026-03-01', 12_000)];

  it('returns the same answer for the same data, and a fresh one when the data is replaced', () => {
    const a = cardDebtSplit(accounts, txs, '2026-03-10');
    expect(cardDebtSplit(accounts, txs, '2026-03-10')).toBe(a);
    const more = [...txs, pay('2026-03-05', 3_000)];
    const b = cardDebtSplit(accounts, more, '2026-03-10');
    expect(b).not.toBe(a);
    expect(b.now.get('visa')!.owed).toBe(0);
    expect(a.now.get('visa')!.owed).toBe(3_000);
  });

  it('a different day gives a different "now" but the same payment split', () => {
    const early = cardDebtSplit(accounts, txs, '2026-02-10');
    const late = cardDebtSplit(accounts, txs, '2026-04-30');
    expect(late.byTx.get(txs[2]!.id)).toEqual(early.byTx.get(txs[2]!.id));
    expect(early.now.get('visa')!.old).not.toBe(late.now.get('visa')!.old);
  });

  it('without a date it reuses a cached split but reports no "now"', () => {
    const withDay = cardDebtSplit(accounts, txs, '2026-03-10');
    const without = cardDebtSplit(accounts, txs);
    expect(without.byTx).toBe(withDay.byTx);
    expect(without.now.size).toBe(0);
  });

  it('monthly totals still split card payments into old and recent debt', () => {
    const f = monthlyFlows(txs, flowContextFor({ accounts, transactions: txs }));
    const march = f.get('2026-03')!;
    expect(march.cardPaid).toBe(12_000);
    expect(march.cardPaidOld).toBe(10_000); // January's purchases were due on Feb 21st
  });
});

describe('legs cache', () => {
  it('works out a movement once and can not be changed by a caller', () => {
    const t = exp('2026-01-05', 1_000, 'chk');
    const a = legs(t);
    expect(legs(t)).toBe(a);
    expect(Object.isFrozen(a)).toBe(true);
    expect(() => { (a as { amount: number }[])[0]!.amount = 5; }).toThrow();
    expect(legs({ ...t, amount: 2_000 } as Transaction)[0]!.amount).toBe(-2_000); // an edited copy is a new movement
  });
});

describe('weak-spot classification cache', () => {
  it('follows renamed categories and new keywords', () => {
    const c1 = [cat('x', 'Coffee shops')];
    expect(classify('TIENDA XYZ', c1[0], [], { categories: c1 }).label).toBe(classify('TIENDA XYZ', c1[0], [], { categories: c1 }).label);
    const renamed = [cat('x', 'Gym')];
    expect(classify('TIENDA XYZ', renamed[0], [], { categories: renamed }).label).not.toBe(classify('TIENDA XYZ', c1[0], [], { categories: c1 }).label);
    const kw = [{ keyword: 'tienda xyz', areaId: 'cat:x' }];
    const r = classify('TIENDA XYZ', c1[0], kw, { categories: c1 });
    expect(r.custom).toBe(true);
    expect(r.label).toBe('Coffee shops');
  });
});

describe('preferences', () => {
  it('lay the stored value over the default', () => {
    expect(resolvePref('budgetWarnPct', undefined)).toBe(PREF_DEFAULTS.budgetWarnPct);
    expect(resolvePref('budgetWarnPct', 70)).toBe(70);
    const c = resolvePref('coach', { enabled: false });
    expect(c.enabled).toBe(false);
    expect(c.rules).toEqual(PREF_DEFAULTS.coach.rules); // fields added later keep their defaults
  });
});

describe('Coach input (shared by the app and the worker)', () => {
  const raw: Raw = { rates: [], accounts: [acc('chk', 'checking', { openingBalance: 100_000 })], pots: [], categories: [cat('food', 'Food')], transactions: [exp('2026-01-05', 1_000, 'chk'), exp('2026-02-05', 2_000, 'chk')], debts: [], installments: [], products: [], lendings: [], snapshots: [], batches: [], budgets: [], selfLoans: [], goals: [], recurring: [] };
  const p: CoachPrefValues = { coach: PREF_DEFAULTS.coach, budgetWarnPct: 77, coachState: { ...PREF_DEFAULTS.coachState, journal: [{ at: 'x', ruleId: 'R1', dedupeKey: 'k', title: 't', action: 'shown' }] }, savingsRateTarget: PREF_DEFAULTS.savingsRateTarget, efTargetMonths: PREF_DEFAULTS.efTargetMonths, payroll: PREF_DEFAULTS.payroll, targets: PREF_DEFAULTS.targets, challenges: PREF_DEFAULTS.challenges };

  it('uses the Budgets alert threshold for R2 and leaves the journal out', () => {
    const l = buildLedger(raw, '2026-02-10');
    const input = coachInputOf(l, p, '2026-02-10', 9);
    expect((input.prefs.rules.R2 as { warnPct?: number }).warnPct).toBe(77);
    expect(input.state.journal).toBeUndefined();
    expect(ruleStateOf(p.coachState).journal).toBeUndefined();
  });

  it('a new journal entry does not change what the rules see', () => {
    const more = { ...p, coachState: { ...p.coachState, journal: [...p.coachState.journal!, { at: 'y', ruleId: 'R2', dedupeKey: 'k2', title: 't2', action: 'shown' as const }] } };
    expect(coachPrefsKey(more)).toBe(coachPrefsKey(p));
    expect(coachPrefsKey({ ...p, budgetWarnPct: 50 })).not.toBe(coachPrefsKey(p));
  });

  it('the ledger is built the same way every time (newest first)', () => {
    const l = buildLedger({ ...raw, transactions: [...raw.transactions] }, '2026-02-10');
    expect(l.ready).toBe(true);
    expect(l.transactions.map((t) => t.date)).toEqual(['2026-02-05', '2026-01-05']);
    expect(l.balances.get('chk')!.total).toBe(97_000);
    expect(buildLedger(undefined, '2026-02-10').ready).toBe(false);
  });
});
