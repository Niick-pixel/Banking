/**
 * Inventory: your product list, edited like the spreadsheet. Click any cell to change it
 * (code, product, category, unit cost, shipping, price, stock, notes); the totals, margins and
 * price range recalculate as you type. Restock logs a new shipment with its own cost.
 * Stock goes down by itself when you log a Sale and comes back if you delete it.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { GLASS, useGlass } from '../design/lg/useGlass';
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Columns3, Minus, PackagePlus, Pencil, Plus, ShoppingBag, ShoppingCart, Upload } from 'lucide-react';
import { InvestmentReport, SalesReport } from './InventoryReport';
import { useLedger } from '../app/data';
import { ensureInvestmentCategory } from '../app/investment';
import { usePref } from '../app/prefs';
import { usePersisted } from '../app/persist';
import { useQuickAdd } from '../app/QuickAdd';
import { Glass } from '../design/components';
import { ChipGroup } from '../design/components/ChipGroup';
import { InfoTip } from '../design/components/InfoTip';
import { PageHeader, Sheet, Toast } from '../ui/Sheet';
import { adjustStock, newId, saveProduct, saveTransaction } from '../db/repo';
import { marginsOf, mergeImported, parseInventory, parseMarginRange, productMath, restock, sales, stockOf, unitsSold } from '../domain/inventory';
import { ProductSchema, TransactionSchema, type Product } from '../domain/schemas';
import { gridFromXlsx } from '../import/grid';
import { formatMoney, parseAmountInput } from '../lib/money';
import { formatDateCR, todayISO } from '../lib/dates';
import { GlassBtn } from '../design/liquid';

const crc = (n: number) => formatMoney(n, 'CRC');
const pct = (x: number) => `${Math.round(x * 100)}%`;
type Show = 'all' | 'in' | 'out' | 'archived';

/** Columns like the workbook. `edit` columns are typed into; the rest are calculated. */
const COLS = [
  { id: 'code', label: 'Code', edit: true, w: 6 },
  { id: 'name', label: 'Product', edit: true, always: true, w: 17 },
  { id: 'category', label: 'Category', edit: true, w: 10 },
  { id: 'unitCost', label: 'Unit cost', edit: true, num: true, w: 8 },
  { id: 'shipping', label: 'Shipping', edit: true, num: true, w: 7.5 },
  { id: 'totalCost', label: 'Total cost', num: true, w: 8 },
  { id: 'price', label: 'Sale price', edit: true, num: true, w: 8 },
  { id: 'margin', label: 'Margin ₡', num: true, w: 7.5 },
  { id: 'marginPct', label: 'Margin', num: true, w: 6 },
  { id: 'target', label: 'Target', edit: true, num: true, w: 7 },
  { id: 'minPrice', label: 'Min price', num: true, w: 8 },
  { id: 'maxPrice', label: 'Max price', num: true, w: 8 },
  { id: 'stock', label: 'Stock', edit: true, num: true, always: true, w: 8.5 },
  { id: 'value', label: 'Stock value', num: true, w: 8 },
  { id: 'sold', label: 'Sold', num: true, w: 5 },
  { id: 'notes', label: 'Notes', edit: true, w: 11 },
] as const;
type ColId = (typeof COLS)[number]['id'];
const DEFAULT_COLS: ColId[] = ['code', 'name', 'category', 'unitCost', 'shipping', 'price', 'marginPct', 'target', 'minPrice', 'maxPrice', 'stock', 'notes'];
/** In a narrow panel (phone, small window) only these fit without scrolling sideways. */
const NARROW_COLS: ColId[] = ['name', 'price', 'marginPct', 'stock'];
const ACTIONS_W = 8.5, ACTIONS_W_NARROW = 9.5;
/** The fewest pixels a column can show its content in. Below that it steps aside (in DROP order) instead of squeezing. */
const MIN_PX: Record<ColId, number> = { code: 58, name: 130, category: 92, unitCost: 78, shipping: 68, totalCost: 80, price: 82, margin: 76, marginPct: 54, target: 70, minPrice: 80, maxPrice: 82, stock: 92, value: 86, sold: 46, notes: 100 };
const ACTIONS_PX = 108;
const DROP: ColId[] = ['notes', 'sold', 'value', 'shipping', 'code', 'totalCost', 'margin', 'minPrice', 'category', 'target', 'maxPrice', 'unitCost'];
/** Phone widths: the name gives room so prices show in full. */
const NARROW_W: Partial<Record<ColId, number>> = { name: 12, price: 9.5, marginPct: 4.5, stock: 4 };
const ROW_H = 40, HEAD_H = 34;

/** The view comes from the section tabs at the top (Products · Sales report · Investment), like every other page. */
export default function Inventory({ view = 'products' }: { view?: 'products' | 'report' | 'invest' }) {
  const l = useLedger();
  const qa = useQuickAdd();
  const [margins, setMargins] = usePref('storeMargins');
  const [show, setShow] = usePersisted<Show>('inv.show', 'all');
  const [cols, setCols] = usePersisted<ColId[]>('inv.cols2', DEFAULT_COLS);
  // No scrolling, either way: the table is cut into pages of as many rows as the panel holds.
  const boxRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 1000, h: 400 });
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => { if (e) setBox({ w: e.contentRect.width, h: e.contentRect.height }); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [view, l.products.length > 0]);
  const [page, setPage] = useState(0);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [sort, setSort] = usePersisted<{ by: ColId; desc: boolean }>('inv.sort', { by: 'code', desc: false });
  const [cat, setCat] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [pickCols, setPickCols] = useState(false);
  const colPick = useRef<HTMLDivElement>(null);
  useGlass(colPick, GLASS.dialog, { on: pickCols, appear: true }); // a small menu over the table: kit glass
  const [restockOf, setRestockOf] = useState<Product | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [focusId, setFocusId] = useState<string | null>(null);
  const sold = useMemo(() => unitsSold(l.transactions), [l.transactions]);
  const products = l.products.filter((p) => !p.archived);
  const archivedList = l.products.filter((p) => p.archived);
  const listed = show === 'archived' ? archivedList : products;
  const categories = [...new Set(products.map((p) => p.category.trim()).filter(Boolean))].sort();
  const narrow = box.w < 720;
  const chosen = COLS.filter((c) => (narrow ? NARROW_COLS.includes(c.id) : ('always' in c && c.always) || cols.includes(c.id)));
  const visible = [...chosen];
  if (!narrow) {
    const need = () => visible.reduce((s0, c) => s0 + MIN_PX[c.id], ACTIONS_PX);
    for (const id of DROP) { if (need() <= box.w) break; const k = visible.findIndex((c) => c.id === id); if (k >= 0) visible.splice(k, 1); }
  }
  const tucked = chosen.length - visible.length;
  const actW = narrow ? ACTIONS_W_NARROW : ACTIONS_W;
  const colW = (c: (typeof COLS)[number]) => (narrow ? NARROW_W[c.id] ?? c.w : c.w);
  const wSum = visible.reduce((s0, c) => s0 + colW(c), 0) + actW;
  // Desktop: every column gets its minimum, and what's left is shared by weight. Phone: by weight only.
  const spare = Math.max(0, box.w - visible.reduce((s0, c) => s0 + MIN_PX[c.id], ACTIONS_PX));
  const width = (id: ColId | 'actions', w: number) => (narrow ? `${(w / wSum) * 100}%` : `${Math.floor((id === 'actions' ? ACTIONS_PX : MIN_PX[id]) + (spare * w) / wSum)}px`);

  const rows = listed.map((p) => {
    const stock = stockOf(p, sold), m = productMath(p, margins), mg = marginsOf(p, margins);
    const v: Record<ColId, number | string> = { code: p.code, name: p.name, category: p.category, unitCost: p.unitCost, shipping: p.shipping, totalCost: m.totalCost, price: p.price, margin: m.margin, marginPct: m.marginPct, target: mg.min, minPrice: m.minPrice, maxPrice: m.maxPrice, stock, value: Math.max(0, stock) * m.totalCost, sold: sold.get(p.id) ?? 0, notes: p.notes };
    return { p, stock, m, mg, v };
  }).filter((r) => (show === 'all' || show === 'archived' || (show === 'in' ? r.stock > 0 : r.stock <= 0)) && (!cat || r.p.category.trim() === cat)
    && (!q.trim() || `${r.p.code} ${r.p.name} ${r.p.category} ${r.p.notes}`.toLowerCase().includes(q.trim().toLowerCase())))
    .sort((a, b) => {
      const x = a.v[sort.by], y = b.v[sort.by];
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
      return (sort.desc ? -c : c) || a.p.name.localeCompare(b.p.name);
    });
  // On a phone the page scrolls like every phone page, so a page of rows is a fixed 10.
  const perPage = narrow ? 10 : Math.max(3, Math.floor((box.h - HEAD_H - 44) / ROW_H));
  const pages = Math.max(1, Math.ceil(rows.length / perPage));
  const pg = Math.min(page, pages - 1);
  const pageRows = rows.slice(pg * perPage, pg * perPage + perPage);
  useEffect(() => { setPage(0); }, [q, cat, show, sort.by, sort.desc]);
  const all = products.map((p) => ({ p, stock: Math.max(0, stockOf(p, sold)) }));
  const units = all.reduce((s, r) => s + r.stock, 0);
  const atCost = all.reduce((s, r) => s + r.stock * (r.p.unitCost + r.p.shipping), 0);
  const atPrice = all.reduce((s, r) => s + r.stock * r.p.price, 0);
  const pmap = useMemo(() => new Map(l.products.map((p) => [p.id, p])), [l.products]);
  const saleRows = useMemo(() => sales(l.transactions, pmap), [l.transactions, pmap]);
  const month = todayISO().slice(0, 7);
  const monthSales = saleRows.filter((r) => r.tx.date.startsWith(month));
  const mRev = monthSales.reduce((s, r) => s + r.revenue, 0), mProfit = monthSales.reduce((s, r) => s + r.profit, 0);

  async function patch(p: Product, field: ColId, raw: string, stockNow: number) {
    const amt = (s: string) => Math.max(0, parseAmountInput(s, 'CRC') ?? 0);
    let next: Product = p;
    if (field === 'name') { if (!raw.trim()) return; next = { ...p, name: raw.trim() }; }
    else if (field === 'code' || field === 'category' || field === 'notes') next = { ...p, [field]: raw.trim() };
    else if (field === 'unitCost' || field === 'shipping' || field === 'price') next = { ...p, [field]: amt(raw) };
    else if (field === 'target') {
      const r = parseMarginRange(raw);
      if (r === 'invalid') { setErr('Margins go from 0 to 99%, like "20-35".'); return; }
      setErr('');
      next = { ...p, marginMin: r?.min, marginMax: r?.max };
      if (!r) { delete next.marginMin; delete next.marginMax; }
    }
    else if (field === 'stock') {
      const want = Math.max(0, Math.round(Number(raw.replace(/[^\d.-]/g, '')) || 0));
      if (want !== stockNow) await adjustStock(p.id, want - stockNow);
      return;
    }
    if (JSON.stringify(next) !== JSON.stringify(p)) await saveProduct(ProductSchema.parse(next));
  }
  async function archive(list: Product[], on: boolean) {
    for (const p of list) await saveProduct({ ...p, archived: on, updatedAt: Date.now() });
    setToast(on ? `${list.length === 1 ? `"${list[0]!.name}"` : `${list.length} products`} archived: hidden from the list and from Sell. Show → Archived brings them back.` : `"${list[0]!.name}" is back in your list.`);
  }
  async function addRow() {
    const now = Date.now();
    const p = ProductSchema.parse({ id: newId(), name: 'New product', category: cat ?? '', createdAt: now, updatedAt: now });
    await saveProduct(p);
    setShow('all'); setQ(''); setFocusId(p.id);
    setPage(Math.floor(products.length / perPage));
  }
  /** Rename a category on every product. Typing a name that already exists merges the two. */
  async function renameCategory(from: string, to: string) {
    const name = to.trim();
    if (!name || name === from) { setRenaming(null); return; }
    const hit = l.products.filter((p) => p.category.trim() === from);
    const merged = categories.find((c) => c.toLowerCase() === name.toLowerCase());
    for (const p of hit) await saveProduct({ ...p, category: merged ?? name, updatedAt: Date.now() });
    setRenaming(null); setCat(merged ?? name);
    setToast(merged ? `"${from}" merged into "${merged}": ${hit.length} product${hit.length === 1 ? '' : 's'} moved.` : `"${from}" renamed to "${name}" on ${hit.length} product${hit.length === 1 ? '' : 's'}.`);
  }
  async function importFile(f: File) {
    setErr('');
    try {
      const r = parseInventory(await gridFromXlsx(await f.arrayBuffer()));
      if (!r || !r.products.length) { setErr("Couldn't find a product list in that file. It needs a header row with Product (Producto) and Price (Precio de venta) or Stock."); return; }
      const { products: merged, added, updated } = mergeImported(r.products, l.products, sold, newId, Date.now());
      for (const p of merged) await saveProduct(ProductSchema.parse(p));
      if (r.margins) await setMargins(r.margins);
      setToast(`Imported from "${r.sheet}": ${added} new, ${updated} updated${r.margins ? `, margins ${pct(r.margins.min)}–${pct(r.margins.max)}` : ''}`);
    } catch (e) { setErr(`Couldn't read this file: ${e instanceof Error ? e.message : e}`); }
  }
  const cell = (r: (typeof rows)[number], c: (typeof COLS)[number]) => {
    const v = r.v[c.id];
    if (c.id === 'target') {
      const own = r.p.marginMin !== undefined;
      const shown = own ? `${Math.round(r.mg.min * 100)}-${Math.round(r.mg.max * 100)}` : '';
      return <EditCell key={`${r.p.id}:target:${shown}`} value={shown} num placeholder={`${Math.round(margins.min * 100)}-${Math.round(margins.max * 100)}`}
        suffix="%" label={`Target margin of ${r.p.name} (blank = the store's ${Math.round(margins.min * 100)}–${Math.round(margins.max * 100)}%)`} onCommit={(x) => void patch(r.p, 'target', x, r.stock)} />;
    }
    if ('edit' in c && c.edit) {
      const shown = c.id === 'stock' ? String(r.stock) : 'num' in c && c.num ? String((v as number) / 100) : String(v);
      return <EditCell key={`${r.p.id}:${c.id}:${shown}`} value={shown} num={'num' in c && !!c.num} money={'num' in c && c.id !== 'stock'} wide={c.id === 'name' || c.id === 'notes'} autoFocus={focusId === r.p.id && c.id === 'name'}
        label={`${c.label} of ${r.p.name}`} onCommit={(s) => { if (focusId) setFocusId(null); void patch(r.p, c.id, s, r.stock); }} />;
    }
    if (c.id === 'marginPct') return <span title={`Target ${pct(r.mg.min)}–${pct(r.mg.max)}${r.p.marginMin !== undefined ? ' (this product)' : ' (store)'}`} style={{ color: r.m.marginPct < r.mg.min ? 'rgb(var(--loss))' : r.m.marginPct > r.mg.max ? 'rgb(var(--amber))' : 'rgb(var(--win))' }}>{pct(r.m.marginPct)}</span>;
    if (c.id === 'sold') return <span>{v}</span>;
    return <span className="money">{crc(v as number)}</span>;
  };

  return (
    <div className="fit">
      <PageHeader title={view === 'report' ? 'Sales report' : view === 'invest' ? 'Investment' : 'Inventory'} sub={view === 'report' ? 'Sales of your goods: what you sold vs the max suggested price.' : view === 'invest' ? 'Money you put into stock vs what it brought back, per product (SKU).' : 'Click any cell to change it, like in Excel. Costs, margins and price range update by themselves.'}>
        {view === 'products' && <><label className="btn" style={{ cursor: 'pointer' }}><Upload size={15} /> Import Excel
          <input type="file" accept=".xlsx" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importFile(f); }} />
        </label>
        <GlassBtn className="btn btn-primary" onClick={() => void addRow()}><Plus size={15} /> Product</GlassBtn></>}
      </PageHeader>
      {view === 'report' ? <div className="page-scroll-inner"><SalesReport /></div> : view === 'invest' ? <div className="page-scroll-inner"><InvestmentReport /></div> : <>
      {err && <Glass strong pad={12} role="alert" style={{ color: 'var(--expense)', flex: 'none' }}>{err}</Glass>}

      <div className="inv-kpis">
        <Glass pad={14}><span className="stat-label">In stock</span><b className="stat-value">{all.filter((r) => r.stock > 0).length} <span className="small faint">of {products.length} products</span></b><span className="small faint">{units} units</span></Glass>
        <Glass pad={14}><span className="stat-label">Stock value <InfoTip text="What the units on hand cost you (cost + shipping), and what they'd bring in at your sale prices." /></span><b className="stat-value money">{crc(atCost)}</b><span className="small faint">sells for {crc(atPrice)} · profit {crc(atPrice - atCost)}</span></Glass>
        <Glass pad={14}><span className="stat-label">Sales this month</span><b className="stat-value money" style={{ color: 'var(--income)' }}>{crc(mRev)}</b><span className="small faint">{monthSales.reduce((s, r) => s + r.qty, 0)} units · profit {crc(mProfit)}</span></Glass>
        <Glass pad={14}><span className="stat-label">Margins <InfoTip text="Minimum and maximum margin. They set each product's lowest and highest sensible price: cost ÷ (1 − margin). Margin turns red below the minimum and amber above the maximum. A product can have its own range: type it in its Target cell (e.g. 20-35); leave it blank to use these." /></span>
          <span className="inv-margins">
            <label>Min <input key={`min${margins.min}`} className="input" inputMode="decimal" aria-label="Minimum margin %" defaultValue={Math.round(margins.min * 100)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} onBlur={(e) => { const v = Number(e.target.value.replace(',', '.')) / 100; if (Number.isFinite(v) && v >= 0 && v < 1 && v !== margins.min) void setMargins({ ...margins, min: v }); }} />%</label>
            <label>Max <input key={`max${margins.max}`} className="input" inputMode="decimal" aria-label="Maximum margin %" defaultValue={Math.round(margins.max * 100)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} onBlur={(e) => { const v = Number(e.target.value.replace(',', '.')) / 100; if (Number.isFinite(v) && v >= 0 && v < 1 && v !== margins.max) void setMargins({ ...margins, max: v }); }} />%</label>
          </span>
        </Glass>
      </div>

      <div className="inv-grid fill">
        <Glass strong pad={14} className="inv-list">
          <div className="inv-tools">
            <input className="input" type="search" placeholder="Search code, product, category, notes…" aria-label="Search products" value={q} onChange={(e) => setQ(e.target.value)} />
            <ChipGroup<Show> inline compact size="sm" label="Show" value={show} onChange={(v) => v && setShow(v)}
              options={[{ value: 'all', label: `All ${products.length}` }, { value: 'in', label: 'In stock' }, { value: 'out', label: 'Out of stock' }, { value: 'archived', label: `Archived ${archivedList.length}` }]} />
            {show === 'out' && rows.length > 0 && <GlassBtn className="btn btn-sm" title="Hide every product with no stock. Nothing is deleted." onClick={() => { if (confirm(`Archive ${rows.length} products with no stock? They stay saved under Show → Archived, with their sales.`)) void archive(rows.map((r) => r.p), true); }}><Archive size={14} /> Archive all {rows.length}</GlassBtn>}
            <span style={{ position: 'relative' }}>
              <GlassBtn className="btn btn-sm" aria-expanded={pickCols} onClick={() => setPickCols((x) => !x)}><Columns3 size={14} /> Columns</GlassBtn>
              {pickCols && (
                <div ref={colPick} className="inv-colpick glass glass-strong" role="group" aria-label="Columns to show">
                  {COLS.filter((c) => !('always' in c && c.always)).map((c) => (
                    <label key={c.id}><input type="checkbox" checked={cols.includes(c.id)} onChange={(e) => setCols(e.target.checked ? [...cols, c.id] : cols.filter((x) => x !== c.id))} /> {c.label}</label>
                  ))}
                  <button className="btn btn-sm btn-ghost" onClick={() => setCols(DEFAULT_COLS)}>Reset</button>
                </div>
              )}
            </span>
          </div>
          {categories.length > 0 && (
            <div className="inv-cats">
              {categories.length > 1 && <ChipGroup<string> inline compact size="sm" label="Category" value={cat} allowNone onChange={setCat} options={categories.map((c) => ({ value: c, label: c }))} />}
              {cat && (renaming === null
                ? <button type="button" className="btn btn-sm btn-ghost" title="Rename this category on every product. Use an existing name to merge two (Technology / Tecnologia)." onClick={() => setRenaming(cat)}><Pencil size={13} /> Rename / merge</button>
                : <form className="inv-rename" onSubmit={(e) => { e.preventDefault(); void renameCategory(cat, renaming); }}>
                    <input className="input" autoFocus aria-label={`New name for ${cat}`} list="inv-cat-names" value={renaming} onChange={(e) => setRenaming(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setRenaming(null); }} />
                    <datalist id="inv-cat-names">{categories.filter((c) => c !== cat).map((c) => <option key={c} value={c} />)}</datalist>
                    <GlassBtn className="btn btn-sm btn-primary" type="submit">{categories.some((c) => c !== cat && c.toLowerCase() === renaming.trim().toLowerCase()) ? 'Merge' : 'Rename'}</GlassBtn>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRenaming(null)}>Cancel</button>
                  </form>)}
            </div>
          )}
          {products.length === 0 ? (
            <div className="bell-empty"><ShoppingBag size={28} /><b>No products yet</b><span className="small">Import your store Excel (sheet "Inventario") or add a product.</span></div>
          ) : (
            <div className="inv-table-box fill" ref={boxRef} aria-label="Products">
              <table className="table inv-table">
                <colgroup>{visible.map((c) => <col key={c.id} style={{ width: width(c.id, colW(c)) }} />)}<col style={{ width: width('actions', actW) }} /></colgroup>
                <thead><tr>
                  {visible.map((c) => (
                    <th key={c.id} className={'num' in c && c.num ? 'num' : ''} aria-sort={sort.by === c.id ? (sort.desc ? 'descending' : 'ascending') : undefined}>
                      <button type="button" className="inv-th" title={c.label} onClick={() => setSort({ by: c.id, desc: sort.by === c.id ? !sort.desc : false })}>
                        {narrow && c.id === 'price' ? 'Price' : narrow && c.id === 'marginPct' ? '%' : narrow && c.id === 'stock' ? 'Qty' : c.label}{sort.by === c.id && (sort.desc ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
                      </button>
                    </th>
                  ))}
                  <th className="inv-actions-cell"><span className="sr-only">Actions</span></th>
                </tr></thead>
                <tbody>{pageRows.map((r) => (
                  <tr key={r.p.id} className={r.stock <= 0 || r.p.archived ? 'inv-out' : ''}>
                    {visible.map((c) => (
                      <td key={c.id} className={`${'num' in c && c.num ? 'num' : ''} ${c.id === 'stock' ? 'inv-stock-cell' : ''} ${c.id === 'notes' ? 'inv-notes-cell' : ''}`}>
                        {c.id === 'stock' ? (
                          <span className="inv-stock">
                            <button type="button" className="btn btn-sm btn-ghost" aria-label={`Take one ${r.p.name} out of stock`} disabled={r.stock <= 0} onClick={() => void adjustStock(r.p.id, -1)}><Minus size={13} /></button>
                            {cell(r, c)}
                            <button type="button" className="btn btn-sm btn-ghost" aria-label={`Add one ${r.p.name} to stock`} onClick={() => void adjustStock(r.p.id, 1)}><Plus size={13} /></button>
                          </span>
                        ) : cell(r, c)}
                      </td>
                    ))}
                    <td className="inv-actions-cell"><span className="inv-actions">
                      {r.p.archived ? (
                        <GlassBtn type="button" className="btn btn-sm icon-only" title="Restore: back in the list" aria-label={`Restore ${r.p.name}`} onClick={() => void archive([r.p], false)}><ArchiveRestore size={15} /></GlassBtn>
                      ) : (<>
                        <GlassBtn type="button" className="btn btn-sm btn-primary icon-only" title={r.stock <= 0 ? 'Nothing in stock to sell' : 'Sell'} aria-label={`Sell ${r.p.name}`} disabled={r.stock <= 0} onClick={() => qa.open(undefined, 'sale', r.p.id)}><ShoppingCart size={15} /></GlassBtn>
                        <GlassBtn type="button" className="btn btn-sm icon-only" title="Restock: a new shipment, units and what they cost" aria-label={`Restock ${r.p.name}`} onClick={() => setRestockOf(r.p)}><PackagePlus size={15} /></GlassBtn>
                        <button type="button" className="btn btn-sm btn-ghost icon-only" aria-label={`Archive ${r.p.name}`} title="Archive: hide it without deleting (sales and stock history stay)" onClick={() => void archive([r.p], true)}><Archive size={15} /></button>
                      </>)}
                    </span></td>
                  </tr>
                ))}</tbody>
              </table>
              {rows.length === 0 && <p className="small muted" style={{ padding: 12 }}>{show === 'archived' ? 'Nothing archived. Archive a product (box icon) to hide it without deleting it.' : 'Nothing matches.'}</p>}
              <div className="inv-pager">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void addRow()}><Plus size={14} /> Add a row</button>
                {tucked > 0 && <span className="small faint" title={chosen.filter((c) => !visible.includes(c)).map((c) => c.label).join(', ')}>{tucked} column{tucked === 1 ? '' : 's'} tucked away to fit · wider window shows {tucked === 1 ? 'it' : 'them'}</span>}
                {pages > 1 && <span className="inv-pages">
                  <button type="button" className="btn btn-sm btn-ghost icon-only" aria-label="Previous page" disabled={pg === 0} onClick={() => setPage(pg - 1)}><ChevronLeft size={16} /></button>
                  <span className="small">{pg * perPage + 1}–{Math.min(rows.length, (pg + 1) * perPage)} of {rows.length}</span>
                  <button type="button" className="btn btn-sm btn-ghost icon-only" aria-label="Next page" disabled={pg >= pages - 1} onClick={() => setPage(pg + 1)}><ChevronRight size={16} /></button>
                </span>}
              </div>
            </div>
          )}
        </Glass>

        <Glass strong pad={14} className="inv-sales">
          <h2 className="card-h" style={{ margin: 0 }}>Latest sales <span className="n">n {saleRows.length}</span></h2>
          {saleRows.length === 0 ? <p className="small muted" style={{ margin: 0 }}>No sales yet. Tap Sell on a product, or Add → Sale.</p> : (
            <div className="scroll-box fill" tabIndex={0} aria-label="Latest sales">
              {saleRows.slice(0, 60).map((r) => (
                <button key={r.tx.id} type="button" className="fund-act-row" onClick={() => qa.open(r.tx)} title="Open this sale">
                  <span className="small faint">{formatDateCR(r.tx.date).slice(0, 5)}</span>
                  <span className="fund-act-what"><span>{r.qty} × {r.product?.name ?? 'Deleted product'}</span><span className="small faint">profit {crc(r.profit)}</span></span>
                  <b className="money" style={{ color: 'rgb(var(--win))' }}>+{crc(r.revenue)}</b>
                </button>
              ))}
            </div>
          )}
        </Glass>
      </div>

      </>}
      <Sheet open={!!restockOf} onClose={() => setRestockOf(null)} title={restockOf ? `Restock ${restockOf.name}` : ''}>
        {restockOf && <RestockForm product={restockOf} onHand={stockOf(restockOf, sold)} onDone={(msg) => { setRestockOf(null); if (msg) setToast(msg); }} />}
      </Sheet>
      {toast && <Toast message={toast} onDone={() => setToast(null)} />}
    </div>
  );
}

/** A spreadsheet cell: shows the value, edits in place, saves on Enter or when you click away (Esc cancels). */
function EditCell({ value, onCommit, num, money, wide, label, autoFocus, placeholder, suffix }: { value: string; onCommit: (v: string) => void; num?: boolean; money?: boolean; wide?: boolean; label: string; autoFocus?: boolean; placeholder?: string; suffix?: string }) {
  const [v, setV] = useState(value);
  const cancel = useRef(false);
  const shown = money && v !== '' && Number.isFinite(Number(v)) ? formatMoney(Math.round(Number(v) * 100), 'CRC') : v && suffix ? `${v.replace('-', '–')}${suffix}` : v;
  const [editing, setEditing] = useState(!!autoFocus);
  return editing ? (
    <input className={`inv-cell ${num ? 'num' : ''} ${wide ? 'wide' : ''}`} aria-label={label} autoFocus value={v} placeholder={placeholder} inputMode={num ? 'decimal' : undefined}
      onFocus={(e) => e.target.select()} onChange={(e) => setV(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { cancel.current = true; setV(value); (e.target as HTMLInputElement).blur(); } }}
      onBlur={() => { setEditing(false); if (cancel.current) { cancel.current = false; return; } if (v !== value) onCommit(v); }} />
  ) : (
    <button type="button" className={`inv-cell-btn ${num ? 'num' : ''} ${wide ? 'wide' : ''} ${!v ? 'empty' : ''}`} title={shown || undefined} aria-label={`${label}: ${shown || 'empty'}. Click to edit`} onClick={() => setEditing(true)}>
      {wide && label.startsWith('Product') ? <b>{shown}</b> : shown || <span className="faint">{placeholder && suffix ? `${placeholder.replace('-', '–')}${suffix}` : '—'}</span>}
    </button>
  );
}

function RestockForm({ product, onHand, onDone }: { product: Product; onHand: number; onDone: (msg?: string) => void }) {
  const l = useLedger();
  const m = (n: number) => String(n / 100);
  const [qty, setQty] = useState('1');
  const [cost, setCost] = useState(m(product.unitCost));
  const [ship, setShip] = useState(m(product.shipping));
  const [date, setDate] = useState(todayISO());
  const [mode, setMode] = useState<'new' | 'average'>('new');
  const payFrom = l.accounts.filter((a) => !a.archived && ['checking', 'cash', 'credit_card', 'savings', 'goal_savings'].includes(a.type));
  const [log, setLog] = useState<string>(payFrom.find((a) => a.type === 'checking')?.id ?? 'none');
  const invCats = l.categories.filter((c) => !c.archived && c.group === 'Investment');
  const [catId, setCatId] = useState(invCats[0]?.id ?? '');
  const [err, setErr] = useState('');
  const n = Math.max(0, Math.round(Number(qty) || 0));
  const uc = parseAmountInput(cost, 'CRC') ?? 0, sh = parseAmountInput(ship, 'CRC') ?? 0;
  const preview = n ? restock(product, onHand, { date, qty: n, unitCost: uc, shipping: sh }, mode) : null;
  async function save() {
    if (!n) return setErr('How many units arrived?');
    await saveProduct(ProductSchema.parse(restock(product, onHand, { date, qty: n, unitCost: uc, shipping: sh }, mode)));
    if (log !== 'none' && (uc + sh) * n > 0) {
      const now = Date.now();
      // A resale investment linked to this product (SKU): its own budget line, never spending.
      const cat = await ensureInvestmentCategory(l.categories, catId);
      await saveTransaction(TransactionSchema.parse({ id: newId(), kind: 'expense', date, dateEstimated: false, currency: 'CRC', description: `Stock: ${n} × ${product.name}`, tags: ['inventory', 'investment'], notes: '', from: { accountId: log }, amount: (uc + sh) * n, categoryId: cat.id, productId: product.id, qty: n, costEach: uc + sh, createdAt: now, updatedAt: now }));
    }
    onDone(`${n} × ${product.name} added to stock`);
  }
  return (
    <form style={{ display: 'grid', gap: 12 }} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <p className="small muted" style={{ margin: 0 }}>{onHand} in stock now, at {crc(product.unitCost)} + {crc(product.shipping)} shipping each.</p>
      <div className="grid3">
        <div className="field"><label htmlFor="rs-q">Units arrived</label><input id="rs-q" data-autofocus className="input" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} /></div>
        <div className="field"><label htmlFor="rs-c">Unit cost</label><input id="rs-c" className="input" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} /></div>
        <div className="field"><label htmlFor="rs-s">Shipping per unit</label><input id="rs-s" className="input" inputMode="decimal" value={ship} onChange={(e) => setShip(e.target.value)} /></div>
      </div>
      <div className="field" style={{ maxWidth: 200 }}><label htmlFor="rs-d">Date</label><input id="rs-d" className="input" type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /></div>
      {(uc !== product.unitCost || sh !== product.shipping) && onHand > 0 && (
        <ChipGroup<'new' | 'average'> size="sm" label="Cost from now on" value={mode} onChange={(v) => v && setMode(v)} info="New: every unit is valued at this shipment's cost. Average: blends it with the units already on the shelf (weighted by how many)."
          options={[{ value: 'new', label: `This shipment's cost` }, { value: 'average', label: 'Average with what I have' }]} />
      )}
      {preview && <p className="small" style={{ margin: 0 }}>After: <b>{onHand + n}</b> in stock, cost <b className="money">{crc(preview.unitCost)}</b> + <b className="money">{crc(preview.shipping)}</b> shipping, margin <b>{pct(productMath(preview).marginPct)}</b> at {crc(product.price)}.</p>}
      <ChipGroup<string> size="sm" label="Log what I paid (resale investment)" value={log} onChange={(v) => v && setLog(v)} info={`Logs ${crc((uc + sh) * n)} as a resale investment linked to ${product.name}: it shows in Budget → Resale investment (not spending) and in Inventory → Report.`}
        options={[{ value: 'none', label: 'No' }, ...payFrom.map((a) => ({ value: a.id, label: `From ${a.name.replace(/\s*\((checking|savings)\)$/i, '')}` }))]} />
      {log !== 'none' && invCats.length > 1 && <ChipGroup<string> size="sm" label="Budget line" value={catId || null} onChange={(v) => setCatId(v ?? '')} options={invCats.map((c) => ({ value: c.id, label: c.name }))} />}
      {err && <p className="small" role="alert" style={{ color: 'var(--expense)', margin: 0 }}>{err}</p>}
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}><GlassBtn className="btn btn-primary" type="submit">Add to stock</GlassBtn></div>
    </form>
  );
}

