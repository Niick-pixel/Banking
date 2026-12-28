import { describe, expect, it } from 'vitest';
import { buildPriceBook, itemKey, searchItems } from './pricebook';
import type { Transaction } from './schemas';

const base = { dateEstimated: false, currency: 'CRC' as const, tags: [], notes: '', createdAt: 0, updatedAt: 0 };
type Item = [string, number];
const buy = (id: string, date: string, shop: string, items: Item[], rest = 0, currency: 'CRC' | 'USD' = 'CRC'): Transaction => {
  const splits = [...items.map(([note, amount]) => ({ categoryId: 'c-food', amount, note })), ...(rest ? [{ categoryId: 'c-food', amount: rest }] : [])];
  return { ...base, currency, id, date, kind: 'expense', from: { accountId: 'chk' }, amount: splits.reduce((s, x) => s + x.amount, 0), splits, description: shop } as Transaction;
};
const toCRC = (a: number, c: string) => (c === 'USD' ? a * 500 : a);

const txs: Transaction[] = [
  buy('a', '2026-09-02', 'Super Ficticio', [['Café molido', 3_200_00], ['Leche', 900_00]], 5_000_00),
  buy('b', '2026-10-01', 'Mercado Demo', [['cafe molido', 2_900_00], ['Huevos 30', 4_100_00]]),
  buy('c', '2026-11-05', 'SUPER FICTICIO', [['CAFÉ  MOLIDO', 3_400_00], ['leche', 950_00]]),
  buy('d', '2026-12-03', 'Super Ficticio', [['Café molido.', 3_600_00]]),
  // a plain purchase, not itemised
  { ...base, id: 'e', date: '2026-12-04', kind: 'expense', from: { accountId: 'chk' }, amount: 10_000_00, categoryId: 'c-food', description: 'Super Ficticio' } as Transaction,
  buy('f', '2026-12-10', 'Tienda USA', [['Batteries', 8_00]], 0, 'USD'),
];

describe('price book', () => {
  const book = buildPriceBook(txs, toCRC);
  const item = (k: string) => book.items.find((i) => i.key === k)!;
  it('normalises names (case, accents, punctuation, spaces)', () => {
    expect(itemKey('  CAFÉ  molido. ')).toBe('cafe molido');
    expect(book.items.map((i) => i.key)).toEqual(['cafe molido', 'leche', 'batteries', 'huevos 30']);
    expect(item('cafe molido').name).toBe('Café molido');
    expect(book.itemised).toBe(5);
  });
  it('last, lowest and where, average, trend', () => {
    const c = item('cafe molido');
    expect(c.count).toBe(4);
    expect(c.last).toMatchObject({ date: '2026-12-03', price: 3_600_00, shop: 'Super Ficticio' });
    expect(c.lowest).toMatchObject({ price: 2_900_00, shop: 'Mercado Demo', date: '2026-10-01' });
    expect(c.average).toBe(Math.round((3_200_00 + 2_900_00 + 3_400_00 + 3_600_00) / 4));
    expect(c.trend).toBe('up');
    expect(c.change).toBeCloseTo(3_600_00 / ((3_200_00 + 2_900_00 + 3_400_00) / 3) - 1, 6);
    expect(item('huevos 30').trend).toBe('new');
    expect(item('leche').trend).toBe('up');
  });
  it('finds the cheapest shop and how much it saves', () => {
    const c = item('cafe molido');
    expect(c.shops.map((s) => s.shop)).toEqual(['Mercado Demo', 'Super Ficticio']);
    expect(c.cheapestAt).toMatchObject({ shop: 'Mercado Demo', average: 2_900_00, saves: 3_400_00 - 2_900_00 });
    expect(item('leche').cheapestAt).toBeUndefined(); // one shop only
  });
  it('converts dollar purchases to colones', () => {
    expect(item('batteries').last.price).toBe(8_00 * 500);
  });
  it('searches by item or shop, ignoring accents', () => {
    expect(searchItems(book.items, 'CAFE').map((i) => i.key)).toEqual(['cafe molido']);
    expect(searchItems(book.items, 'mercado').map((i) => i.key)).toEqual(['cafe molido', 'huevos 30']);
    expect(searchItems(book.items, '  ')).toHaveLength(4);
  });
  it('is empty without itemised purchases', () => {
    expect(buildPriceBook(txs.slice(4, 5), toCRC)).toEqual({ items: [], itemised: 0 });
  });
});
