import { describe, expect, it } from 'vitest';
import { imbalance, postingsOf, trialBalance, type JournalContext } from './journal';
import { monthlyFlows } from './ledger';
import { computeTracker } from './tracker';
import { account, crc, debt, tx } from '../test/factories';

const accounts = [account('checking', 'checking'), account('savings', 'goal_savings'), account('card', 'credit_card'), account('usd', 'checking')];
const ctx: JournalContext = { accountType: (id) => accounts.find((a) => a.id === id)?.type };
const C = { accountId: 'checking' };
const S = { accountId: 'savings', potId: 'hers' };
const K = { accountId: 'card' };

const all = [
  tx({ kind: 'income', date: '2026-12-01', to: C, amount: crc(600_000), categoryId: 'salary' }),
  tx({ kind: 'expense', date: '2026-12-02', from: K, amount: crc(20_000), categoryId: 'food' }),
  { ...tx({ kind: 'expense', date: '2026-12-03', from: C, amount: crc(5_000), categoryId: 'stock' }), tags: ['investment'] },
  { ...tx({ kind: 'transfer', date: '2026-12-04', from: C, to: K, amount: crc(20_000), categoryId: 'cc-pay' }), tags: ['card-payment'] },
  tx({ kind: 'savings', direction: 'deposit', date: '2026-12-05', from: C, to: S, amount: crc(90_000), categoryId: 'sav-hers' }),
  tx({ kind: 'debt_payment', date: '2026-12-06', from: C, amount: crc(100_000), debtId: 'gf', categoryId: 'loan-gf', interestPortion: crc(1_000) }),
  tx({ kind: 'debt_payment', date: '2026-12-07', from: S, amount: crc(50_000), debtId: 'gf', categoryId: 'loan-gf', interestPortion: 0 }),
  tx({ kind: 'transfer', date: '2026-12-08', from: C, to: { accountId: 'usd' }, amount: crc(52_000), toAmount: 10_000, toCurrency: 'USD' } as never),
  tx({ kind: 'adjustment', date: '2026-12-09', side: C, amount: crc(3_000), signedAmount: -crc(3_000), reason: 'count' } as never),
];

describe('double-entry journal', () => {
  it('every kind of movement balances to zero in each currency', () => {
    for (const t of all) expect({ id: t.kind, off: imbalance(postingsOf(t, ctx)) }).toEqual({ id: t.kind, off: {} });
  });

  it('a credit card is a liability, everything else of yours is an asset', () => {
    const [charge] = postingsOf(all[1]!, ctx);
    expect(charge).toMatchObject({ book: 'liability', key: 'acct:card', amount: -crc(20_000) });
    expect(postingsOf(all[0]!, ctx)[0]).toMatchObject({ book: 'asset', key: 'acct:checking' });
  });

  it('paying back a loan lowers the debt; only interest is an expense', () => {
    const ps = postingsOf(all[5]!, ctx);
    expect(ps.find((p) => p.key === 'debt:gf')!.amount).toBe(crc(99_000));
    expect(ps.find((p) => p.book === 'expense')!.amount).toBe(crc(1_000));
  });

  it('trial balance: the whole book sums to zero, and the card is paid off', () => {
    const tb = trialBalance(all.slice(0, 7), ctx);
    expect([...tb.values()].reduce((s, e) => s + e.balance, 0)).toBe(0);
    expect(tb.get('acct:card')!.balance).toBe(0);
  });
});

describe('the ₡100k sent to pay her back', () => {
  const pay = tx({ kind: 'debt_payment', date: '2026-12-06', from: C, amount: crc(100_000), debtId: 'gf', categoryId: 'loan-gf', interestPortion: 0 });
  const f = monthlyFlows([pay], ctx).get('2026-12')!;

  it('is not spending', () => { expect(f.expenses).toBe(0); });
  it('is debt paid down, and it still leaves your free cash', () => {
    expect(f.loanPaid).toBe(crc(100_000));
    expect(f.freeCash).toBe(-crc(100_000));
  });
  it('shows under its loan row on the Budget page but not in Total spending', () => {
    const cats = [{ id: 'loan-gf', name: 'Loan repayment - Girlfriend', group: 'Debt Service' as const, archived: false }];
    const t = computeTracker(2026, [pay], cats as never, [], ctx);
    expect(t.expenses[11]).toBe(0);
    expect(t.loanPaid[11]).toBe(crc(100_000));
    expect(t.sections.find((s) => s.group === 'Debt Service')!.subtotal.months[11]).toBe(crc(100_000));
  });
});

describe('card purchases are spent once', () => {
  const f = monthlyFlows([all[1]!, all[3]!], ctx).get('2026-12')!;
  it('the purchase is spending, the card payment is not', () => {
    expect(f.expenses).toBe(crc(20_000));
    expect(f.cardPaid).toBe(crc(20_000));
    expect(f.freeCash).toBe(-crc(20_000));
  });
});

void debt;
