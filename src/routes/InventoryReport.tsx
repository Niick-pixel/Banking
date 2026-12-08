/**
 * Inventory → Sales report: only your goods (sales of inventory products), for a month or
 * a year. What you sold vs what the max suggested price would have brought, the profit,
 * and which products went for less than the minimum suggested price.
 */
import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useLedger } from '../app/data';
import { usePref } from '../app/prefs';
import { usePersisted } from '../app/persist';
import { useCssVar } from '../app/theme';
import { InfoTip } from '../design/components/InfoTip';
import { shortMoney } from '../design/components';
import { sales, salesByMonth, salesReport, type SalesLine } from '../domain/inventory';
import { formatMoney } from '../lib/money';
import { todayISO } from '../lib/dates';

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
        <div className="segmented" role="group" aria-label="Period">
          {(['month', 'year'] as const).map((s) => <button key={s} aria-pressed={scope === s} onClick={() => setScope(s)}>{scope === s && <span className="seg-pill" />}{s === 'month' ? 'Month' : 'Year'}</button>)}
        </div>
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
