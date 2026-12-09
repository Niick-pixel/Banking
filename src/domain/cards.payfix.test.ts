import { describe, expect, it } from 'vitest';
import { asCardPayment, misloggedCardPayments } from './cards';
import { accountBalances, monthlyFlows } from './ledger';
const balances = (txs: Transaction[]) => new Map([...accountBalances(accounts, txs)].map(([k, v]) => [k, v.total]));
import type { Account, Category, Transaction } from './schemas';

const acc = (id: string, type: Account['type']): Account => ({ id, name: id, type, currency: 'CRC', archived: false, openingBalance: 0, openingDate: '2026-01-01', createdAt: 0, updatedAt: 0 } as unknown as Account);
const accounts = [acc('chk', 'checking'), acc('visa', 'credit_card')];
const categories = [
  { id: 'pay', name: 'Credit card payment', group: 'Debt Service', archived: false },
  { id: 'food', name: 'Groceries', group: 'Living', archived: false },
] as unknown as Category[];
const exp = (id: string, from: string, cat: string, amount: number, extra: Partial<Transaction> = {}) => ({
  id, kind: 'expense', date: '2026-12-09', dateEstimated: false, currency: 'CRC', description: '', tags: [] as string[], notes: '',
  from: { accountId: from }, amount, categoryId: cat, createdAt: 0, updatedAt: 0, ...extra,
}) as Transaction;

describe('card payments logged as expenses', () => {
  const buy = exp('b', 'visa', 'food', 100_00);
  const paidOnCard = exp('p1', 'visa', 'pay', 60_00);
  const paidFromChk = exp('p2', 'chk', 'pay', 30_00);
  const fee = exp('f', 'visa', 'pay', 5_00, { tags: ['card-charge'] } as Partial<Transaction>);

  it('finds them, on the card or from checking, and skips confirmed fees and normal spending', () => {
    const found = misloggedCardPayments([buy, paidOnCard, paidFromChk, fee], accounts, categories);
    expect(found.map((f) => [f.tx.id, f.onCard])).toEqual([['p1', true], ['p2', false]]);
    expect(found[0]!.cardId).toBe('visa');
  });

  it('as an expense on the card the debt goes UP; as a payment it goes down', () => {
    const before = balances([buy, paidOnCard]).get('visa') ?? 0;
    expect(before).toBe(-160_00);
    const fixed = asCardPayment(paidOnCard as Extract<Transaction, { kind: 'expense' }>, 'chk', 'visa');
    expect(fixed.kind).toBe('transfer');
    expect(fixed.id).toBe('p1');
    expect(fixed.tags).toContain('card-payment');
    expect(balances([buy, fixed]).get('visa')).toBe(-40_00);
    expect(balances([buy, fixed]).get('chk')).toBe(-60_00);
  });

  it('a payment stays on its budget line but is not spending twice', () => {
    const fixed = asCardPayment(paidOnCard as Extract<Transaction, { kind: 'expense' }>, 'chk', 'visa');
    const f = monthlyFlows([buy, fixed], { accountType: (id) => accounts.find((a) => a.id === id)?.type }).get('2026-12')!;
    expect(f.expenses).toBe(100_00);
    expect(f.cardPaid).toBe(60_00);
    expect(f.byCategory.get('pay')).toBe(60_00);
  });
});
