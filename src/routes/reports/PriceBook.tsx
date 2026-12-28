/**
 * Reports → Price book: what each thing you buy has cost, from purchases broken into items (Add → "Break it
 * down into items"). A searchable list (rows in one card): last price, lowest and where, average, trend.
 * Pick an item to see its price over time and what each shop charges. Math in domain/pricebook.ts.
 */
import { useMemo, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useLedger } from '../../app/data';
import { Glass, Pill } from '../../design/components';
import { InfoTip } from '../../design/components/InfoTip';
import { PageHeader } from '../../ui/Sheet';
import { buildPriceBook, searchItems, type ItemPrices } from '../../domain/pricebook';
import { formatDateCR } from '../../lib/dates';
import { crc, short, Stat, usePalette } from './kit';
import './subs.css';

const pctText = (x: number) => `${Math.round(Math.abs(x) * 100)}%`;

function TrendPill({ i }: { i: ItemPrices }) {
  if (i.trend === 'new') return <span className="small faint">once</span>;
  if (i.trend === 'steady') return <Pill>steady</Pill>;
  return i.trend === 'up' ? <Pill tone="debt">↑ {pctText(i.change)}</Pill> : <Pill tone="income">↓ {pctText(i.change)}</Pill>;
}

export default function PriceBook() {
  const l = useLedger();
  const book = useMemo(() => buildPriceBook(l.transactions, l.toCRC), [l.transactions, l.toCRC]);
  const [q, setQ] = useState('');
  const [pick, setPick] = useState<string | null>(null);
  const shown = useMemo(() => searchItems(book.items, q), [book.items, q]);
  const sel = book.items.find((i) => i.key === pick) ?? shown[0];
  const rising = book.items.filter((i) => i.trend === 'up').length;
  const tips = book.items.filter((i) => i.cheapestAt).length;
  const few = book.itemised < 5;

  return (
    <div className="fit">
      <PageHeader title="Price book" sub="What the things you buy cost, where they're cheapest, and whether they're going up." />
      <div className="scroll-box fill" tabIndex={0} aria-label="Price book">
        <div className="rq-page">
          <Glass strong pad={16} className="rq-stats">
            <Stat label="Items" value={String(book.items.length)} note={`from ${book.itemised} itemised purchase${book.itemised === 1 ? '' : 's'}`} />
            <Stat label="Going up" value={String(rising)} note="last price above its average" tone={rising ? 'var(--debt)' : undefined} />
            <Stat label="Cheaper somewhere" value={String(tips)} note="bought in 2+ shops, one is cheaper" />
            <Stat label="Latest" value={book.items.length ? formatDateCR(book.items.reduce((m, i) => (i.last.date > m ? i.last.date : m), '')) : '—'} note="last itemised purchase" />
          </Glass>

          {few && (
            <Glass strong pad={16} className="rep-card">
              <h2 className="card-h" style={{ margin: 0 }}>{book.itemised ? 'Add a few more itemised purchases' : 'Start your price book'}</h2>
              <p className="small muted" style={{ margin: 0 }}>
                When you add a purchase, tap <b>+ Add</b>, then <b>Break it down into items</b>, and give each item a name and its price
                (rice, coffee, eggs 30…). Name the shop in the description. Every time you buy the same item again, its price lands here,
                so you can see the cheapest shop and what's going up. Names are matched without accents or capitals.
              </p>
            </Glass>
          )}

          {book.items.length > 0 && (
            <div className="sw-two">
              <Glass strong pad={16} className="rep-card">
                <div className="rep-head">
                  <h2 className="card-h">Every item</h2>
                  <input className="input sw-search" type="search" placeholder="Search an item or a shop" aria-label="Search the price book" value={q} onChange={(e) => setQ(e.target.value)} />
                </div>
                {!shown.length ? <p className="small muted" style={{ margin: 0 }}>Nothing matches “{q}”.</p> : (
                  <div className="sw-rows" role="table" aria-label="Prices by item">
                    <div className="pb-row sw-headrow" role="row"><span role="columnheader">Item</span><span role="columnheader" className="r">Last</span><span role="columnheader" className="r">Lowest</span><span role="columnheader" className="r">Average</span><span role="columnheader" className="r">Trend</span></div>
                    {shown.map((i) => (
                      <button key={i.key} type="button" role="row" className={`pb-row ${sel?.key === i.key ? 'on' : ''}`} aria-pressed={sel?.key === i.key} onClick={() => setPick(i.key)}>
                        <span role="cell" className="sw-name"><b title={i.name}>{i.name}</b><span className="small faint">{i.count}× · {i.last.shop} · {formatDateCR(i.last.date)}</span></span>
                        <span role="cell" className="r money">{crc(i.last.price)}</span>
                        <span role="cell" className="r"><span className="money">{crc(i.lowest.price)}</span><br /><span className="small faint" title={i.lowest.shop}>{i.lowest.shop}</span></span>
                        <span role="cell" className="r money">{crc(i.average)}</span>
                        <span role="cell" className="r"><TrendPill i={i} /></span>
                      </button>
                    ))}
                  </div>
                )}
              </Glass>
              {sel && <ItemDetail i={sel} />}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ItemDetail({ i }: { i: ItemPrices }) {
  const pal = usePalette();
  const data = i.points.map((p) => ({ date: p.date, label: formatDateCR(p.date).slice(0, 5) + '/' + p.date.slice(2, 4), price: p.price / 100, shop: p.shop }));
  const axis = { tick: { fill: pal.axis, fontSize: 12 }, axisLine: false, tickLine: false } as const;
  return (
    <Glass strong pad={16} className="rep-card sw-side" role="region" aria-label={`${i.name}: price over time`}>
      <div className="rep-head"><h2 className="card-h">{i.name}</h2><span className="small faint">{i.count} time{i.count === 1 ? '' : 's'}</span></div>
      <div style={{ height: 180 }} role="img" aria-label={`Prices: ${i.points.map((p) => `${formatDateCR(p.date)} ${crc(p.price)} at ${p.shop}`).join('; ')}`}>
        <ResponsiveContainer>
          <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke={pal.grid} vertical={false} />
            <XAxis dataKey="label" {...axis} minTickGap={16} />
            <YAxis {...axis} width={64} domain={['auto', 'auto']} tickFormatter={(v: number) => (v < 100_000 ? crc(v * 100) : short(v * 100))} />
            <Tooltip formatter={(v: number) => crc(v * 100)} labelFormatter={(_, p) => { const x = p?.[0]?.payload as { date: string; shop: string } | undefined; return x ? `${formatDateCR(x.date)} · ${x.shop}` : ''; }} />
            <Line dataKey="price" name="Price" stroke={pal.accent} strokeWidth={2.5} dot={{ r: 3 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <dl className="pb-facts">
        <div><dt>Last</dt><dd><b className="money">{crc(i.last.price)}</b> <span className="small faint">{i.last.shop}, {formatDateCR(i.last.date)}</span></dd></div>
        <div><dt>Lowest</dt><dd><b className="money">{crc(i.lowest.price)}</b> <span className="small faint">{i.lowest.shop}, {formatDateCR(i.lowest.date)}</span></dd></div>
        <div><dt>Average <InfoTip text="The average of every price you logged for this item. The trend compares the last price with the average of the ones before it: more than 3% higher is going up, more than 3% lower is going down." /></dt><dd><b className="money">{crc(i.average)}</b></dd></div>
      </dl>
      {i.cheapestAt
        ? <p className="small" style={{ margin: 0 }}>Cheapest at <b>{i.cheapestAt.shop}</b>: <span className="money">{crc(i.cheapestAt.average)}</span> on average, <b className="money" style={{ color: 'var(--income)' }}>{crc(i.cheapestAt.saves)}</b> less than elsewhere each time.</p>
        : <p className="small muted" style={{ margin: 0 }}>{i.shops.length < 2 ? 'Bought in one shop so far. Log it from another shop to compare.' : 'Every shop charged about the same.'}</p>}
      {i.shops.length > 1 && (
        <ul className="sw-list">{i.shops.map((s) => <li key={s.shop}><span>{s.shop}<br /><span className="small faint">{s.count}× · last {formatDateCR(s.last)}</span></span><span className="money">{crc(s.average)}</span></li>)}</ul>
      )}
    </Glass>
  );
}
