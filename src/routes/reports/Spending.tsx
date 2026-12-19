/**
 * Spending (v0.39): what you spend on, drilled from group → category → place → the movements
 * themselves; how each category moves month to month; where you spend most often; and a calendar of
 * expensive and no-spend days. Living costs only (purchases, bills, interest; refunds lower them).
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, CartesianGrid, Cell, ComposedChart, Legend, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChevronRight } from 'lucide-react';
import { Glass, Segmented } from '../../design/components';
import { InfoTip } from '../../design/components/InfoTip';
import { csvMoney, monthsBetween, previousRange, runQuery, shiftMk, spendingByDay, topN, type Entry, type QueryRow } from '../../domain/reportQuery';
import { formatDateCR } from '../../lib/dates';
import { crc, Empty, mLabel, pct, rangeText, ReportHeader, short, trimLead, usePalette, useReport } from './kit';

type Level = { group?: string; cat?: string; place?: string };
const DAYS = ['Mon', '', 'Wed', '', 'Fri', '', 'Sun'];

export default function Spending() {
  const rep = useReport('last-3');
  const { range, entries, labels, today } = rep;
  const pal = usePalette();
  const [lv, setLv] = useState<Level>({});
  const [trendBy, setTrendBy] = useState<'category' | 'group'>('category');
  const months = monthsBetween(range.from, range.to).length;

  // ── Breakdown with drill-down ─────────────────────────────────────────
  const inGroup = (e: Entry) => (lv.group === undefined ? true : (labels.category(e.categoryId ?? '')?.group ?? '-') === lv.group || (lv.group === '-' && !e.categoryId));
  const filter = (e: Entry) => inGroup(e) && (lv.cat === undefined || (e.categoryId ?? '-') === lv.cat) && (lv.place === undefined || (e.place || '-') === lv.place);
  const split = lv.place !== undefined ? 'none' : lv.cat !== undefined ? 'place' : lv.group !== undefined ? 'category' : 'group';
  const now = useMemo(() => runQuery(entries, { range, measure: 'living', split, filter }, labels), [entries, range, split, labels, lv]); // eslint-disable-line react-hooks/exhaustive-deps
  const before = useMemo(() => runQuery(entries, { range: previousRange(range), measure: 'living', split, filter }, labels), [entries, range, split, labels, lv]); // eslint-disable-line react-hooks/exhaustive-deps
  const prevOf = new Map(before.rows.map((r) => [r.key, r.total]));
  const slices = topN(now.rows.filter((r) => r.total > 0), 7);
  const movements = useMemo(() => (lv.place === undefined ? [] : entries.filter((e) => e.kind === 'living' && e.month >= range.from && e.month <= range.to && filter(e)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 40)), [entries, range, lv]); // eslint-disable-line react-hooks/exhaustive-deps
  const crumbs: { label: string; to: Level }[] = [{ label: 'All spending', to: {} }];
  if (lv.group !== undefined) crumbs.push({ label: lv.group === '-' ? 'No group' : lv.group, to: { group: lv.group } });
  if (lv.cat !== undefined) crumbs.push({ label: lv.cat === '-' ? 'No category' : labels.category(lv.cat)?.name ?? 'Category', to: { group: lv.group, cat: lv.cat } });
  if (lv.place !== undefined) crumbs.push({ label: movements[0]?.description.trim() || 'No description', to: lv });
  const drill = (r: QueryRow) => {
    if (r.key === '__rest') return;
    if (split === 'group') setLv({ group: r.key });
    else if (split === 'category') setLv({ ...lv, cat: r.key });
    else if (split === 'place') setLv({ ...lv, place: r.key });
  };

  // ── Trends ────────────────────────────────────────────────────────────
  const trendRange = months >= 3 ? range : { from: shiftMk(range.to, -5), to: range.to };
  const tr = useMemo(() => runQuery(entries, { range: trendRange, measure: 'living', split: trendBy }, labels), [entries, trendRange.from, trendRange.to, trendBy, labels]); // eslint-disable-line react-hooks/exhaustive-deps
  const series = topN(tr.rows.filter((r) => r.total > 0), 6);
  const trendData = trimLead(tr.months.map((mk) => {
    const row: Record<string, number | string> = { mk, label: mLabel(mk) };
    let total = 0;
    for (const s of series) { const v = Math.max(0, s.byMonth.get(mk) ?? 0); row[s.key] = v / 100; total += v; }
    row.total = total;
    return row;
  }), (r) => !r.total).map((row, i, all) => {
    const w = all.slice(Math.max(0, i - 2), i + 1);
    return { ...row, avg: Math.round(w.reduce((s, x) => s + (x.total as number), 0) / w.length) / 100 };
  });

  // ── Places ────────────────────────────────────────────────────────────
  const places = useMemo(() => {
    const q = runQuery(entries, { range, measure: 'living', split: 'place', filter: (e) => !!e.place && !e.costOfDebt }, labels);
    const last = new Map<string, string>(), first = new Map<string, string>();
    for (const e of entries) if (e.kind === 'living' && e.place && e.month >= range.from && e.month <= range.to) {
      if (!last.has(e.place) || e.date > last.get(e.place)!) last.set(e.place, e.date);
      if (!first.has(e.place) || e.date < first.get(e.place)!) first.set(e.place, e.date);
    }
    return q.rows.filter((r) => r.total > 0).slice(0, 15).map((r) => ({ ...r, last: last.get(r.key) ?? '', first: first.get(r.key) ?? '' }));
  }, [entries, range, labels]);
  const placesTotal = places.reduce((s, p) => s + p.total, 0) || 1;

  // ── Calendar heatmap (up to 26 weeks ending with the range) ───────────
  const heat = useMemo(() => {
    const endMonth = range.to;
    const end = endMonth === today.slice(0, 7) ? today : `${endMonth}-${String(new Date(Date.UTC(Number(endMonth.slice(0, 4)), Number(endMonth.slice(5)), 0)).getUTCDate()).padStart(2, '0')}`;
    let start = `${range.from}-01`;
    const min = new Date(`${end}T00:00:00Z`); min.setUTCDate(min.getUTCDate() - 26 * 7 + 1);
    if (start < min.toISOString().slice(0, 10)) start = min.toISOString().slice(0, 10);
    const s = new Date(`${start}T00:00:00Z`); s.setUTCDate(s.getUTCDate() - ((s.getUTCDay() + 6) % 7)); // back to Monday
    return { ...spendingByDay(entries, s.toISOString().slice(0, 10), end), start, end };
  }, [entries, range, today]);
  const topDay = heat.days.reduce((a, b) => (b.amount > a.amount ? b : a), heat.days[0] ?? { date: '', amount: 0, level: 0 });
  const inRange = heat.days.filter((d) => d.date >= heat.start);
  const spendDays = inRange.filter((d) => d.amount > 0).length;

  const csv = () => [
    ['Period', rangeText(range)], ['Level', crumbs.map((c) => c.label).join(' > ')], [],
    ['Name', 'Total (CRC)', 'Per month', 'Share %', 'Period before'],
    ...now.rows.map((r) => [r.label, csvMoney(r.total), csvMoney(r.total / months), Math.round((r.total / (now.total || 1)) * 100), csvMoney(prevOf.get(r.key) ?? 0)]),
    [], ['Trend', ...tr.months],
    ...tr.rows.map((r) => [r.label, ...tr.months.map((m) => csvMoney(r.byMonth.get(m) ?? 0))]),
    [], ['Place', 'Visits', 'Total', 'Average', 'First', 'Last'],
    ...places.map((p) => [p.label, p.count, csvMoney(p.total), csvMoney(p.total / p.count), p.first, p.last]),
  ];

  const deltaText = (r: QueryRow) => {
    const b = prevOf.get(r.key);
    if (!b) return <span className="small faint">new</span>;
    const d = r.total - b; const rel = b ? d / b : 0;
    if (Math.abs(rel) < 0.03) return <span className="small faint">≈ same</span>;
    return <span className="small" style={{ color: d > 0 ? 'var(--expense)' : 'var(--income)' }}>{d > 0 ? '▲' : '▼'} {pct(Math.abs(rel))}</span>;
  };

  return (
    <div className="fit">
      <ReportHeader title="Spending" sub={<>What you spend on, how it moves, where and when · {rangeText(range)}</>} rep={rep} csv={csv} />
      <div className="scroll-box fill print-area" tabIndex={0} aria-label="Spending report">
        <div className="rq-page">
          <Glass strong pad={16} className="rep-card">
            <div className="rep-head">
              <h2 className="card-h">Breakdown <InfoTip text="Living costs in the period, by group. Click a slice or a row to go a level down: group → category → place → the movements. The arrow compares with the period of the same length just before." /></h2>
              <nav className="rq-crumbs" aria-label="Drill-down level">
                {crumbs.map((c, i) => (
                  <span key={i}>{i > 0 && <ChevronRight size={13} aria-hidden />}{i < crumbs.length - 1 ? <button type="button" className="linkish" onClick={() => setLv(c.to)}>{c.label}</button> : <b>{c.label}</b>}</span>
                ))}
              </nav>
            </div>
            {now.total <= 0 && !movements.length ? <Empty>No spending in {rangeText(range)}{crumbs.length > 1 ? ' at this level' : ''}.</Empty> : lv.place !== undefined ? (
              <div className="rq-moves">
                {movements.map((e, i) => (
                  <Link key={`${e.txId}-${i}`} className="rq-move" to={`/transactions?q=${encodeURIComponent(e.description)}&month=${e.month}`}>
                    <span className="small faint">{formatDateCR(e.date)}</span><span className="nm">{e.description || '—'}</span><b className="money">{crc(e.amount)}</b>
                  </Link>
                ))}
                <p className="small muted" style={{ margin: 0 }}>{now.count} movements · {crc(now.total)} · avg {crc(now.total / Math.max(1, now.count))}</p>
              </div>
            ) : (
              <div className="rq-break">
                <div className="rq-donut">
                  <ResponsiveContainer>
                    <PieChart>
                      <Pie data={slices.map((s) => ({ name: s.label, value: s.total / 100, key: s.key }))} dataKey="value" innerRadius="58%" outerRadius="92%" paddingAngle={1} stroke="none" isAnimationActive={false}
                        onClick={(_, i) => drill(slices[i]!)} cursor="pointer">
                        {slices.map((s, i) => <Cell key={s.key} fill={s.key === '__rest' ? pal.faint : pal.series[i % pal.series.length]} />)}
                      </Pie>
                      <Tooltip formatter={(v: number) => crc(v * 100)} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="rq-donut-mid"><b className="money">{short(now.total)}</b><span className="small faint">{short(now.total / months)}/month</span></div>
                </div>
                <div className="rq-rows">
                  {now.rows.filter((r) => r.total !== 0).map((r) => {
                    const i = slices.findIndex((s) => s.key === r.key);
                    const color = i >= 0 ? pal.series[i % pal.series.length] : pal.faint;
                    return (
                      <button key={r.key} type="button" className="rq-row" onClick={() => drill(r)} title={`${r.label}: ${crc(r.total)} in ${r.count} movements`}>
                        <span className="sw" style={{ background: color }} aria-hidden />
                        <span className="nm">{r.label}<span className="track" aria-hidden><i style={{ width: `${Math.max(0, r.total / (now.rows[0]?.total || 1)) * 100}%`, background: color }} /></span></span>
                        <b className="money">{crc(r.total)}</b>
                        <span className="small faint rq-num">{pct(r.total / (now.total || 1))}</span>
                        <span className="rq-num">{deltaText(r)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </Glass>

          <Glass strong pad={16} className="rep-card">
            <div className="rep-head"><h2 className="card-h">Trends <InfoTip text="Living costs each month, stacked by your biggest categories (or groups). The line is the 3-month moving average of the total." /></h2>
              <Segmented label="Trend by" value={trendBy} onChange={setTrendBy} options={[{ value: 'category', label: 'Categories' }, { value: 'group', label: 'Groups' }]} /></div>
            {tr.total <= 0 ? <Empty>Nothing to show yet.</Empty> : (
              <div style={{ height: 300 }}>
                <ResponsiveContainer>
                  <ComposedChart data={trendData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke={pal.grid} vertical={false} />
                    <XAxis dataKey="label" tick={{ fill: pal.axis, fontSize: 12 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: pal.axis, fontSize: 12 }} axisLine={false} tickLine={false} width={52} tickFormatter={(v: number) => short(v * 100)} />
                    <Tooltip formatter={(v: number) => crc(v * 100)} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    {series.map((s, i) => <Bar key={s.key} dataKey={s.key} name={s.label} stackId="a" fill={s.key === '__rest' ? pal.faint : pal.series[i % pal.series.length]} />)}
                    <Line dataKey="avg" name="3-month average" stroke={pal.axis} strokeDasharray="4 3" strokeWidth={2} dot={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            )}
          </Glass>

          <div className="rq-two">
            <Glass strong pad={16} className="rep-card">
              <div className="rep-head"><h2 className="card-h">Places <InfoTip text="Where your living costs go, grouped by description (different spellings of the same shop count together). Interest and fees are left out. Click a place to open its movements." /></h2><span className="small faint">top {places.length}</span></div>
              {!places.length ? <Empty>Add descriptions to your purchases to see this.</Empty> : (
                <div className="rq-table-wrap">
                  <table className="rq-table">
                    <thead><tr><th>Place</th><th className="r">Visits</th><th className="r">Total</th><th className="r">Avg ticket</th><th className="r">Last</th></tr></thead>
                    <tbody>{places.map((p) => (
                      <tr key={p.key}>
                        <td><Link to={`/transactions?q=${encodeURIComponent(p.label)}`}>{p.label}</Link><span className="track" aria-hidden><i style={{ width: `${(p.total / placesTotal) * 100}%` }} /></span></td>
                        <td className="r">{p.count}</td><td className="r money">{crc(p.total)}</td><td className="r money">{crc(p.total / p.count)}</td><td className="r small faint">{p.last ? formatDateCR(p.last) : ''}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
            </Glass>

            <Glass strong pad={16} className="rep-card">
              <div className="rep-head"><h2 className="card-h">Spending calendar <InfoTip text="Each square is a day, darker when you spent more (by quarter of your spending days). Blank squares are no-spend days. Imported month totals with no real day are left out. Up to 26 weeks." /></h2></div>
              {!spendDays ? <Empty>Log purchases with their real date to see your days.</Empty> : <>
                <div className="rq-heat-wrap">
                  <div className="rq-heat-days" aria-hidden>{DAYS.map((d, i) => <span key={i}>{d}</span>)}</div>
                  <div className="rq-heat" role="img" aria-label={`${spendDays} spending days and ${inRange.length - spendDays} no-spend days`}>
                    {heat.days.map((d) => <span key={d.date} className={`hm l${d.level} ${d.date < heat.start ? 'out' : ''}`} title={`${formatDateCR(d.date)}: ${d.amount > 0 ? crc(d.amount) : 'no spending'}`} />)}
                  </div>
                </div>
                <p className="small" style={{ margin: 0 }}><b>{inRange.length - spendDays}</b> no-spend days out of {inRange.length}{topDay.amount > 0 && <> · most expensive: <b>{formatDateCR(topDay.date)}</b> ({crc(topDay.amount)})</>}.</p>
                <span className="rq-heat-key small faint" aria-hidden>Less <i className="hm l0" /><i className="hm l1" /><i className="hm l2" /><i className="hm l3" /><i className="hm l4" /> More</span>
              </>}
            </Glass>
          </div>
        </div>
      </div>
    </div>
  );
}
