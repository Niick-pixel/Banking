/**
 * Price book (Reports → Price book): what each thing you buy has cost, built from purchases broken into
 * items (Add → "Break it down into items": each item is a split with a `note`). Per item: the last price,
 * the lowest and where, the average, the trend, and the shop that is cheapest on average.
 *
 * Item names are matched without case, accents or punctuation ("Café molido" = "cafe molido"); the shop is
 * the movement's description. Prices are colones (integer céntimos), converted with `toCRC`. Pure.
 */
import type { Transaction } from './schemas';
import { fold } from './userRules';
import type { ISODate } from '../lib/dates';

export interface PricePoint { date: ISODate; price: number; shop: string; txId: string }

export interface ShopPrice { shop: string; average: number; count: number; last: ISODate }

export type Trend = 'up' | 'down' | 'steady' | 'new';

export interface ItemPrices {
  key: string;
  name: string;
  /** Oldest first. */
  points: PricePoint[];
  last: PricePoint;
  lowest: PricePoint;
  average: number;
  count: number;
  /** The last price against the average of the ones before it (a fraction; 0 with a single price). */
  change: number;
  trend: Trend;
  shops: ShopPrice[];
  /** The shop with the lowest average, when you bought it in at least two shops. */
  cheapestAt?: ShopPrice & { /** How much less than the average elsewhere, each time. */ saves: number };
}

export interface PriceBook {
  items: ItemPrices[];
  /** Movements broken into named items. */
  itemised: number;
}

/** Item name → matching key: no case, accents, punctuation or extra spaces. */
export const itemKey = (s: string) => fold(s).replace(/[^a-z0-9ñ%]+/g, ' ').replace(/\s+/g, ' ').trim();
const shopKey = (s: string) => fold(s).replace(/[^a-z0-9]+/g, ' ').trim();
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim().replace(/[.,;:]+$/, '');
/** A price moving more than this from the average counts as up or down. */
export const TREND_STEP = 0.03;
export const NO_SHOP = 'No shop given';

export function buildPriceBook(txs: Transaction[], toCRC: (amount: number, currency: string) => number): PriceBook {
  const byItem = new Map<string, { names: Map<string, number>; points: PricePoint[] }>();
  const shopName = new Map<string, string>();
  let itemised = 0;
  for (const t of txs) {
    if (t.kind !== 'expense' || !t.splits?.some((s) => s.note?.trim())) continue;
    itemised++;
    const sk = shopKey(t.description) || '';
    if (!shopName.has(sk)) shopName.set(sk, tidy(t.description) || NO_SHOP);
    for (const s of t.splits) {
      const nm = tidy(s.note ?? '');
      const k = itemKey(nm);
      if (!k) continue;
      const g = byItem.get(k) ?? { names: new Map<string, number>(), points: [] };
      g.names.set(nm, (g.names.get(nm) ?? 0) + 1);
      g.points.push({ date: t.date, price: Math.round(toCRC(s.amount, t.currency)), shop: sk, txId: t.id });
      byItem.set(k, g);
    }
  }
  const items: ItemPrices[] = [];
  for (const [key, g] of byItem) {
    const points = g.points.map((p) => ({ ...p, shop: shopName.get(p.shop) ?? NO_SHOP })).sort((a, b) => a.date.localeCompare(b.date) || a.txId.localeCompare(b.txId));
    const last = points.at(-1)!;
    const lowest = points.reduce((m, p) => (p.price < m.price || (p.price === m.price && p.date > m.date) ? p : m));
    const average = Math.round(points.reduce((s, p) => s + p.price, 0) / points.length);
    const before = points.slice(0, -1);
    const prevAvg = before.length ? before.reduce((s, p) => s + p.price, 0) / before.length : 0;
    const change = prevAvg ? (last.price - prevAvg) / prevAvg : 0;
    const trend: Trend = !before.length ? 'new' : change > TREND_STEP ? 'up' : change < -TREND_STEP ? 'down' : 'steady';
    const shopMap = new Map<string, { sum: number; count: number; last: ISODate }>();
    for (const p of points) { const s = shopMap.get(p.shop) ?? { sum: 0, count: 0, last: p.date }; s.sum += p.price; s.count++; s.last = p.date; shopMap.set(p.shop, s); }
    const shops = [...shopMap].map(([shop, s]) => ({ shop, average: Math.round(s.sum / s.count), count: s.count, last: s.last })).sort((a, b) => a.average - b.average || b.count - a.count);
    let cheapestAt: ItemPrices['cheapestAt'];
    if (shops.length >= 2) {
      const best = shops[0]!;
      const rest = points.filter((p) => p.shop !== best.shop);
      const restAvg = rest.reduce((s, p) => s + p.price, 0) / rest.length;
      if (restAvg > best.average) cheapestAt = { ...best, saves: Math.round(restAvg - best.average) };
    }
    const name = [...g.names].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];
    items.push({ key, name: name.replace(/^./, (c) => c.toUpperCase()), points, last, lowest, average, count: points.length, change, trend, shops, cheapestAt });
  }
  items.sort((a, b) => b.count - a.count || b.last.date.localeCompare(a.last.date) || a.name.localeCompare(b.name));
  return { items, itemised };
}

/** Items whose name contains every word of the query (accents and case ignored). */
export function searchItems(items: ItemPrices[], query: string): ItemPrices[] {
  const words = itemKey(query).split(' ').filter(Boolean);
  if (!words.length) return items;
  return items.filter((i) => words.every((w) => i.key.includes(w) || i.shops.some((s) => itemKey(s.shop).includes(w))));
}
