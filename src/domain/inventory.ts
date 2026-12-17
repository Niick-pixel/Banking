/**
 * Store inventory: products, stock on hand, margins and sales.
 * Stock is derived (stockIn − stockOut − units sold), so deleting or undoing a sale
 * gives the units back without any bookkeeping.
 */
import type { CellValue, Grid } from '../import/grid';
import type { Product, Transaction } from './schemas';

export interface MarginPrefs { min: number; max: number }
export const DEFAULT_MARGINS: MarginPrefs = { min: 0.2, max: 0.55 };

/** Units sold per product, from movements that reference it. */
export function unitsSold(txs: Transaction[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of txs) if (t.productId && t.kind === 'income') out.set(t.productId, (out.get(t.productId) ?? 0) + (t.qty ?? 1));
  return out;
}

export function stockOf(p: Product, sold: Map<string, number>): number {
  return p.stockIn - p.stockOut - (sold.get(p.id) ?? 0);
}

export interface ProductMath {
  totalCost: number; margin: number; marginPct: number; minPrice: number; maxPrice: number;
}
/** Same formulas as the workbook: total cost = cost + shipping; min/max price give the chosen margins. */
/** The margins a product is held to: its own when set, else the store's. */
export function marginsOf(p: Pick<Product, 'marginMin' | 'marginMax'>, m: MarginPrefs = DEFAULT_MARGINS): MarginPrefs {
  return { min: p.marginMin ?? m.min, max: p.marginMax ?? m.max };
}

/** "20-35", "20–35%", "25" (one number = min and max) → a range in 0–1; "" → undefined (use the store's). */
export function parseMarginRange(raw: string): MarginPrefs | undefined | 'invalid' {
  const nums = raw.replace(/,/g, '.').match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  if (!raw.trim() || !nums.length) return undefined;
  const [a, b = a] = nums as [number, number?] as [number, number];
  const min = Math.min(a, b) / 100, max = Math.max(a, b) / 100;
  return min >= 0 && max < 1 ? { min, max } : 'invalid';
}

export function productMath(p: Pick<Product, 'unitCost' | 'shipping' | 'price'> & Partial<Pick<Product, 'marginMin' | 'marginMax'>>, store: MarginPrefs = DEFAULT_MARGINS): ProductMath {
  const m = marginsOf(p, store);
  const totalCost = p.unitCost + p.shipping;
  const margin = p.price - totalCost;
  return {
    totalCost, margin, marginPct: p.price ? margin / p.price : 0,
    minPrice: Math.round(totalCost / (1 - m.min)), maxPrice: Math.round(totalCost / (1 - m.max)),
  };
}

export interface SaleRow { tx: Transaction; product?: Product; qty: number; revenue: number; cost: number; profit: number }
/** Every sale (income movement with a product), newest first, with its profit at today's product cost. */
export function sales(txs: Transaction[], products: Map<string, Product>): SaleRow[] {
  return txs.filter((t) => t.kind === 'income' && t.productId).map((t) => {
    const product = products.get(t.productId!);
    const qty = t.qty ?? 1;
    const revenue = t.kind === 'income' ? t.amount : 0;
    const cost = (t.costEach ?? (product ? product.unitCost + product.shipping : 0)) * qty;
    return { tx: t, product, qty, revenue, cost, profit: revenue - cost };
  }).sort((a, b) => b.tx.date.localeCompare(a.tx.date) || b.tx.createdAt - a.tx.createdAt);
}

// ── Import from the store workbook (sheet "Inventario") ─────────────────────
const norm = (v: CellValue | undefined) => (v === null || v === undefined ? '' : String(v).trim().replace(/\s+/g, ' '));
const key = (v: CellValue | undefined) => norm(v).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const num = (v: CellValue | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v.replace(/[₡,\s]/g, ''))) ? Number(v.replace(/[₡,\s]/g, '')) : null);
const minor = (v: CellValue | undefined) => Math.max(0, Math.round((num(v) ?? 0) * 100));

const COLS: Record<keyof ImportedProduct, RegExp> = {
  code: /^(codigo|code|sku)/, name: /^(producto|product|nombre|name)/, category: /^(categoria|category)/,
  unitCost: /^(costo unitario|unit cost|costo$)/, shipping: /^(envio|shipping)/, price: /^(precio de venta|sale price|price|precio$)/,
  stock: /^(stock|existencia|cantidad|qty)/, notes: /^(notas|notes)/,
};
export interface ImportedProduct { code: string; name: string; category: string; unitCost: number; shipping: number; price: number; stock: number; notes: string }
export interface InventoryImport { sheet: string; products: ImportedProduct[]; margins?: MarginPrefs }

/** Find the inventory sheet by its header row (Código / Producto / …), never by cell positions. */
export function parseInventory(grid: Grid): InventoryImport | null {
  const sheets = [...grid.sheets].sort((a, b) => Number(/invent/i.test(b.name)) - Number(/invent/i.test(a.name)));
  for (const sh of sheets) {
    const h = sh.rows.findIndex((r) => r.some((c) => COLS.name.test(key(c))) && r.some((c) => COLS.price.test(key(c)) || COLS.stock.test(key(c))));
    if (h < 0) continue;
    const head = sh.rows[h]!;
    const col = Object.fromEntries((Object.keys(COLS) as (keyof ImportedProduct)[]).map((k) => [k, head.findIndex((c) => COLS[k].test(key(c)))])) as Record<keyof ImportedProduct, number>;
    const products: ImportedProduct[] = [];
    for (const r of sh.rows.slice(h + 1)) {
      const name = norm(r[col.name]);
      if (!name) continue;
      products.push({
        code: col.code >= 0 ? norm(r[col.code]) : '', name, category: col.category >= 0 ? norm(r[col.category]) : '',
        unitCost: col.unitCost >= 0 ? minor(r[col.unitCost]) : 0, shipping: col.shipping >= 0 ? minor(r[col.shipping]) : 0,
        price: col.price >= 0 ? minor(r[col.price]) : 0, stock: col.stock >= 0 ? Math.max(0, Math.round(num(r[col.stock]) ?? 0)) : 0,
        notes: col.notes >= 0 ? norm(r[col.notes]) : '',
      });
    }
    // "Margen mínimo: 0.2 · Margen máximo: 0.55" above the header.
    let margins: MarginPrefs | undefined;
    for (const r of sh.rows.slice(0, h)) {
      const iMin = r.findIndex((c) => /margen minimo|min(imum)? margin/.test(key(c)));
      const iMax = r.findIndex((c) => /margen maximo|max(imum)? margin/.test(key(c)));
      const a = iMin >= 0 ? num(r[iMin + 1]) : null, b = iMax >= 0 ? num(r[iMax + 1]) : null;
      if (a !== null && b !== null && a >= 0 && a < 1 && b >= 0 && b < 1) margins = { min: a, max: b };
    }
    return { sheet: sh.name, products, margins };
  }
  return null;
}

/** Imported rows → products, matching existing ones by code (or name) so a re-import updates instead of duplicating. */
export function mergeImported(rows: ImportedProduct[], existing: Product[], sold: Map<string, number>, newId: () => string, now: number): { products: Product[]; added: number; updated: number } {
  let added = 0, updated = 0;
  const products = rows.map((r) => {
    const match = existing.find((p) => (r.code && p.code === r.code) || (!r.code && p.name.toLowerCase() === r.name.toLowerCase()));
    if (match) {
      updated++;
      // The sheet's stock is "on hand now": keep units already sold in the app and set stockIn so on-hand equals it.
      const stockIn = r.stock + match.stockOut + (sold.get(match.id) ?? 0);
      return { ...match, code: r.code || match.code, name: r.name, category: r.category, unitCost: r.unitCost, shipping: r.shipping, price: r.price, stockIn, notes: r.notes || match.notes, archived: false, updatedAt: now };
    }
    added++;
    return { id: newId(), code: r.code, name: r.name, category: r.category, currency: 'CRC' as const, unitCost: r.unitCost, shipping: r.shipping, price: r.price, stockIn: r.stock, stockOut: 0, notes: r.notes, archived: false, restocks: [], createdAt: now, updatedAt: now };
  });
  return { products, added, updated };
}

/** A new shipment: units in, and the cost per unit from now on (the new price, or the average with what's on the shelf). */
export function restock(p: Product, onHand: number, r: { date: string; qty: number; unitCost: number; shipping: number }, mode: 'new' | 'average'): Product {
  const avg = (old: number, nu: number) => Math.round((old * Math.max(0, onHand) + nu * r.qty) / (Math.max(0, onHand) + r.qty));
  return {
    ...p, stockIn: p.stockIn + r.qty,
    unitCost: mode === 'average' ? avg(p.unitCost, r.unitCost) : r.unitCost,
    shipping: mode === 'average' ? avg(p.shipping, r.shipping) : r.shipping,
    restocks: [...(p.restocks ?? []), r],
  };
}

// ── Sales report: your goods only, against the suggested price range ───────
/**
 * One product's sales in a period. Prices are judged against the range your margins
 * suggest for what each unit cost you *when you sold it* (cost recorded on the sale):
 *   at max = units × cost ÷ (1 − max margin), at min = units × cost ÷ (1 − min margin).
 * "Capture" = what you got ÷ what the max price would have brought.
 */
export interface SalesLine {
  productId: string; name: string; category: string;
  qty: number; revenue: number; cost: number; profit: number;
  atMax: number; atMin: number; atList: number;
  /** Units sold below the minimum suggested price. */
  belowMin: number;
}
const emptyLine = (productId: string, name: string, category = ''): SalesLine => ({ productId, name, category, qty: 0, revenue: 0, cost: 0, profit: 0, atMax: 0, atMin: 0, atList: 0, belowMin: 0 });

function addSale(line: SalesLine, r: SaleRow, m: MarginPrefs) {
  const each = r.qty ? r.cost / r.qty : 0;
  const maxEach = Math.round(each / (1 - m.max)), minEach = Math.round(each / (1 - m.min));
  line.qty += r.qty; line.revenue += r.revenue; line.cost += r.cost; line.profit += r.profit;
  line.atMax += maxEach * r.qty; line.atMin += minEach * r.qty; line.atList += (r.product?.price ?? 0) * r.qty;
  if (r.qty && r.revenue / r.qty < minEach) line.belowMin += r.qty;
}

/** Sales whose date starts with `period` ('2026-12' for a month, '2026' for a year), by product, biggest first. */
export function salesReport(rows: SaleRow[], m: MarginPrefs, period: string): { lines: SalesLine[]; total: SalesLine } {
  const by = new Map<string, SalesLine>();
  const total = emptyLine('', 'Total');
  for (const r of rows) {
    if (!r.tx.date.startsWith(period) || !r.tx.productId) continue;
    const id = r.tx.productId;
    const line = by.get(id) ?? emptyLine(id, r.product?.name ?? 'Deleted product', r.product?.category ?? '');
    by.set(id, line);
    addSale(line, r, m); addSale(total, r, m);
  }
  return { lines: [...by.values()].sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name)), total };
}

/** Month by month totals for a chart. */
export function salesByMonth(rows: SaleRow[], m: MarginPrefs, months: string[]): { month: string; qty: number; revenue: number; atMax: number; atMin: number; profit: number }[] {
  return months.map((month) => { const t = salesReport(rows, m, month).total; return { month, qty: t.qty, revenue: t.revenue, atMax: t.atMax, atMin: t.atMin, profit: t.profit }; });
}

// ── Resale investment: money put into stock vs what came back ───────────────

/** A purchase of stock to resell: an expense tagged 'investment' (or an older transfer into "Resale stock"). */
export function isInvestment(t: Transaction): t is Extract<Transaction, { kind: 'expense' | 'transfer' }> {
  return (t.kind === 'expense' || t.kind === 'transfer') && t.tags.includes('investment');
}

export interface InvestLine {
  productId: string;          // '' = purchases not linked to a product
  name: string;
  code: string;
  invested: number;           // cash put into this product
  bought: number;             // units bought (linked purchases)
  sold: number;               // units sold
  revenue: number;            // what the sales brought
  cogs: number;               // what the sold units cost you
  profit: number;             // revenue − cogs
  stock: number;              // units on the shelf now
  stockValue: number;         // those units at cost
}
export interface InvestTotals extends Omit<InvestLine, 'productId' | 'name' | 'code'> {
  /** profit ÷ invested: what each colón put into stock earned. */
  roi: number;
  /** revenue ÷ invested: how much of the money put in has come back as sales. */
  payback: number;
  /** revenue + stock still at cost − invested: where you stand if the shelf were worth its cost. */
  position: number;
}

/**
 * Investment report for a period ('YYYY-MM', 'YYYY', or '' for all time), per product (SKU).
 * Stock and stock value are always "now".
 */
export function investmentReport(txs: Transaction[], products: Product[], period: string): { lines: InvestLine[]; total: InvestTotals } {
  const sold = unitsSold(txs);
  const by = new Map<string, InvestLine>();
  const line = (id: string): InvestLine => {
    let x = by.get(id);
    if (!x) {
      const p = products.find((q) => q.id === id);
      x = { productId: id, name: id ? p?.name ?? 'Deleted product' : 'Not linked to a product', code: p?.code ?? '', invested: 0, bought: 0, sold: 0, revenue: 0, cogs: 0, profit: 0, stock: 0, stockValue: 0 };
      by.set(id, x);
    }
    return x;
  };
  for (const t of txs) {
    if (period && !t.date.startsWith(period)) continue;
    if (isInvestment(t)) {
      const x = line(t.productId ?? '');
      x.invested += t.amount; x.bought += t.productId ? t.qty ?? 0 : 0;
    } else if (t.kind === 'income' && t.productId) {
      const x = line(t.productId);
      const q = t.qty ?? 1;
      const p = products.find((pp) => pp.id === t.productId);
      const cost = (t.costEach ?? (p ? p.unitCost + p.shipping : 0)) * q;
      x.sold += q; x.revenue += t.amount; x.cogs += cost; x.profit += t.amount - cost;
    }
  }
  for (const p of products) {
    const s = Math.max(0, stockOf(p, sold));
    if (!s && !by.has(p.id)) continue;
    if (p.archived && !by.has(p.id)) continue;
    const x = line(p.id);
    x.stock = s; x.stockValue = s * (p.unitCost + p.shipping);
  }
  const lines = [...by.values()].sort((a, b) => b.invested - a.invested || b.revenue - a.revenue || a.name.localeCompare(b.name));
  const sum = (k: keyof InvestLine) => lines.reduce((s, x) => s + (x[k] as number), 0);
  const invested = sum('invested'), revenue = sum('revenue'), profit = sum('profit'), stockValue = sum('stockValue');
  return {
    lines,
    total: { invested, bought: sum('bought'), sold: sum('sold'), revenue, cogs: sum('cogs'), profit, stock: sum('stock'), stockValue,
      roi: invested ? profit / invested : 0, payback: invested ? revenue / invested : 0, position: revenue + stockValue - invested },
  };
}

/** Invested vs sold, month by month. */
export function investByMonth(txs: Transaction[], months: string[]): { month: string; invested: number; revenue: number; profit: number }[] {
  return months.map((month) => {
    let invested = 0, revenue = 0, profit = 0;
    for (const t of txs) {
      if (!t.date.startsWith(month)) continue;
      if (isInvestment(t)) invested += t.amount;
      else if (t.kind === 'income' && t.productId) { revenue += t.amount; profit += t.amount - (t.costEach ?? 0) * (t.qty ?? 1); }
    }
    return { month, invested, revenue, profit };
  });
}

/** Older stock purchases logged as ordinary spending (tag 'inventory' without 'investment'). */
export function stockBoughtAsSpending(txs: Transaction[]): Extract<Transaction, { kind: 'expense' }>[] {
  return txs.filter((t): t is Extract<Transaction, { kind: 'expense' }> => t.kind === 'expense' && t.tags.includes('inventory') && !t.tags.includes('investment'));
}
