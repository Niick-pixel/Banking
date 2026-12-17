import { describe, expect, it } from 'vitest';
import { accountBalances, debtStatus, monthlyFlows, potsByMonth, type FlowContext } from './ledger';
import { lendingStatus } from './lending';
import { productMath, parseMarginRange } from './inventory';
import { TransactionSchema, type Lending, type Transaction } from './schemas';
import { account, crc, debt, tx } from '../test/factories';

// I owe her ₡400,000; I lent her ₡30,000. We agree she pays me by me owing her less.
const checking = account('chk', 'checking', crc(500_000));
const rec = account('rec', 'receivable');
const accounts = [checking, rec];
const gf = debt('gf', crc(400_000));
const ctx: FlowContext = { accountType: (id) => accounts.find((a) => a.id === id)?.type, debtKind: (id) => (id === 'gf' ? 'family' : undefined) };
const loan: Lending = { id: 'l1', person: 'Ana', description: '', currency: 'CRC', lentOn: '2026-11-25', status: 'open', notes: '', createdAt: 0, updatedAt: 0 };
const lend = { ...tx({ kind: 'transfer', date: '2026-11-25', from: { accountId: 'chk' }, to: { accountId: 'rec' }, amount: crc(30_000) }), lendingId: 'l1' } as Transaction;
const settle = { ...tx({ kind: 'debt_payment', date: '2026-12-10', from: { accountId: 'rec' }, amount: crc(30_000), debtId: 'gf', categoryId: 'loan', interestPortion: 0 }), lendingId: 'l1', tags: ['lending', 'settled'] } as Transaction;

describe('settling a loan against a debt', () => {
  it('is a valid movement', () => expect(TransactionSchema.safeParse(settle).success).toBe(true));
  it('closes what she owes me and lowers what I owe her by the same amount', () => {
    expect(lendingStatus(loan, [lend, settle], 'rec', '2026-12-17').owed).toBe(0);
    expect(debtStatus(gf, [lend, settle]).balance).toBe(crc(370_000));
    expect(accountBalances(accounts, [lend, settle]).get('rec')!.total).toBe(0);
    expect(accountBalances(accounts, [lend, settle]).get('chk')!.total).toBe(crc(470_000));
  });
  it('moves no money: no spending, no change to free cash', () => {
    const f = monthlyFlows([settle], ctx).get('2026-12')!;
    expect(f.expenses).toBe(0);
    expect(f.freeCash).toBe(0);
    expect(f.peoplePaid).toBe(crc(30_000));
    expect(f.byCategory.get('loan')).toBeUndefined();
  });
});

describe('funds month by month', () => {
  const pots = [{ id: 'hers', owner: 'hers' as const }, { id: 'mine', owner: 'mine' as const }];
  const into = (date: string, amount: number) => tx({ kind: 'savings', direction: 'deposit', date, from: { accountId: 'chk' }, to: { accountId: 'sav', potId: 'hers' }, amount: crc(amount), categoryId: 'sv' });
  const out = (date: string, amount: number) => tx({ kind: 'debt_payment', date, from: { accountId: 'sav', potId: 'hers' }, amount: crc(amount), debtId: 'gf', categoryId: 'loan', interestPortion: 0 });
  it('shows what the fund held at the end of each month, not the change', () => {
    const m = potsByMonth(pots, [into('2026-11-15', 90_000), into('2026-12-01', 40_000), into('2026-12-15', 60_000), out('2026-12-20', 100_000)], 2026);
    const dec = m[11]!;
    expect(dec.byOwner.hers).toBe(0); // in = out this month…
    expect(dec.held.hers).toBe(crc(90_000)); // …but the fund still holds ₡90,000
    expect([dec.added.hers, dec.taken.hers]).toEqual([crc(100_000), crc(100_000)]);
    expect(m[10]!.held.hers).toBe(crc(90_000));
  });
});

describe('per-product margins', () => {
  it('reads "20-35", "25" and blank', () => {
    expect(parseMarginRange('20-35')).toEqual({ min: 0.2, max: 0.35 });
    expect(parseMarginRange('35–20%')).toEqual({ min: 0.2, max: 0.35 });
    expect(parseMarginRange('25')).toEqual({ min: 0.25, max: 0.25 });
    expect(parseMarginRange('')).toBeUndefined();
    expect(parseMarginRange('150')).toBe('invalid');
  });
  it("uses the product's own range over the store's", () => {
    const p = { unitCost: crc(8_000), shipping: crc(2_000), price: crc(15_000) };
    expect(productMath(p, { min: 0.2, max: 0.5 }).minPrice).toBe(crc(12_500));
    expect(productMath({ ...p, marginMin: 0.5, marginMax: 0.6 }, { min: 0.2, max: 0.5 }).minPrice).toBe(crc(20_000));
  });
});
