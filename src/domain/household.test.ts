import { describe, expect, it } from 'vitest';
import { capUse, cardFor, periodOf, settleUp, spendingByPerson, whoOf } from './household';
import { entriesOf } from './reportQuery';
import { parseAlertText, planPaste } from './pastealert';
import { planAlert } from './bankalerts';
import { flowContextFor } from './rules';
import { account, crc, tx } from '../test/factories';
import type { Category } from './schemas';

// Fictional household: one card with an extension card for the partner, a shared checking account.
const visa = account('visa', 'credit_card', 0, { cardLast4: '1111', cardStatementDay: 20, extraCards: [{ last4: '2222', holder: 'hers', name: 'Partner card', monthlyCap: crc(100_000) }] });
const joint = account('joint', 'checking', crc(1_000_000), { owner: 'shared' });
const mine = account('mine', 'checking', crc(500_000));
const accounts = [visa, joint, mine];
const cats: Category[] = [{ id: 'food', name: 'Groceries', group: 'Living', discretionary: false, sortOrder: 0, archived: false, createdAt: 0, updatedAt: 0 }, { id: 'fun', name: 'Fun', group: 'Discretionary', discretionary: true, sortOrder: 0, archived: false, createdAt: 0, updatedAt: 0 }];
const txs = [
  tx({ kind: 'expense', date: '2026-12-03', from: { accountId: 'visa' }, amount: crc(20_000), categoryId: 'fun', cardLast4: '1111' }), // me, on my card
  tx({ kind: 'expense', date: '2026-12-05', from: { accountId: 'visa' }, amount: crc(30_000), categoryId: 'fun', cardLast4: '2222' }), // partner, extension card
  tx({ kind: 'expense', date: '2026-12-06', from: { accountId: 'joint' }, amount: crc(60_000), categoryId: 'food' }), // shared account
  tx({ kind: 'expense', date: '2026-12-07', from: { accountId: 'mine' }, amount: crc(40_000), categoryId: 'food', who: 'shared' }), // I paid a shared cost
  tx({ kind: 'expense', date: '2026-12-21', from: { accountId: 'visa' }, amount: crc(15_000), categoryId: 'fun', cardLast4: '2222' }), // next card period
];
const ctx = flowContextFor({ accounts, categories: cats, transactions: txs });
const entries = entriesOf(txs, ctx);
const byId = new Map(txs.map((t) => [t.id, t]));

describe('household', () => {
  it('finds an extension card and its holder by its last 4 digits', () => {
    expect(cardFor(accounts, '2222')).toMatchObject({ account: { id: 'visa' }, holder: 'hers' });
    expect(cardFor(accounts, '1111')).toMatchObject({ account: { id: 'visa' }, holder: 'mine' });
    expect(cardFor(accounts, '9999')).toBeUndefined();
  });

  it('works out who a movement belongs to: its own tag, then the card, then the account', () => {
    expect(txs.map((t) => whoOf(t as never, accounts))).toEqual(['mine', 'hers', 'shared', 'shared', 'hers']);
  });

  it('splits living costs per person, adding up to the month total', () => {
    const s = spendingByPerson(entries, byId, accounts, '2026-12');
    expect(s.mine.total).toBe(crc(20_000));
    expect(s.hers.total).toBe(crc(45_000));
    expect(s.shared.total).toBe(crc(100_000));
    expect(s.mine.total + s.hers.total + s.shared.total).toBe(crc(165_000));
  });

  it('measures an extension card cap within its statement period', () => {
    expect(periodOf('2026-12-10', 20)).toEqual({ from: '2026-11-21', to: '2026-12-20' });
    expect(periodOf('2026-12-25', 20)).toEqual({ from: '2026-12-21', to: '2027-01-20' });
    expect(periodOf('2026-02-10')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    const [u] = capUse(accounts, txs, '2026-12-10');
    // Logged by hand and marked as the partner's: counts too (it's the partner's only card on that account).
    const byHand = tx({ kind: 'expense', date: '2026-12-08', from: { accountId: 'visa' }, amount: crc(5_000), categoryId: 'fun', who: 'hers' });
    expect(capUse(accounts, [...txs, byHand], '2026-12-10')[0]!.used).toBe(crc(35_000));
    expect(u).toMatchObject({ last4: '2222', used: crc(30_000), cap: crc(100_000) });
    expect(u!.pct).toBeCloseTo(0.3);
  });

  it('settles up: shared costs split by share, what each paid counted by card holder or account', () => {
    const r = settleUp(entries, byId, accounts, '2026-12', { myShare: 50, settlePersonal: true });
    // Responsible: me 20k + half of 100k = 70k; partner 45k + 50k = 95k.
    expect(r.owes).toEqual({ mine: crc(70_000), hers: crc(95_000) });
    // Paid: me 20k + 40k + half of the joint 60k = 90k; partner 45k + 30k = 75k.
    expect(r.paid).toEqual({ mine: crc(90_000), hers: crc(75_000) });
    expect(r.balance).toBe(crc(20_000)); // partner owes me 20k
    const onlyShared = settleUp(entries, byId, accounts, '2026-12', { myShare: 60, settlePersonal: false });
    expect(onlyShared.owes).toEqual({ mine: crc(60_000), hers: crc(40_000) });
  });

  it('a pasted or emailed alert from the extension card lands on the card and belongs to its holder', () => {
    const p = parseAlertText('Compra por ₡12.345,00 en SUPER LA ESQUINA tarjeta ****2222 el 20/12/2026', '2026-12-20')!;
    const f = planPaste(p, { accounts, categories: cats, transactions: txs, today: '2026-12-20' });
    expect(f).toMatchObject({ accountId: 'visa', cardLast4: '2222', holder: 'hers' });
    const plan = planAlert({ id: 'a1', at: '2026-12-20T10:00', kind: 'COMPRA', brand: 'VISA', last4: '2222', amount: crc(12_345), currency: 'CRC', merchant: 'SUPER LA ESQUINA' } as never, accounts, txs, cats);
    expect((plan as { account?: { id: string } }).account?.id).toBe('visa');
    const draft = (plan as { draft?: { cardLast4?: string } }).draft ?? (plan as { tx?: { cardLast4?: string } }).tx;
    expect(draft?.cardLast4).toBe('2222');
  });
});
