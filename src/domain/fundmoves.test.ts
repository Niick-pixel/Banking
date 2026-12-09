import { describe, expect, it } from 'vitest';
import { asSavings, uncountedFundMoves } from './fundmoves';
import { computeTracker } from './tracker';
import type { Category, Pot, Transaction } from './schemas';

const now = 0;
const cat = (id: string, name: string, group: Category['group']): Category => ({ id, name, group, discretionary: false, sortOrder: 0, archived: false, createdAt: now, updatedAt: now });
const cats = [cat('mine', 'Savings - Mine', 'Savings'), cat('hers', 'Savings - Hers (loan fund)', 'Savings')];
const pots: Pot[] = [{ id: 'p-hers', accountId: 'chk', name: 'Hers (loan fund)', owner: 'hers', purpose: '', archived: false, createdAt: now, updatedAt: now } as Pot];
const ctx = { accountType: (id: string) => (id === 'chk' ? 'checking' as const : id === 'sav' ? 'savings' as const : undefined) };
const tr = (id: string, from: { accountId: string; potId?: string }, to: { accountId: string; potId?: string }, amount: number): Transaction =>
  ({ id, kind: 'transfer', date: '2026-11-10', dateEstimated: false, currency: 'CRC', description: '', tags: [], notes: '', from, to, amount, createdAt: now, updatedAt: now });

describe('transfers into funds', () => {
  const into = tr('a', { accountId: 'chk' }, { accountId: 'chk', potId: 'p-hers' }, 4_000_000);
  const between = tr('b', { accountId: 'chk' }, { accountId: 'chk', potId: 'p-hers' }, 1);
  const plain = tr('c', { accountId: 'sav' }, { accountId: 'sav', potId: 'p-x' }, 100);

  it('finds spending → fund transfers and leaves savings → savings alone', () => {
    expect(uncountedFundMoves([into, plain], ctx).map((t) => t.id)).toEqual(['a']);
    expect(uncountedFundMoves([between], ctx)).toHaveLength(1);
  });

  it('turns ₡40,000 into her fund into Savings - Hers, and the budget sees it', () => {
    const fixed = asSavings(into as Extract<Transaction, { kind: 'transfer' }>, ctx, cats, pots)!;
    expect(fixed).toMatchObject({ kind: 'savings', direction: 'deposit', categoryId: 'hers', amount: 4_000_000, id: 'a' });
    const before = computeTracker(2026, [into], cats, [], ctx);
    const after = computeTracker(2026, [fixed], cats, [], ctx);
    expect(before.saved[10]).toBe(0);
    expect(after.saved[10]).toBe(4_000_000);
    expect(after.sections.find((s) => s.group === 'Savings')!.rows.find((r) => r.category.id === 'hers')!.months[10]).toBe(4_000_000);
  });

  it('a move out of the fund becomes a withdrawal', () => {
    const out = tr('d', { accountId: 'chk', potId: 'p-hers' }, { accountId: 'chk' }, 500);
    expect(asSavings(out as Extract<Transaction, { kind: 'transfer' }>, ctx, cats, pots)).toMatchObject({ direction: 'withdrawal', categoryId: 'hers' });
  });
});

import { intoFund, unfundedSavings } from './fundmoves';
describe('savings that missed their fund', () => {
  it('a ₡70,000 "Savings - Mine" deposit into the account (not the fund) is found and put into Mine', () => {
    const mine = { id: 'p-mine', accountId: 'sav', name: 'Mine', owner: 'mine', purpose: '', archived: false, createdAt: 0, updatedAt: 0 } as Pot;
    const t = { id: 's1', kind: 'savings', direction: 'deposit', date: '2026-11-17', dateEstimated: false, currency: 'CRC', description: '', tags: [], notes: '', from: { accountId: 'chk' }, to: { accountId: 'sav' }, amount: 7_000_000, categoryId: 'mine', createdAt: 0, updatedAt: 0 } as Transaction;
    const found = unfundedSavings([t], [mine], cats);
    expect(found).toHaveLength(1);
    expect(intoFund(found[0]!.tx, found[0]!.pot).to).toEqual({ accountId: 'sav', potId: 'p-mine' });
  });
});

import { fundActivity } from './fundmoves';
import { accountBalances } from './ledger';

describe('fund activity', () => {
  const sv = (id: string, date: string, dir: 'deposit' | 'withdrawal', amount: number): Transaction =>
    ({ id, kind: 'savings', direction: dir, date, dateEstimated: false, currency: 'CRC', description: '', tags: [], notes: '', categoryId: 'hers',
      from: dir === 'deposit' ? { accountId: 'chk' } : { accountId: 'chk', potId: 'p-hers' }, to: dir === 'deposit' ? { accountId: 'chk', potId: 'p-hers' } : { accountId: 'chk' }, amount, createdAt: now, updatedAt: now });
  const txs = [sv('1', '2026-10-01', 'deposit', 7_000_000), sv('2', '2026-11-01', 'withdrawal', 2_000_000), sv('3', '2026-11-16', 'deposit', 4_000_000), sv('0', '2025-01-01', 'deposit', 999)];
  const act = fundActivity('p-hers', txs, '2026-01-01');

  it('lists newest first with signed amounts and the running balance, skipping pre-opening rows', () => {
    expect(act.map((e) => [e.tx.id, e.amount, e.after])).toEqual([['3', 4_000_000, 9_000_000], ['2', -2_000_000, 5_000_000], ['1', 7_000_000, 7_000_000]]);
    expect(act[0]!.other).toEqual({ accountId: 'chk' });
  });

  it('ends at the same balance the ledger shows', () => {
    const acc = { id: 'chk', name: 'C', type: 'checking', currency: 'CRC', openingBalance: 0, openingDate: '2026-01-01', archived: false, createdAt: now, updatedAt: now } as never;
    expect(accountBalances([acc], txs.slice(0, 3)).get('chk')!.pots.get('p-hers')).toBe(act[0]!.after);
  });
});


import { duplicateCluster } from '../routes/DuplicateReview';
describe('duplicate cluster', () => {
  const s = (id: string, date: string, amount = 7_000_000): Transaction => ({ id, kind: 'savings', direction: 'deposit', date, dateEstimated: false, currency: 'CRC', description: '', tags: [], notes: '', categoryId: 'mine', from: { accountId: 'chk' }, to: { accountId: 'sav' }, amount, createdAt: 0, updatedAt: 0 });
  it('pulls in every same-amount entry within a day of the pair', () => {
    const txs = [s('a', '2026-11-16'), s('b', '2026-11-16'), s('c', '2026-11-17'), s('d', '2026-11-20'), s('e', '2026-11-17', 5)];
    expect(duplicateCluster(['a', 'c'], txs).map((t) => t.id)).toEqual(['a', 'b', 'c']);
  });
});


import { debtTimeline, strayDebtMoney } from './fundmoves';
import type { Account, Debt } from './schemas';

describe('money meant for a debt that never reached it', () => {
  const loanCat = cat('loan', 'Loan repayment - Girlfriend', 'Debt Service');
  const cs = [...cats, loanCat];
  const debt = { id: 'd1', creditor: 'Girlfriend - iPhone + Macbook payoff', kind: 'family', currency: 'CRC', originalAmount: 52_700_000, annualRateBps: 0, startDate: '2026-01-01', status: 'active', checklist: {}, notes: '', adjustments: [], fundPotId: 'p-hers', createdAt: now, updatedAt: now } as unknown as Debt;
  const accs = [{ id: 'chk', type: 'checking' }, { id: 'card', type: 'credit_card' }, { id: 'sav', type: 'savings' }] as Account[];
  const base = { dateEstimated: false, currency: 'CRC' as const, description: '', tags: [] as string[], notes: '', createdAt: now, updatedAt: now };
  const spent = { ...base, id: 'e1', kind: 'expense', date: '2026-12-08', from: { accountId: 'chk' }, amount: 2_000_000, categoryId: 'loan' } as Transaction;
  const onCard = { ...spent, id: 'e2', from: { accountId: 'card' } } as Transaction;
  const elsewhere = { ...base, id: 's1', kind: 'savings', direction: 'deposit', date: '2026-12-08', from: { accountId: 'chk' }, to: { accountId: 'sav' }, amount: 2_000_000, categoryId: 'hers' } as Transaction;
  const ok = { ...elsewhere, id: 's2', to: { accountId: 'chk', potId: 'p-hers' } } as Transaction;

  it('finds ₡20,000 logged as spending under the loan category and offers both fixes', () => {
    const [s] = strayDebtMoney([spent], [debt], pots, cs, accs);
    expect(s).toMatchObject({ why: 'spent', debt: { id: 'd1' } });
    expect(s!.asSaving).toMatchObject({ id: 'e1', kind: 'savings', direction: 'deposit', to: { potId: 'p-hers' }, categoryId: 'hers', amount: 2_000_000 });
    expect(s!.asPayment).toMatchObject({ id: 'e1', kind: 'debt_payment', debtId: 'd1', categoryId: 'loan' });
  });
  it('a card purchase can only be a payment (a card cannot fill a savings fund)', () => {
    const [s] = strayDebtMoney([onCard], [debt], pots, cs, accs);
    expect(s!.asSaving).toBeUndefined();
    expect(s!.asPayment).toBeDefined();
  });
  it('finds Savings - Hers that went to another account, and leaves the fund deposit alone', () => {
    const out = strayDebtMoney([elsewhere, ok], [debt], pots, cs, accs);
    expect(out.map((x) => x.tx.id)).toEqual(['s1']);
    expect(out[0]!.asSaving).toMatchObject({ to: { accountId: 'chk', potId: 'p-hers' } });
  });
  it('the timeline shows savings into the fund next to payments', () => {
    const pay = { ...base, id: 'p1', kind: 'debt_payment', date: '2026-09-30', from: { accountId: 'chk' }, amount: 3_000_000, debtId: 'd1', categoryId: 'loan', interestPortion: 0 } as Transaction;
    expect(debtTimeline(debt, [pay, ok, spent]).map((r) => [r.tx.id, r.type])).toEqual([['s2', 'saved'], ['p1', 'paid']]);
  });
});
