import { describe, expect, it } from 'vitest';
import { averageUsdFlow, dollarPosition, moveEffect, moveWords, rateTrend, usdFlowsByMonth } from './dollars';
import { flowContextFor } from './rules';
import { account, tx } from '../test/factories';

const usdAcc = (id: string, type: Parameters<typeof account>[1]) => account(id, type, 0, { currency: 'USD', name: id });

describe('dollarPosition', () => {
  const accounts = [usdAcc('chk$', 'checking'), usdAcc('inv$', 'investment'), usdAcc('sav$', 'savings'), usdAcc('card$', 'credit_card'), account('chk', 'checking')];
  const bal: Record<string, number> = { 'chk$': 500_00, 'inv$': 2_000_00, 'sav$': 300_00, 'card$': -400_00, chk: 1_000_000_00 };
  const p = dollarPosition({
    accounts, balance: (id) => bal[id] ?? 0,
    debts: [{ id: 'car', name: 'Car loan', currency: 'USD', balance: 1_500_00 }, { id: 'crc', name: 'Colón loan', currency: 'CRC', balance: 99 }],
    pending: [{ id: 'tc', name: 'Fridge', currency: 'USD', amount: 100_00 }],
  });
  it('splits holdings by kind and ignores colones', () => {
    expect(p.held.map((h) => [h.id, h.kind])).toEqual([['inv$', 'investment'], ['chk$', 'account'], ['sav$', 'fund']]);
    expect(p.heldTotal).toBe(2_800_00);
  });
  it('counts the card\'s dollar side, dollar debts and Tasa Cero in dollars as owed', () => {
    expect(p.owed.map((o) => o.kind).sort()).toEqual(['card', 'debt', 'tasa-cero']);
    expect(p.owedTotal).toBe(2_000_00);
    expect(p.net).toBe(800_00);
  });
});

describe('moveEffect / moveWords', () => {
  it('₡10 on $800 is ₡8 000', () => {
    expect(moveEffect(800_00, 10_00)).toBe(8_000_00);
  });
  it('speaks plainly about who wins', () => {
    expect(moveWords(800_00, 0).worth).toMatch(/goes up ₡10, you're ₡8,000 better off/);
    expect(moveWords(-800_00, 0).worth).toMatch(/₡8,000 worse off: you owe more dollars/);
    expect(moveWords(0, -200_00).month).toMatch(/pay out about \$200 more .* costs you ₡2,000 more a month/);
  });
});

describe('usdFlowsByMonth', () => {
  it('takes only dollar income, living costs and debt payments, by month', () => {
    const accounts = [usdAcc('u', 'checking'), usdAcc('card', 'credit_card'), account('c', 'checking')];
    const txs = [
      tx({ kind: 'income', date: '2026-11-15', to: { accountId: 'u' }, amount: 1_000_00, categoryId: 'pay', currency: 'USD' } as never),
      tx({ kind: 'expense', date: '2026-11-03', from: { accountId: 'card' }, amount: 50_00, categoryId: 'food', currency: 'USD' } as never),
      tx({ kind: 'debt_payment', date: '2026-11-10', from: { accountId: 'u' }, amount: 200_00, debtId: 'car', interestPortion: 20_00, currency: 'USD' } as never),
      tx({ kind: 'transfer', date: '2026-11-21', from: { accountId: 'u' }, to: { accountId: 'card' }, amount: 50_00, currency: 'USD' } as never),
      tx({ kind: 'expense', date: '2026-11-04', from: { accountId: 'c' }, amount: 999_00, categoryId: 'food' }),
      tx({ kind: 'expense', date: '2026-09-04', from: { accountId: 'card' }, amount: 70_00, categoryId: 'food', currency: 'USD' } as never),
    ];
    const ctx = flowContextFor({ accounts, transactions: txs, debts: [{ id: 'car', kind: 'bank' }] });
    const m = usdFlowsByMonth(txs, ctx, ['2026-11', '2026-10']);
    expect(m.get('2026-11')).toEqual({ income: 1_000_00, living: 50_00, payments: 200_00 });
    expect(m.get('2026-10')).toEqual({ income: 0, living: 0, payments: 0 });
    const a = averageUsdFlow(m);
    expect(a).toEqual({ income: 500_00, living: 25_00, payments: 100_00, net: 375_00, months: 2 });
  });
});

describe('rateTrend', () => {
  const r = (date: string, sell: number, source: 'BCCR' | 'market' = 'BCCR') => ({ id: `rate-${date}`, date, sell, buy: sell - 600, source, createdAt: 0, updatedAt: 0 });
  it('keeps the last 12 months, oldest first, with the change, low and high', () => {
    const t = rateTrend([r('2025-11-01', 52_000), r('2026-01-05', 51_000), r('2026-06-01', 49_500), r('2026-12-20', 50_500), r('2026-12-24', 50_700, 'market')], '2026-12-28');
    expect(t.points.map((p) => p.date)).toEqual(['2026-01-05', '2026-06-01', '2026-12-20', '2026-12-24']);
    expect(t.change).toBe(-300);
    expect(t.min!.date).toBe('2026-06-01');
    expect(t.max!.date).toBe('2026-01-05');
    expect(t.latest!.source).toBe('market');
  });
  it('thins long series but keeps the newest point', () => {
    const many = Array.from({ length: 300 }, (_, i) => { const d = new Date(Date.UTC(2026, 0, 1 + i)); return r(d.toISOString().slice(0, 10), 50_000 + i); });
    const t = rateTrend(many, '2026-12-28', 12, 100);
    expect(t.points.length).toBeLessThanOrEqual(101);
    expect(t.points.at(-1)!.date).toBe(many.at(-1)!.date);
  });
});
