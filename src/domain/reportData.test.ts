import { describe, expect, it } from 'vitest';
import { monthlyFlows } from './ledger';
import { flowContextFor, ruleContextOf } from './rules';
import { placeKey, topPlaces, trend, vsNormal, whenYouSpend, yearToDate } from './reportData';
import { account, crc, tx } from '../test/factories';

const checking = account('checking', 'checking', crc(2_000_000));
const savings = account('savings', 'goal_savings', 0);
const accounts = [checking, savings];
const C = { accountId: 'checking' };
const spend = (id: string, date: string, amount: number, categoryId: string, description = '') =>
  tx({ id, kind: 'expense', date, from: C, amount: crc(amount), categoryId, description });
const txs = [
  tx({ id: 's9', kind: 'income', date: '2026-09-15', to: C, amount: crc(800_000), categoryId: 'salary' }),
  tx({ id: 's10', kind: 'income', date: '2026-10-15', to: C, amount: crc(800_000), categoryId: 'salary' }),
  tx({ id: 's11', kind: 'income', date: '2026-11-15', to: C, amount: crc(800_000), categoryId: 'salary' }),
  tx({ id: 'sv', kind: 'savings', date: '2026-11-16', from: C, to: { accountId: 'savings' }, amount: crc(100_000), direction: 'deposit', categoryId: 'sav' }),
  spend('a', '2026-09-05', 30_000, 'food', 'Walmart Escazu'),
  spend('b', '2026-10-06', 30_000, 'food', 'WALMART'),
  spend('c', '2026-11-07', 90_000, 'food', 'walmart'), // Saturday
  spend('d', '2026-11-20', 10_000, 'fun', 'Cinema'),
  spend('e', '2025-11-10', 50_000, 'food', 'Walmart'),
];
const fctx = flowContextFor({ accounts, debts: [], transactions: txs });
const flows = monthlyFlows(txs, fctx);
const rctx = ruleContextOf(fctx);
const base = (t: (typeof txs)[number]) => ('amount' in t ? t.amount : 0);

describe('Reports: the long view', () => {
  it('trend lists months oldest first and drops empty months before tracking', () => {
    const t = trend(flows, '2026-11', 6);
    expect(t.map((p) => p.month)).toEqual(['2026-09', '2026-10', '2026-11']);
    expect(t.at(-1)!.living).toBe(crc(100_000));
    expect(t.at(-1)!.saved).toBe(crc(100_000));
  });
  it('year to date adds January..this month and compares with last year', () => {
    const y = yearToDate(flows, '2026-11');
    expect(y.now.income).toBe(crc(2_400_000));
    expect(y.now.living).toBe(crc(160_000));
    expect(y.lastYear?.living).toBe(crc(50_000));
  });
  it('each category is compared with its own 3-month average', () => {
    const rows = vsNormal(flows, '2026-11', (id) => id === 'food' || id === 'fun');
    const food = rows.find((r) => r.categoryId === 'food')!;
    expect(food.avg).toBe(crc(30_000)); // Sep and Oct only: months with data
    expect(food.delta).toBe(crc(60_000));
    expect(rows[0]!.categoryId).toBe('food');
  });
  it('places group spellings of the same shop', () => {
    expect(placeKey('Walmart Escazú')).toBe(placeKey('walmart escazu'));
    const p = topPlaces(txs, rctx, base, '2026-09-01', '2026-11-30');
    expect(p[0]!.count).toBe(2); // "WALMART" and "walmart" (Escazu is its own place)
    expect(p.find((x) => x.name === 'Cinema')?.total).toBe(crc(10_000));
  });
  it('habits split by weekday and half of the month', () => {
    const h = whenYouSpend(txs, rctx, base, '2026-11-01', '2026-11-30');
    expect(h.weekday[5]).toBe(crc(90_000)); // Saturday
    expect(h.firstHalf).toBe(crc(90_000));
    expect(h.secondHalf).toBe(crc(10_000));
  });
});
