import { describe, expect, it } from 'vitest';
import { accountBalances, monthlyFlows, type FlowContext } from './ledger';
import { activityMonth } from './views';
import { classify, isRefund } from './rules';
import { TransactionSchema, type Transaction } from './schemas';
import { account, crc, tx } from '../test/factories';

// A purchase on a card, then the shop refunds part of it to the same card.
const card = account('card', 'credit_card');
const checking = account('checking', 'checking', crc(500_000));
const accounts = [card, checking];
const ctx: FlowContext = { accountType: (id) => accounts.find((a) => a.id === id)?.type };
const rctx = { account: (id: string) => accounts.find((a) => a.id === id), debt: () => undefined };
const buy = tx({ kind: 'expense', date: '2026-12-02', from: { accountId: 'card' }, amount: crc(60_000), categoryId: 'shopping', description: 'Online order' });
const refund = { ...tx({ kind: 'income', date: '2026-12-09', to: { accountId: 'card' }, amount: crc(25_000), categoryId: 'shopping', description: 'Online order refund' }), tags: ['refund'] } as Transaction;

describe('refunds', () => {
  it('is a valid movement and reads as a refund, never as income', () => {
    expect(TransactionSchema.safeParse(refund).success).toBe(true);
    expect(isRefund(refund)).toBe(true);
    expect(classify(refund, rctx)).toBe('refund');
  });
  it('lowers what you owe on the card', () => {
    expect(accountBalances(accounts, [buy]).get('card')!.total).toBe(-crc(60_000));
    expect(accountBalances(accounts, [buy, refund]).get('card')!.total).toBe(-crc(35_000));
  });
  it('takes it off spending in that category and adds nothing to income', () => {
    const f = monthlyFlows([buy, refund], ctx).get('2026-12')!;
    expect(f.income).toBe(0);
    expect(f.expenses).toBe(crc(35_000));
    expect(f.byCategory.get('shopping')).toBe(crc(35_000));
  });
  it('shows in Activity inside its category as a minus', () => {
    const am = activityMonth([buy, refund], rctx, new Map(), (t) => ('amount' in t ? t.amount : 0));
    expect(am.income).toHaveLength(0);
    expect(am.living[0]!.categoryId).toBe('shopping');
    expect(am.living[0]!.total).toBe(crc(35_000));
    expect(am.livingTotal).toBe(crc(35_000));
  });
  it('to a debit account: the money comes back to it', () => {
    const r = { ...refund, to: { accountId: 'checking' } } as Transaction;
    expect(accountBalances(accounts, [r]).get('checking')!.total).toBe(crc(525_000));
  });
});
