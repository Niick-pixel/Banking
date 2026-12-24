import { describe, expect, it } from 'vitest';
import { buildContext } from './context';
import { crcK, ex, input } from './fixtures';
import { monthlyFlows } from '../domain/ledger';
import { flowContextFor } from '../domain/rules';
import type { ExchangeRate, Transaction } from '../domain/schemas';

// Fictional household: one split purchase, one dollar purchase, one refund, this month and last month.
const rates: ExchangeRate[] = [{ id: 'r1', date: '2026-09-01', buy: 50_000, sell: 51_000, source: 'manual', createdAt: 0, updatedAt: 0 } as ExchangeRate];
const split = (date: string): Transaction => ({ ...ex(date, 'groc', 30_000, 'Market run'), categoryId: undefined, splits: [{ categoryId: 'groc', amount: crcK(20_000) }, { categoryId: 'pers', amount: crcK(10_000) }] }) as Transaction;
const usd = (date: string): Transaction => ({ ...ex(date, 'food', 0, 'Online dinner'), currency: 'USD', amount: 2_000 }) as Transaction; // $20.00
const refund = (date: string): Transaction => ({ ...ex(date, 'groc', 0), kind: 'income', to: { accountId: 'chk' }, from: undefined, amount: crcK(5_000), categoryId: 'groc', tags: ['refund'], description: 'Returned item' }) as unknown as Transaction;

const months = ['2026-09', '2026-10'];
const txs = months.flatMap((m) => [split(`${m}-05`), usd(`${m}-06`), refund(`${m}-07`)]);
const inp = { ...input(txs, '2026-10-20'), rates };

describe('coach spending matches the ledger living costs', () => {
  const ctx = buildContext(inp);
  const ledger = monthlyFlows(txs, flowContextFor({ accounts: inp.accounts, categories: inp.categories, rates, transactions: txs })).get('2026-10')!;

  it('counts each split, converts dollars and nets refunds, this month', () => {
    expect(ctx.spent.get('groc')).toBe(crcK(20_000 - 5_000));
    expect(ctx.spent.get('pers')).toBe(crcK(10_000));
    expect(ctx.spent.get('food')).toBe(Math.round((2_000 * 51_000) / 100)); // $20 at ₡510
    for (const id of ['groc', 'pers', 'food']) expect(ctx.spent.get(id)).toBe(ledger.livingByCategory.get(id));
  });
  it('baselines are built on the same basis (last month)', () => {
    expect(ctx.baselines.get('groc')?.median).toBe(crcK(15_000));
    expect(ctx.baselines.get('pers')?.median).toBe(crcK(10_000));
    expect(ctx.baselines.get('food')?.median).toBe(Math.round((2_000 * 51_000) / 100));
  });
  it('leaves dollars out while no rate is known', () => {
    expect(buildContext(input(txs, '2026-10-20')).spent.get('food')).toBeUndefined();
  });
});
