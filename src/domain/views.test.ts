import { describe, expect, it } from 'vitest';
import { balancesNow } from './ledger';
import { cardDebtSplit, flowContextFor, ruleContextOf } from './rules';
import { activityMonth, whereIsMyMoney } from './views';
import { account, crc, debt, tx } from '../test/factories';
import type { Pot } from './schemas';

const checking = account('checking', 'checking', crc(1_000_000));
const visa = account('visa', 'credit_card', -crc(300_000), { cardDueDay: 21, openingDate: '2026-10-01' });
const savings = account('savings', 'goal_savings', crc(0));
const accounts = [checking, visa, savings];
const her = debt('her', crc(400_000), { kind: 'family' });
const C = { accountId: 'checking' }, V = { accountId: 'visa' };
const pots: Pot[] = [
  { id: 'hers', accountId: 'savings', name: 'Hers', owner: 'hers', purpose: '', archived: false, createdAt: 0, updatedAt: 0 },
  { id: 'trip', accountId: 'savings', name: 'Trip', owner: 'mine', purpose: '', archived: false, createdAt: 0, updatedAt: 0 },
];

describe('Activity: a purchase split over categories', () => {
  it('each category group carries only its part, and the parts add up to the purchase', () => {
    const t = tx({ id: 'ps', kind: 'expense', date: '2026-12-06', from: V, amount: crc(88_373), categoryId: 'groc',
      splits: [{ categoryId: 'subs', amount: crc(20_035) }, { categoryId: 'junk', amount: crc(8_695) }] });
    const ctx = flowContextFor({ accounts, debts: [], transactions: [t] });
    const a = activityMonth([t], ruleContextOf(ctx), new Map(), (x) => (x.kind === 'adjustment' ? x.signedAmount : x.amount));
    const part = (c: string) => a.living.find((g) => g.categoryId === c)!.parts.get('ps');
    expect(part('groc')).toBe(crc(59_643));
    expect(part('subs')).toBe(crc(20_035));
    expect(part('junk')).toBe(crc(8_695));
    expect(a.livingTotal).toBe(crc(88_373));
  });
});

describe('Activity: two columns', () => {
  const txs = [
    tx({ id: 'food', kind: 'expense', date: '2026-11-03', from: V, amount: crc(20_000), categoryId: 'food' }),
    tx({ id: 'gas', kind: 'expense', date: '2026-11-04', from: C, amount: crc(15_000), categoryId: 'gas' }),
    tx({ id: 'pay', kind: 'transfer', date: '2026-11-10', from: C, to: V, amount: crc(100_000) }),
    tx({ id: 'herpay', kind: 'debt_payment', date: '2026-11-12', from: C, amount: crc(50_000), debtId: 'her', categoryId: 'x', interestPortion: 0 }),
    tx({ id: 'sal', kind: 'income', date: '2026-11-15', to: C, amount: crc(800_000), categoryId: 'salary' }),
  ];
  const ctx = flowContextFor({ accounts, debts: [her], transactions: txs });
  const split = cardDebtSplit(accounts, txs).byTx;
  const a = activityMonth(txs, ruleContextOf(ctx), split, (t) => (t.kind === 'adjustment' ? t.signedAmount : t.amount));
  it('living costs hold only purchases, grouped by category', () => {
    expect(a.living.map((g) => g.categoryId)).toEqual(['food', 'gas']);
    expect(a.livingTotal).toBe(crc(35_000));
  });
  it('card and her payments are money moves; the old-debt part is shown', () => {
    expect(a.moves.map((m) => m.type)).toEqual(['card_payment', 'person']);
    expect(a.moves[0]!.old).toBe(crc(100_000)); // all of it paid the ₡300k owed before tracking
    expect(a.income.map((m) => m.tx.id)).toEqual(['sal']);
  });
});

describe('cards today', () => {
  it('splits what is owed into old debt and purchases not yet due', () => {
    const txs = [
      tx({ id: 'buy', kind: 'expense', date: '2026-11-05', from: V, amount: crc(40_000), categoryId: 'food' }),
      tx({ id: 'pay', kind: 'transfer', date: '2026-11-10', from: C, to: V, amount: crc(100_000) }),
    ];
    const now = cardDebtSplit(accounts, txs, '2026-11-30').now.get('visa')!;
    expect(now.owed).toBe(crc(240_000));
    expect(now.old).toBe(crc(200_000));
    expect(now.recent).toBe(crc(40_000));
    expect(now.nextDue).toEqual({ date: '2026-12-21', amount: crc(40_000) });
  });
});

describe('where is my money', () => {
  it('mine / hers / set aside', () => {
    const txs = [
      tx({ kind: 'savings', direction: 'deposit', date: '2026-11-01', from: C, to: { accountId: 'savings', potId: 'hers' }, amount: crc(50_000), categoryId: 's' }),
      tx({ kind: 'savings', direction: 'deposit', date: '2026-11-01', from: C, to: { accountId: 'savings', potId: 'trip' }, amount: crc(30_000), categoryId: 's' }),
    ];
    const w = whereIsMyMoney(accounts, pots, balancesNow(accounts, txs, '2026-11-30'), (x) => x);
    expect(w.total).toEqual({ mine: crc(920_000), hers: crc(50_000), setAside: crc(30_000) });
    expect(w.accounts.some((r) => r.account.id === 'visa')).toBe(false);
  });
});
