import { LiquidRow } from '../design/LiquidRow';
/**
 * Inventory → Sales report: only your goods (sales of inventory products), for a month or
 * a year. What you sold vs what the max suggested price would have brought, the profit,
 * and which products went for less than the minimum suggested price.
 */
import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useLedger } from '../app/data';
import { usePref } from '../app/prefs';
import { usePersisted } from '../app/persist';
import { useCssVar } from '../app/theme';
import { InfoTip } from '../design/components/InfoTip';
import { shortMoney } from '../design/components';
import { investByMonth, investmentReport, sales, salesByMonth, salesReport, stockBoughtAsSpending, type SalesLine } from '../domain/inventory';
import { ensureInvestmentCategory } from '../app/investment';
import { saveTransaction } from '../db/repo';
import { formatMoney } from '../lib/money';
import { todayISO } from '../lib/dates';
import { GlassBtn } from '../design/liquid';

const crc = (n: number) => formatMoney(n, 'CRC', { decimals: 0 });
const pct = (x: number) => `${Math.round(x * 100)}%`;
const MN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shift = (mk: string, d: number) => { const [y, m] = mk.split('-').map(Number) as [number, number]; const i = y * 12 + m - 1 + d; return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`; };

export function SalesReport() {
  const l = useLedger();
  const [margins] = usePref('storeMargins');
  const today = todayISO();
  const [scope, setScope] = usePersisted<'month' | 'year'>('inv.report.scope', 'month');
  const [mk, setMk] = useState(today.slice(0, 7));
  const [yr, setYr] = useState(today.slice(0, 4));
  const [inTile, axis, grid] = useCssVar(['--money-in', '--chart-axis', '--chart-grid']);
  const [ghost] = useCssVar(['--money-out']);
  const pmap = useMemo(() => new Map(l.products.map((p) => [p.id, p])), [l.products]);
  const rows = useMemo(() => sales(l.transactions, pmap), [l.transactions, pmap]);
  const period = scope === 'month' ? mk : yr;
  const { lines, total } = useMemo(() => salesReport(rows, margins, period), [rows, margins, period]);
  const months = scope === 'month' ? Array.from({ length: 12 }, (_, i) => shift(mk, i - 11)) : Array.from({ length: 12 }, (_, i) => `${yr}-${String(i + 1).padStart(2, '0')}`);
  const chart = salesByMonth(rows, margins, months).map((x) => ({ ...x, label: MS[Number(x.month.slice(5)) - 1]! + (scope === 'month' && x.month.slice(5) === '01' ? ` ’${x.month.slice(2, 4)}` : '') }));
  const capture = total.atMax ? total.revenue / total.atMax : 0;
  const below = lines.filter((x) => x.belowMin > 0);
  const label = scope === 'month' ? `${MN[Number(mk.slice(5)) - 1]} ${mk.slice(0, 4)}` : yr;
  const isNow = scope === 'month' ? mk === today.slice(0, 7) : yr === today.slice(0, 4);
  const step = (d: number) => (scope === 'month' ? setMk(shift(mk, d)) : setYr(String(Number(yr) + d)));

  return (
    <div className="inv-report">
      <div className="inv-report-bar">
        <LiquidRow className="segmented" role="radiogroup" aria-label="Period">
          {(['month', 'year'] as const).map((s) => <button key={s} role="radio" data-lq aria-checked={scope === s} onClick={() => setScope(s)}>{s === 'month' ? 'Month' : 'Year'}</button>)}
        </LiquidRow>
        <button className="pill-btn" aria-label="Previous" onClick={() => step(-1)}>‹</button>
        <b className="inv-report-period">{label}</b>
        <button className="pill-btn" aria-label="Next" disabled={isNow} onClick={() => step(1)}>›</button>
        <span className="small muted" style={{ marginLeft: 'auto' }}>Only your goods: sales of products in Inventory. Suggested range at {pct(margins.min)}–{pct(margins.max)} margin.</span>
      </div>

      <div className="inv-report-kpis">
        <div className="home-card"><span className="small muted">Sold</span><b className="kpi-big">{crc(total.revenue)}</b><span className="small muted">{total.qty} units · {lines.length} products</span></div>
        <div className="home-card"><span className="small muted">At max suggested price <InfoTip text="What the same units would have brought at your maximum margin, using what each unit cost you when you sold it: cost ÷ (1 − max margin)." /></span><b className="kpi-big">{crc(total.atMax)}</b><span className="small muted">{total.atMax > total.revenue ? <>{crc(total.atMax - total.revenue)} below max</> : 'at or above max'}</span></div>
        <div className="home-card"><span className="small muted">Price capture <InfoTip text="What you got ÷ what the max suggested price would have brought. 100% means you sold at the max price; below the min price shows in red." /></span><b className="kpi-big">{total.atMax ? pct(capture) : '—'}</b>
          <div className="bar" aria-hidden style={{ height: 6 }}><span style={{ width: `${Math.min(1, capture) * 100}%`, background: 'var(--tile)' }} /></div></div>
        <div className="home-card"><span className="small muted">Profit</span><b className="kpi-big" style={{ color: total.profit < 0 ? 'rgb(var(--loss))' : undefined }}>{crc(total.profit)}</b><span className="small muted">margin {total.revenue ? pct(total.profit / total.revenue) : '—'}{below.length > 0 && <> · <span style={{ color: 'rgb(var(--loss))' }}>{below.reduce((s, x) => s + x.belowMin, 0)} units below min</span></>}</span></div>
      </div>

      <div className="inv-report-grid">
        <section className="home-card" aria-label="Sales by month">
          <div className="head"><h2>{scope === 'month' ? 'Last 12 months' : `${yr} by month`}</h2>
            <div className="h-legend"><span><i style={{ background: inTile }} />Sold</span><span><i style={{ background: ghost }} />At max price</span></div></div>
          <div style={{ height: 220 }} role="img" aria-label={`Sold vs max price by month: ${chart.filter((c) => c.revenue).map((c) => `${c.label} ${crc(c.revenue)} of ${crc(c.atMax)}`).join('; ') || 'no sales'}`}>
            <ResponsiveContainer>
              <BarChart data={chart} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barGap={3} barCategoryGap="28%">
                <CartesianGrid vertical={false} stroke={grid} strokeDasharray="3 4" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: axis, fontSize: 11 }} interval={0} />
                <YAxis tickLine={false} axisLine={false} tick={{ fill: axis, fontSize: 11 }} width={48} tickFormatter={(v: number) => shortMoney(v)} />
                <Tooltip formatter={(v: number, n: string) => [crc(v), n]} contentStyle={{ background: 'var(--bg-raised)', border: '1px solid var(--glass-stroke)', borderRadius: 12, fontSize: 12 }} cursor={{ fill: 'rgb(var(--shadow-rgb) / .04)' }} />
                <Bar dataKey="revenue" name="Sold" fill={inTile} radius={[6, 6, 6, 6]} maxBarSize={18} />
                <Bar dataKey="atMax" name="At max price" fill={ghost} radius={[6, 6, 6, 6]} maxBarSize={18} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="home-card inv-report-table" aria-label="Sales by product">
          <div className="head"><h2>By product · {label}</h2><span className="small muted">{lines.length} products</span></div>
          {lines.length === 0 ? <p className="small muted" style={{ margin: 0 }}>No sales of your goods in {label}.</p> : (
            <div className="scroll-box" tabIndex={0} aria-label="Sales by product table">
              <table className="table">
                <thead><tr><th>Product</th><th className="num">Units</th><th className="num">Avg price</th><th className="num">Max price</th><th className="num">Sold</th><th className="num">At max</th><th className="num">Capture</th><th className="num">Profit</th></tr></thead>
                <tbody>
                  {lines.map((x) => <Row key={x.productId} x={x} />)}
                  <tr className="inv-report-total"><td>Total</td><td className="num">{total.qty}</td><td /><td /><td className="num money">{crc(total.revenue)}</td><td className="num money">{crc(total.atMax)}</td><td className="num">{total.atMax ? pct(capture) : '—'}</td><td className="num money">{crc(total.profit)}</td></tr>
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function Row({ x }: { x: SalesLine }) {
  const avg = x.qty ? Math.round(x.revenue / x.qty) : 0;
  const maxEach = x.qty ? Math.round(x.atMax / x.qty) : 0;
  const cap = x.atMax ? x.revenue / x.atMax : 0;
  return (
    <tr>
      <td><span style={{ display: 'grid' }}><b style={{ fontWeight: 600 }}>{x.name}</b>{x.category && <span className="small faint">{x.category}</span>}</span></td>
      <td className="num">{x.qty}</td>
      <td className="num money">{crc(avg)}{x.belowMin > 0 && <span className="h-tag bad" style={{ marginLeft: 6 }} title={`${x.belowMin} sold below the minimum suggested price of ${crc(Math.round(x.atMin / x.qty))}`}>below min</span>}</td>
      <td className="num money faint">{crc(maxEach)}</td>
      <td className="num money">{crc(x.revenue)}</td>
      <td className="num money faint">{crc(x.atMax)}</td>
      <td className="num"><span className="cap-cell"><span className="bar" aria-hidden><span style={{ width: `${Math.min(1, cap) * 100}%`, background: x.belowMin ? 'rgb(var(--loss))' : 'var(--tile)' }} /></span>{pct(cap)}</span></td>
      <td className="num money" style={{ color: x.profit < 0 ? 'rgb(var(--loss))' : undefined }}>{crc(x.profit)}</td>
    </tr>
  );
}

/**
 * Inventory → Investment: every colón put into stock (resale investments, linked to a product) against what
 * the sales brought back. Net profit = what you sold for − what those units cost. ROI = net profit ÷ invested.
 */
export function InvestmentReport() {
  const l = useLedger();
  const today = todayISO();
  const [scope, setScope] = usePersisted<'month' | 'year' | 'all'>('inv.invest.scope', 'all');
  const [mk, setMk] = useState(today.slice(0, 7));
  const [yr, setYr] = useState(today.slice(0, 4));
  const [outC, inC, axis, grid] = useCssVar(['--money-out', '--money-in', '--chart-axis', '--chart-grid']);
  const period = scope === 'month' ? mk : scope === 'year' ? yr : '';
  const { lines, total } = useMemo(() => investmentReport(l.transactions, l.products, period), [l.transactions, l.products, period]);
  const legacy = useMemo(() => stockBoughtAsSpending(l.transactions), [l.transactions]);
  const months = scope === 'year' ? Array.from({ length: 12 }, (_, i) => `${yr}-${String(i + 1).padStart(2, '0')}`) : Array.from({ length: 12 }, (_, i) => shift(scope === 'month' ? mk : today.slice(0, 7), i - 11));
  const chart = investByMonth(l.transactions, months).map((x) => ({ ...x, label: MS[Number(x.month.slice(5)) - 1]! }));
  // Running position: cumulative sold − cumulative invested, over the chart window.
  let run = 0;
  const chartRun = chart.map((c) => ({ ...c, position: (run += c.revenue - c.invested) }));
  const label = scope === 'month' ? `${MN[Number(mk.slice(5)) - 1]} ${mk.slice(0, 4)}` : scope === 'year' ? yr : 'All time';
  const isNow = scope === 'month' ? mk === today.slice(0, 7) : yr === today.slice(0, 4);
  const step = (d: number) => (scope === 'month' ? setMk(shift(mk, d)) : setYr(String(Number(yr) + d)));
  const unlinked = lines.find((x) => !x.productId);
  async function fixLegacy() {
    const cat = await ensureInvestmentCategory(l.categories);
    for (const t of legacy) await saveTransaction({ ...t, categoryId: cat.id, splits: undefined, tags: [...t.tags, 'investment'], updatedAt: Date.now() });
    window.dispatchEvent(new CustomEvent('northstar:toast', { detail: `${legacy.length} stock purchase${legacy.length > 1 ? 's' : ''} moved to Resale investment: no longer counted as spending.` }));
  }

  return (
    <div className="inv-report">
      <div className="inv-report-bar">
        <div className="segmented" role="group" aria-label="Period">
          {(['month', 'year', 'all'] as const).map((s) => <button key={s} aria-pressed={scope === s} onClick={() => setScope(s)}>{scope === s && <span className="seg-pill" />}{s === 'month' ? 'Month' : s === 'year' ? 'Year' : 'All time'}</button>)}
        </div>
        {scope !== 'all' && <><button className="pill-btn" aria-label="Previous" onClick={() => step(-1)}>‹</button>
          <b className="inv-report-period">{label}</b>
          <button className="pill-btn" aria-label="Next" disabled={isNow} onClick={() => step(1)}>›</button></>}
        <span className="small muted" style={{ marginLeft: 'auto' }}>Log stock you buy with Add → Investment (or Restock) and pick the product, so each SKU shows what it cost and what it brought.</span>
      </div>

      {legacy.length > 0 && (
        <div className="stray" role="region" aria-label="Stock purchases counted as spending">
          <div className="stray-head"><b>{legacy.length} earlier stock purchase{legacy.length > 1 ? 's' : ''} ({crc(legacy.reduce((s, t) => s + t.amount, 0))}) count as spending</b>
            <GlassBtn className="btn btn-primary btn-sm" onClick={() => void fixLegacy()}>Move to Resale investment</GlassBtn></div>
          <p className="small muted" style={{ margin: 0 }}>They were logged from Restock before the Resale investment budget line existed, so your budget sees them as spending.</p>
        </div>
      )}

      <div className="inv-report-kpis">
        <div className="home-card"><span className="small muted">Invested <InfoTip text="Cash you put into stock in this period: every Investment movement (and every Restock you logged)." /></span><b className="kpi-big">{crc(total.invested)}</b><span className="small muted">{total.bought} units bought{unlinked?.invested ? <> · {crc(unlinked.invested)} not linked to a product</> : null}</span></div>
        <div className="home-card"><span className="small muted">Sold</span><b className="kpi-big">{crc(total.revenue)}</b><span className="small muted">{total.sold} units · {total.invested ? `${pct(total.payback)} of the investment back` : 'nothing invested in this period'}</span>
          <div className="bar" aria-hidden style={{ height: 6 }}><span style={{ width: `${Math.min(1, total.payback) * 100}%`, background: 'var(--tile)' }} /></div></div>
        <div className="home-card"><span className="small muted">Net profit <InfoTip text="What you sold for minus what those same units cost you (cost + shipping when you sold them). Stock still on the shelf isn't profit yet." /></span><b className="kpi-big" style={{ color: total.profit < 0 ? 'rgb(var(--loss))' : undefined }}>{crc(total.profit)}</b><span className="small muted">margin {total.revenue ? pct(total.profit / total.revenue) : '—'}</span></div>
        <div className="home-card"><span className="small muted">Return on investment <InfoTip text="Net profit ÷ invested. 25% means every ₡1,000 you put into stock has earned ₡250 so far." /></span><b className="kpi-big">{total.invested ? pct(total.roi) : '—'}</b><span className="small muted">on the shelf {crc(total.stockValue)} at cost</span></div>
      </div>

      <div className="inv-report-grid">
        <section className="home-card" aria-label="Invested vs sold by month">
          <div className="head"><h2>Invested vs sold</h2>
            <div className="h-legend"><span><i style={{ background: outC }} />Invested</span><span><i style={{ background: inC }} />Sold</span><span><i style={{ background: 'var(--tile)', height: 2, borderRadius: 1 }} />Running balance</span></div></div>
          <div style={{ height: 220 }} role="img" aria-label={`Invested vs sold by month: ${chartRun.filter((c) => c.invested || c.revenue).map((c) => `${c.label} invested ${crc(c.invested)}, sold ${crc(c.revenue)}`).join('; ') || 'nothing yet'}`}>
            <ResponsiveContainer>
              <ComposedChart data={chartRun} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barGap={3} barCategoryGap="28%">
                <CartesianGrid vertical={false} stroke={grid} strokeDasharray="3 4" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: axis, fontSize: 11 }} interval={0} />
                <YAxis tickLine={false} axisLine={false} tick={{ fill: axis, fontSize: 11 }} width={48} tickFormatter={(v: number) => shortMoney(v)} />
                <ReferenceLine y={0} stroke={axis} />
                <Tooltip formatter={(v: number, n: string) => [crc(v), n]} contentStyle={{ background: 'var(--bg-raised)', border: '1px solid var(--glass-stroke)', borderRadius: 12, fontSize: 12 }} cursor={{ fill: 'rgb(var(--shadow-rgb) / .04)' }} />
                <Bar dataKey="invested" name="Invested" fill={outC} radius={[6, 6, 6, 6]} maxBarSize={18} />
                <Bar dataKey="revenue" name="Sold" fill={inC} radius={[6, 6, 6, 6]} maxBarSize={18} />
                <Line dataKey="position" name="Running balance (sold − invested)" stroke="var(--tile)" strokeWidth={2} dot={false} type="monotone" />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="home-card inv-report-table" aria-label="Investment by product">
          <div className="head"><h2>By product (SKU) · {label}</h2><span className="small muted">{lines.length} products</span></div>
          {lines.length === 0 ? <p className="small muted" style={{ margin: 0 }}>Nothing invested or sold in {label}.</p> : (
            <div className="scroll-box" tabIndex={0} aria-label="Investment by product table">
              <table className="table">
                <thead><tr><th>Product</th><th className="num">Invested</th><th className="num">Bought</th><th className="num">Sold</th><th className="num">Sold for</th><th className="num">Net profit</th><th className="num">ROI</th><th className="num">On shelf</th></tr></thead>
                <tbody>
                  {lines.map((x) => {
                    const roi = x.invested ? x.profit / x.invested : 0;
                    return (
                      <tr key={x.productId || 'none'}>
                        <td><span style={{ display: 'grid' }}><b style={{ fontWeight: 600 }}>{x.name}</b>{x.code && <span className="small faint">{x.code}</span>}</span></td>
                        <td className="num money">{x.invested ? crc(x.invested) : '—'}</td>
                        <td className="num">{x.bought || '—'}</td>
                        <td className="num">{x.sold || '—'}</td>
                        <td className="num money">{x.revenue ? crc(x.revenue) : '—'}</td>
                        <td className="num money" style={{ color: x.profit < 0 ? 'rgb(var(--loss))' : undefined }}>{x.sold ? crc(x.profit) : '—'}</td>
                        <td className="num">{x.invested && x.sold ? <span className="cap-cell"><span className="bar" aria-hidden><span style={{ width: `${Math.max(0, Math.min(1, roi)) * 100}%`, background: roi < 0 ? 'rgb(var(--loss))' : 'var(--tile)' }} /></span>{pct(roi)}</span> : '—'}</td>
                        <td className="num"><span style={{ display: 'grid' }}>{x.stock ? <>{x.stock} <span className="small faint money">{crc(x.stockValue)}</span></> : '—'}</span></td>
                      </tr>
                    );
                  })}
                  <tr className="inv-report-total"><td>Total</td><td className="num money">{crc(total.invested)}</td><td className="num">{total.bought}</td><td className="num">{total.sold}</td><td className="num money">{crc(total.revenue)}</td><td className="num money">{crc(total.profit)}</td><td className="num">{total.invested ? pct(total.roi) : '—'}</td><td className="num money">{crc(total.stockValue)}</td></tr>
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
