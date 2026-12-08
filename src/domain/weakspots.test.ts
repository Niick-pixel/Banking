import { describe, expect, it } from 'vitest';
import { afterPayday, classify, normalize, weakSpots } from './weakspots';
import type { Budget, Category, Transaction } from './schemas';

const C = (id: string, name: string, group: Category['group'], discretionary = false): Category => ({ id, name, group, discretionary, sortOrder: 0, archived: false, createdAt: 0, updatedAt: 0 });
const cats = [C('food', 'Food / Dining out', 'Living'), C('groc', 'Groceries', 'Living'), C('pers', 'Personal', 'Discretionary', true), C('ccp', 'Credit card payment', 'Debt Service')];
let n = 0;
const ex = (date: string, cat: string, colones: number, description = ''): Transaction => ({ id: `t${++n}`, kind: 'expense', date, dateEstimated: false, currency: 'CRC', description, tags: [], notes: '', from: { accountId: 'chk' }, amount: colones * 100, categoryId: cat, createdAt: n, updatedAt: n });

describe('classification', () => {
  it('normalizes accents and punctuation', () => expect(normalize('Café Britt — S.J.')).toBe('cafe britt s j'));
  it('longest keyword wins, on word boundaries', () => {
    expect(classify('Uber Eats pedido', cats[0]).areaId).toBe('delivery');
    expect(classify('UBER viaje', cats[0]).areaId).toBe('rides');
    expect(classify('Barberia Don Juan', cats[2]).areaId).toBe('beauty'); // not "bar"
  });
  it('your keywords come first', () => {
    const r = classify('Tienda Lulu', cats[2], [{ keyword: 'lulu', areaId: 'clothes' }]);
    expect(r).toMatchObject({ areaId: 'clothes', custom: true });
  });
  it('falls back to the category, then the category itself', () => {
    expect(classify('', cats[1]).areaId).toBe('groceries');
    expect(classify('xyz', C('x', 'Misc thing', 'Living')).areaId).toBe('cat:x');
  });
  it('paydays are the 15th and the last day (+3 days)', () => {
    expect(['2026-11-15', '2026-11-18', '2026-11-30', '2026-12-02'].map(afterPayday)).toEqual([true, true, true, true]);
    expect(afterPayday('2026-11-10')).toBe(false);
  });
});

describe('weak spots', () => {
  // Aug–Oct: delivery ~₡15k/month; Sep? No: May–Jul normal, Aug–Oct grew. Today 2026-11-03 → window May..Oct.
  const txs: Transaction[] = [];
  for (const mk of ['2026-05', '2026-06', '2026-07']) { txs.push(ex(`${mk}-10`, 'food', 15000, 'Uber Eats')); txs.push(ex(`${mk}-12`, 'groc', 80000, 'Walmart')); }
  for (const mk of ['2026-08', '2026-09', '2026-10']) {
    for (const d of ['15', '16', '17', '30', '28', '05']) txs.push(ex(`${mk}-${d}`, 'food', 9000, 'Uber Eats'));
    txs.push(ex(`${mk}-12`, 'groc', 84000, 'Walmart'));
  }
  txs.push(ex('2026-10-20', 'ccp', 500000, 'Card payment')); // debt service: not consumption
  const r = weakSpots({ transactions: txs, categories: cats, budgets: [], today: '2026-11-03' });

  it('flags the area that grew, with its reasons', () => {
    const d = r.areas.find((a) => a.areaId === 'delivery')!;
    expect(d.level).toBe('weak');
    expect(d.normal).toBe(1_500_000);
    expect(d.recent).toBe(5_400_000);
    expect(d.excess).toBe(3_900_000);
    expect(d.reasons.map((x) => x.rule)).toEqual(expect.arrayContaining(['excess', 'growth', 'impulse', 'share']));
    expect(r.areas[0]!.areaId).toBe('delivery');
  });
  it('a small rise in an essential area is not a weak spot', () => {
    expect(r.areas.find((a) => a.areaId === 'groceries')!.level).toBe('ok');
  });
  it('ignores debt payments and the current month before day 7', () => {
    expect(r.areas.some((a) => a.categoryIds.includes('ccp'))).toBe(false);
    expect(r.current).toBeUndefined();
  });
  it('uses the category budget as the target when there is one', () => {
    const budgets: Budget[] = [{ id: 'b', categoryId: 'food', month: '*', amount: 2_000_000, currency: 'CRC', rollover: false, createdAt: 0, updatedAt: 0 } as Budget];
    const d = weakSpots({ transactions: txs, categories: cats, budgets, today: '2026-11-03' }).areas.find((a) => a.areaId === 'delivery')!;
    expect([d.targetFrom, d.target, d.excess, d.saveYear]).toEqual(['budget', 2_000_000, 3_400_000, 40_800_000]);
  });
  it('lists descriptions that fell to "Other" so you can assign them', () => {
    const r2 = weakSpots({ transactions: [...txs, ex('2026-10-03', 'pers', 30000, 'Tienda Lulu')], categories: cats, budgets: [], today: '2026-11-03' });
    expect(r2.unclassified[0]!.name).toBe('Tienda Lulu');
  });
});

describe('card stacking', () => {
  it('splits card spending by size, compares with payments and the real limit', async () => {
    const { cardStack } = await import('./cardstack');
    const acc = [{ id: 'card', type: 'credit_card' }, { id: 'chk', type: 'checking' }] as never;
    const card = (d: string, colones: number, extra: Partial<Transaction> = {}): Transaction => ({ ...ex(d, 'food', colones), from: { accountId: 'card' }, ...extra } as Transaction);
    const pay = (d: string, colones: number): Transaction => ({ id: `p${++n}`, kind: 'transfer', date: d, dateEstimated: false, currency: 'CRC', description: '', tags: [], notes: '', from: { accountId: 'chk' }, to: { accountId: 'card' }, amount: colones * 100, createdAt: 0, updatedAt: 0 });
    const txs = [card('2026-10-02', 3000), card('2026-10-03', 4000), card('2026-10-10', 12000), card('2026-10-20', 60000), pay('2026-10-28', 50000), ex('2026-10-05', 'groc', 100000)];
    const flows = new Map([['2026-10', { income: 20_000_000, expenses: 17_900_000, saved: 0 }]]);
    const r = cardStack({ transactions: txs, accounts: acc, today: '2026-11-02', months: 1, flows });
    const oct = r.months[0]!;
    expect([oct.small, oct.medium, oct.big, oct.spent, oct.paid, oct.stacked, oct.smallCount]).toEqual([700_000, 1_200_000, 6_000_000, 7_900_000, 5_000_000, 2_900_000, 2]);
    expect(r.realLimit).toBe(20_000_000 - 10_000_000);
    expect(r.cardShare).toBeCloseTo(79 / 179, 5);
  });
});

describe('things you did not need', () => {
  it('adds up items flagged "didn\'t need it" per month and lists the top ones', () => {
    const t = (date: string, splits: { categoryId: string; amount: number; note?: string; unneeded?: boolean }[]): Transaction => ({ ...ex(date, 'groc', 0), amount: splits.reduce((s, x) => s + x.amount, 0), categoryId: undefined, splits } as Transaction);
    const txs = [
      t('2026-10-05', [{ categoryId: 'groc', amount: 3_000_000 }, { categoryId: 'pers', amount: 250_000, note: 'Candies', unneeded: true }]),
      t('2026-10-20', [{ categoryId: 'groc', amount: 2_000_000 }, { categoryId: 'pers', amount: 300_000, note: 'candies', unneeded: true }, { categoryId: 'pers', amount: 800_000, note: 'Energy drinks', unneeded: true }]),
      t('2026-11-12', [{ categoryId: 'groc', amount: 1_000_000 }, { categoryId: 'pers', amount: 100_000, note: 'Chips', unneeded: true }]),
    ];
    const r = weakSpots({ transactions: txs, categories: cats, budgets: [], today: '2026-11-12' });
    expect(r.unneeded.months.at(-1)).toEqual({ month: '2026-10', amount: 1_350_000 });
    expect(r.unneeded.thisMonth).toBe(100_000);
    expect(r.unneeded.top.map((x) => [x.name, x.amount, x.count])).toEqual([['Energy drinks', 800_000, 1], ['Candies', 550_000, 2]]);
    // An item is classified by its own name, not the receipt's description.
    expect(r.areas.find((a) => a.areaId === 'groceries')).toBeDefined();
  });
});
