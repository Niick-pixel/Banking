import { describe, expect, it } from 'vitest';
import { findGapCauses } from './gapfinder';
import { accountBalances } from './ledger';
import { account, crc, tx } from '../test/factories';
import type { BalanceSnapshot, Transaction } from './schemas';

// Fictional accounts. A gap is bank − app.
const card = account('card', 'credit_card', crc(-50_000), { openingDate: '2026-12-10' });
const chk = account('chk', 'checking', crc(400_000), { openingDate: '2026-12-01' });
const sav = account('sav', 'savings', 0, { openingDate: '2026-12-01' });
const accounts = [card, chk, sav];
const today = '2026-12-20';
const fmt = (v: number) => `₡${v / 100}`;
const snap = (accountId: string, date: string, balance: number): BalanceSnapshot => ({ id: `s-${accountId}-${date}`, accountId, date, balance, source: 'manual', createdAt: 0, updatedAt: 0 });
const run = (acc = card, txs: Transaction[], gap: number, extra: { rate?: number; snapshots?: BalanceSnapshot[] } = {}) =>
  findGapCauses({ account: acc, accounts, txs, snapshots: extra.snapshots ?? [], gap, today, rate: extra.rate, fmt });

describe('gap finder', () => {
  it('points at movements dated before the account starts in the app', () => {
    const txs = [tx({ kind: 'expense', date: '2026-12-08', from: { accountId: 'card' }, amount: crc(12_000), categoryId: 'x' })];
    expect(accountBalances(accounts, txs).get('card')!.total).toBe(crc(-50_000)); // left out of the balance
    const [c] = run(card, txs, crc(-12_000));
    expect(c).toMatchObject({ kind: 'before-start', exact: true, amount: crc(-12_000) });
  });

  it('finds an earlier check-in correction that the real movement now doubles', () => {
    const txs = [
      tx({ kind: 'adjustment', date: '2026-12-12', side: { accountId: 'card' }, signedAmount: crc(-8_000), reason: 'r' }), // tagged below
      tx({ kind: 'expense', date: '2026-12-11', from: { accountId: 'card' }, amount: crc(8_000), categoryId: 'x', description: 'Pharmacy' }),
    ];
    txs[0] = { ...txs[0]!, tags: ['check-in'] };
    const clues = run(card, txs, crc(8_000), { snapshots: [snap('card', '2026-12-12', crc(-58_000))] });
    expect(clues[0]).toMatchObject({ kind: 'past-fix', exact: true });
  });

  it('flags copies, future dates, pending and flipped movements', () => {
    const a = tx({ kind: 'expense', date: '2026-12-14', from: { accountId: 'chk' }, amount: crc(5_000), categoryId: 'x', description: 'Uber' });
    const b = tx({ kind: 'expense', date: '2026-12-15', from: { accountId: 'chk' }, amount: crc(5_000), categoryId: 'x', description: 'Uber' });
    expect(run(chk, [a, b], crc(5_000))[0]).toMatchObject({ kind: 'duplicate', exact: true, txIds: [a.id, b.id] });
    const later = tx({ kind: 'expense', date: '2026-12-28', from: { accountId: 'chk' }, amount: crc(3_000), categoryId: 'x' });
    expect(run(chk, [later], crc(-3_000))[0]).toMatchObject({ kind: 'future', exact: true });
    const pay = tx({ kind: 'income', date: '2026-12-16', to: { accountId: 'chk' }, amount: crc(20_000), categoryId: 'i' });
    expect(run(chk, [pay], crc(-20_000)).map((c) => c.kind)).toContain('pending');
    expect(run(chk, [pay], crc(-40_000)).map((c) => c.kind)).toContain('flipped');
  });

  it('suggests the other account when a movement there equals the gap', () => {
    const t = tx({ kind: 'expense', date: '2026-12-15', from: { accountId: 'card' }, amount: crc(9_000), categoryId: 'x', description: 'Gas' });
    // Paid from checking at the bank, logged on the card: checking is short by 9,000 at the bank.
    expect(run(chk, [t], crc(-9_000))[0]).toMatchObject({ kind: 'other-account', accountId: 'card', exact: true });
  });

  it('separates the dollar rate from missing movements', () => {
    const t = tx({ kind: 'expense', date: '2026-12-15', from: { accountId: 'card' }, amount: crc(50_000), categoryId: 'x', fx: { currency: 'USD', amount: 10_000, rate: 50_000, rateDate: '2026-12-15', source: 'BCCR', side: 'sell' } });
    // $100 at ₡500, today ₡510: the bank owes ₡1,000 more.
    const [c] = run(card, [t], crc(-1_000), { rate: 51_000 });
    expect(c).toMatchObject({ kind: 'dollar-rate', exact: true, amount: crc(-1_000) });
  });

  it('says nothing when it matches', () => { expect(run(card, [], 0)).toEqual([]); });
});
