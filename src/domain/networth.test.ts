import { describe, expect, it } from 'vitest';
import { balanceSheet, emergencyFund, liquidSeries, netWorthSeries } from './networth';
import { account, crc, debt, tx } from '../test/factories';
import type { Pot } from './schemas';

// Fictional: a colón checking account and a dollar savings account ($1,000.00), a dollar loan ($200.00).
const toCRC = (amount: number, currency: string) => (currency === 'USD' ? Math.round((amount * 50_000) / 100) : amount); // ₡500 per $
const accounts = [
  account('chk', 'checking', crc(300_000), { openingDate: '2026-09-01' }),
  account('usd', 'goal_savings', 100_000, { openingDate: '2026-09-01', currency: 'USD' }),
];
const loan = debt('bank', 20_000, { kind: 'bank', currency: 'USD', startDate: '2026-09-01' });
const base = { accounts, snapshots: [], transactions: [], debts: [loan], installments: [] };

describe('net worth in two currencies', () => {
  it('converts dollar accounts and debts before adding them (rows stay in their own currency)', () => {
    const b = balanceSheet({ ...base, toCRC }, 2026, 10, '2026-11-14')!;
    expect(b.accounts.find((a) => a.accountId === 'usd')!.balance).toBe(100_000);
    expect(b.assets).toBe(crc(300_000) + crc(500_000));
    expect(b.liabilities).toBe(crc(100_000));
    expect(b.netWorth).toBe(crc(700_000));
  });
  it('without a converter, dollars are left out instead of added as céntimos', () => {
    const b = balanceSheet(base, 2026, 10, '2026-11-14')!;
    expect(b.assets).toBe(crc(300_000));
    expect(b.liabilities).toBe(0);
  });
  it('emergency fund converts liquid dollars and her dollar fund', () => {
    const pots: Pot[] = [{ id: 'h', accountId: 'usd', name: 'Hers', owner: 'hers', purpose: '', archived: false, createdAt: 0, updatedAt: 0 } as Pot];
    const b = balanceSheet({ ...base, toCRC }, 2026, 10, '2026-11-14')!;
    const ef = emergencyFund(b, accounts, pots, new Map([['h', 20_000]]), crc(100_000), toCRC); // her $200 = ₡100k
    expect(ef.earmarkedExcluded).toBe(crc(100_000));
    expect(ef.liquid).toBe(crc(300_000 + 500_000 - 100_000));
    expect(ef.liquidMonths).toBe(7);
  });
  it('the "Available now" series is on the same basis as ef.liquid, month by month', () => {
    const pots: Pot[] = [{ id: 'h', accountId: 'usd', name: 'Hers', owner: 'hers', purpose: '', archived: false, createdAt: 0, updatedAt: 0 } as Pot];
    const txs = [
      tx({ kind: 'savings', date: '2026-10-10', direction: 'deposit', from: { accountId: 'usd' }, to: { accountId: 'usd', potId: 'h' }, amount: 20_000, categoryId: 's' }),
      tx({ kind: 'expense', date: '2026-11-03', from: { accountId: 'chk' }, amount: crc(50_000), categoryId: 'g' }),
    ].map((t) => (t.kind === 'savings' ? { ...t, currency: 'USD' as const } : t));
    const inp = { ...base, transactions: txs, toCRC };
    const sheets = netWorthSeries(inp, 2026, '2026-11-14');
    const series = liquidSeries(sheets, accounts, pots, txs, '2026-11-14', toCRC);
    expect(sheets.map((s) => s.month)).toEqual(['2026-09', '2026-10', '2026-11']);
    expect(series).toEqual([crc(800_000), crc(700_000), crc(650_000)]);
    const potNow = new Map([['h', 20_000]]);
    expect(series.at(-1)).toBe(emergencyFund(sheets.at(-1)!, accounts, pots, potNow, 0, toCRC).liquid);
  });
});
