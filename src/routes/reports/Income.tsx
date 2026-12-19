/**
 * Income (v0.39): where money comes from, month by month, and how steady each source is.
 * Steadiness = median absolute deviation ÷ median of the months it came in (0 = identical every month).
 */
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Glass } from '../../design/components';
import { InfoTip } from '../../design/components/InfoTip';
import { csvMoney, monthsBetween, previousRange, runQuery, shiftMk, steadiness, topN } from '../../domain/reportQuery';
import { crc, Empty, mLabel, pct, rangeText, ReportHeader, short, Stat, trimLead, usePalette, useReport } from './kit';

export default function Income() {
  const rep = useReport('last-12');
  const { range, entries, labels } = rep;
  const pal = usePalette();
  const months = monthsBetween(range.from, range.to);
  const q = useMemo(() => runQuery(entries, { range, measure: 'income', split: 'category' }, labels), [entries, range, labels]);
  const prev = useMemo(() => runQuery(entries, { range: previousRange(range), measure: 'income', split: 'none' }, labels), [entries, range, labels]);
  const trendRange = months.length >= 3 ? range : { from: shiftMk(range.to, -5), to: range.to };
  const tq = useMemo(() => runQuery(entries, { range: trendRange, measure: 'income', split: 'category' }, labels), [entries, trendRange.from, trendRange.to, labels]); // eslint-disable-line react-hooks/exhaustive-deps
  const series = topN(tq.rows.filter((r) => r.total > 0), 5, 'Other income');
  const data = trimLead(tq.months.map((mk) => {
    const row: Record<string, number | string> = { mk, label: mLabel(mk) };
    for (const s of series) row[s.key] = Math.max(0, s.byMonth.get(mk) ?? 0) / 100;
    return row;
  }), (r) => series.every((s) => !r[s.key]));
  const monthly = months.map((mk) => q.rows.reduce((s, r) => s + (r.byMonth.get(mk) ?? 0), 0));
  const all = steadiness(monthly);
  const withIncome = monthly.filter((x) => x > 0).length;
  const main = q.rows[0];
  const mainShare = main && q.total > 0 ? main.total / q.total : 0;
  const best = months.reduce<{ mk: string; v: number } | null>((b, mk, i) => (!b || monthly[i]! > b.v ? { mk, v: monthly[i]! } : b), null);
  const d = prev.total ? (q.total - prev.total) / prev.total : null;

  const csv = () => [
    ['Period', rangeText(range)], [],
    ['Source', 'Total (CRC)', 'Share %', 'Months', 'Median month', 'Steadiness', ...months],
    ...q.rows.map((r) => { const st = steadiness(months.map((m) => r.byMonth.get(m) ?? 0)); return [r.label, csvMoney(r.total), Math.round((r.total / (q.total || 1)) * 100), [...r.byMonth.values()].filter((v) => v > 0).length, csvMoney(st.median), st.label, ...months.map((m) => csvMoney(r.byMonth.get(m) ?? 0))]; }),
    ['Total', csvMoney(q.total), 100, withIncome, csvMoney(all.median), all.label, ...monthly.map(csvMoney)],
  ];

  return (
    <div className="fit">
      <ReportHeader title="Income" sub={<>Where money comes from and how steady it is · {rangeText(range)}</>} rep={rep} csv={csv} />
      <div className="scroll-box fill print-area" tabIndex={0} aria-label="Income report">
        <div className="rq-page">
          <Glass strong pad={16} className="rq-stats">
            <Stat label="Earned" value={crc(q.total)} tone="var(--income)" note={d !== null && Math.abs(d) >= 0.01 ? <span style={{ color: d > 0 ? 'var(--income)' : 'var(--expense)' }}>{d > 0 ? '▲' : '▼'} {pct(Math.abs(d))} vs period before</span> : undefined} />
            <Stat label="Per month" value={crc(q.total / Math.max(1, months.length))} note={`median ${crc(all.median)}`} />
            <Stat label="Steadiness" value={all.label} note={all.label !== '—' ? `months vary ±${pct(all.spread)} around the median` : 'needs 2 months'} />
            <Stat label="Main source" value={main?.label ?? '—'} note={main ? `${pct(mainShare)} of income` : undefined} />
            {best && best.v > 0 && months.length > 1 && <Stat label="Best month" value={mLabel(best.mk)} note={crc(best.v)} />}
          </Glass>

          <Glass strong pad={16} className="rep-card">
            <div className="rep-head"><h2 className="card-h">Month by month <InfoTip text="Income each month by source. Refunds are not income (they lower spending) and money people lend you is not income (you owe it)." /></h2></div>
            {tq.total <= 0 ? <Empty>No income logged yet.</Empty> : (
              <div style={{ height: 280 }}>
                <ResponsiveContainer>
                  <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke={pal.grid} vertical={false} />
                    <XAxis dataKey="label" tick={{ fill: pal.axis, fontSize: 12 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: pal.axis, fontSize: 12 }} axisLine={false} tickLine={false} width={52} tickFormatter={(v: number) => short(v * 100)} />
                    <Tooltip formatter={(v: number) => crc(v * 100)} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    {series.map((s, i) => <Bar key={s.key} dataKey={s.key} name={s.label} stackId="a" fill={s.key === '__rest' ? pal.faint : i === 0 ? pal.income : pal.series[i % pal.series.length]} />)}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </Glass>

          <Glass strong pad={16} className="rep-card">
            <div className="rep-head"><h2 className="card-h">Sources <InfoTip text="Each income category in the period: its total, share, the months it came in, and how steady it is (Steady: within 10% of its median month; Varies: within 30%; Irregular: more)." /></h2></div>
            {!q.rows.length ? <Empty>No income in {rangeText(range)}.</Empty> : (
              <div className="rq-table-wrap">
                <table className="rq-table">
                  <thead><tr><th>Source</th><th className="r">Total</th><th className="r">Share</th><th className="r">Months</th><th className="r">Typical month</th><th>Steadiness</th></tr></thead>
                  <tbody>{q.rows.map((r) => {
                    const st = steadiness(months.map((m) => r.byMonth.get(m) ?? 0));
                    return (
                      <tr key={r.key}>
                        <td>{r.key !== '-' ? <Link to={`/transactions?cat=${r.key}`}>{r.label}</Link> : r.label}<span className="track" aria-hidden><i style={{ width: `${(r.total / (q.rows[0]?.total || 1)) * 100}%`, background: 'var(--income)' }} /></span></td>
                        <td className="r money">{crc(r.total)}</td><td className="r">{pct(r.total / (q.total || 1))}</td>
                        <td className="r">{[...r.byMonth.values()].filter((v) => v > 0).length} / {months.length}</td>
                        <td className="r money">{crc(st.median)}</td><td>{st.label}</td>
                      </tr>
                    );
                  })}</tbody>
                </table>
              </div>
            )}
          </Glass>
        </div>
      </div>
    </div>
  );
}
