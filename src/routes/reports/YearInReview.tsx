/**
 * Year in review (v0.62): a whole year on one page. Four headline cards (money in, living costs, saved, net
 * worth), where the money went, month by month, debts, and a few plain highlights. The math is in
 * domain/yearreview.ts, from the same month flows as Home and Reports, so the numbers agree.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Sparkles } from 'lucide-react';
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { InfoTip } from '../../design/components/InfoTip';
import { GlassBtn } from '../../design/liquid';
import { PageHeader } from '../../ui/Sheet';
import { budgetGrid } from '../../domain/statements';
import { defaultReviewYear, reviewYears, yearReview } from '../../domain/yearreview';
import { crc, mLong, pct, short, usePalette, useReport } from './kit';
import './yearReview.css';

const MS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SPEND = ['Fixed', 'Living', 'Discretionary', 'Debt Service'];
const CAT_FILLS = ['var(--cat-1)', 'var(--cat-2)', 'var(--cat-3)', 'var(--cat-4)', 'var(--cat-5)'];
const TOP = 7;
/** Bills and debts aren't shopping: left out of "biggest purchase" and "most frequent shop". */
const NOT_SHOPPING = ['Fixed', 'Debt Service'];
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${crc(Math.abs(n))}`;
const monthOf = (mk: string) => MONTH[Number(mk.slice(5)) - 1]!;

export default function YearInReview() {
  const rep = useReport();
  const { l, entries, labels, today } = rep;
  const pal = usePalette();
  const years = useMemo(() => reviewYears(l.flows, today), [l.flows, today]);
  const [picked, setYear] = useState(() => defaultReviewYear(today));
  const year = Math.min(Math.max(picked, years[0]!), years.at(-1)!);
  const idx = years.indexOf(year);

  const r = useMemo(() => {
    const range = { from: `${year}-01`, to: `${year}-12` };
    const grid = l.budgets.length ? budgetGrid(entries, l.budgets, range, labels, (id) => SPEND.includes(l.category.get(id)?.group ?? '')) : undefined;
    return yearReview({
      year, today, flows: l.flows, entries, transactions: l.transactions, grid,
      categoryName: (id) => l.category.get(id)?.name,
      isPurchase: (id) => !id || !NOT_SHOPPING.includes(l.category.get(id)?.group ?? ''),
      netWorth: { accounts: l.accounts, snapshots: l.snapshots, transactions: l.transactions, debts: l.debts, installments: l.installments, toCRC: l.toCRC },
    });
  }, [l, entries, labels, year, today]);

  const span = r.partial ? `${monthOf(r.window.from)}${r.window.from !== r.window.to ? ` to ${monthOf(r.window.to)}` : ''} ${year}` : String(year);
  const nav = (
    <span className="month-nav no-print">
      <GlassBtn className="btn btn-sm" aria-label="Previous year" disabled={idx <= 0} onClick={() => setYear(years[idx - 1]!)}><ChevronLeft size={15} /></GlassBtn>
      <b style={{ minWidth: 52, textAlign: 'center' }}>{year}</b>
      <GlassBtn className="btn btn-sm" aria-label="Next year" disabled={idx >= years.length - 1} onClick={() => setYear(years[idx + 1]!)}><ChevronRight size={15} /></GlassBtn>
    </span>
  );

  return (
    <div className="fit">
      <PageHeader title="Year in review" sub={r.empty ? 'Your year at a glance.' : `${span} at a glance: what came in, where it went, and what changed.`}>
        {nav}
        <GlassBtn className="btn btn-sm no-print" onClick={() => window.print()}>Print / PDF</GlassBtn>
      </PageHeader>
      {r.empty ? <EmptyYear year={year} /> : (
        <div className="scroll-box fill print-area yr-scroll" tabIndex={0} aria-label={`${year} in review`}>
          <div className="yr-page">
            <div className="kpi-row">
              <section className="home-card lg-card kpi yr-kpi">
                <div className="kpi-top"><span className="kpi-label">Money in</span>{r.prev && <Trend now={r.income} before={r.prev.income} good="up" year={year} />}</div>
                <div className="kpi-val money">{crc(r.income)}</div>
                <div className="kpi-sub">{crc(r.income / r.months)} a month · {r.partial ? `${MS[Number(r.window.from.slice(5)) - 1]}${r.months > 1 ? ` to ${MS[Number(r.window.to.slice(5)) - 1]}` : ''}` : '12 months'}</div>
              </section>
              <section className="home-card lg-card kpi yr-kpi">
                <div className="kpi-top"><span className="kpi-label">Living costs</span>{r.prev && <Trend now={r.living} before={r.prev.living} good="down" year={year} />}</div>
                <div className="kpi-val money">{crc(r.living)}</div>
                <div className="kpi-sub">{crc(r.living / r.months)} a month</div>
              </section>
              <section className="home-card lg-card kpi yr-kpi">
                <div className="kpi-top"><span className="kpi-label">Saved</span><InfoTip text="Money in minus living costs: what the year left you to save, pay debts or keep. Paying old debt, savings and stock are not living costs." /></div>
                <div className="kpi-val money" style={r.saved < 0 ? { color: 'var(--expense)' } : undefined}>{signed(r.saved)}</div>
                <div className="kpi-sub">{r.income > 0 ? <><b>{pct(r.savingsRate)}</b> of money in</> : 'nothing came in'}</div>
              </section>
              <section className="home-card lg-card kpi yr-kpi">
                <div className="kpi-top"><span className="kpi-label">Net worth</span><InfoTip text="What you own minus what you owe, at the start and at the end of the period. Dollars are converted at today's rate." /></div>
                {r.netWorth ? <>
                  <div className="kpi-val money">{signed(r.netWorth.change)}</div>
                  <div className="kpi-sub" title={`From ${r.netWorth.startLabel} to ${r.netWorth.endLabel}`}>{short(r.netWorth.start)} → {short(r.netWorth.end)}</div>
                </> : <><div className="kpi-val">—</div><div className="kpi-sub">Add your accounts to see it</div></>}
              </section>
            </div>

            <div className="home-row yr-row">
              <section className="home-card lg-card span-8" aria-label="Month by month">
                <div className="head"><h2>Month by month <InfoTip text="Money in and living costs for each month. The number under a month is what was left (money in minus living costs)." /></h2>
                  <span className="rep-legend small"><i className="lg in" />Money in <i className="lg out" />Living costs</span></div>
                <MonthBars bars={r.bars} />
                <p className="small muted yr-none">
                  {r.best && <>Best month: <b>{monthOf(r.best.month)}</b>, with {crc(r.best.net)} more coming in than going out. </>}
                  {r.worst && (r.worst.net < 0
                    ? <>Hardest: <b>{monthOf(r.worst.month)}</b>, when living costs were {crc(-r.worst.net)} more than what came in.</>
                    : <>Tightest: <b>{monthOf(r.worst.month)}</b>, with only {crc(r.worst.net)} left.</>)}
                </p>
              </section>

              <section className="home-card lg-card span-4" aria-label="Highlights">
                <div className="head"><h2>Highlights</h2></div>
                {r.highlights.length === 0 ? <p className="small muted yr-none">Keep logging and the year's stories show up here.</p> : (
                  <ul className="yr-highlights">{r.highlights.map((h) => <li key={h.key}><Sparkles size={14} aria-hidden /><span>{h.text}</span></li>)}</ul>
                )}
              </section>
            </div>

            <div className="home-row yr-row">
              <section className="home-card lg-card span-8" aria-label="Where the money went">
                <div className="head"><h2>Where the money went <InfoTip text={`Living costs by category${r.prev ? `, against the same months of ${year - 1}` : ''}. The same numbers as Home's Spend by category, added up over the year.`} /></h2>
                  <Link className="link-sm" to="/reports/spending">Spending report</Link></div>
                {r.categories.length === 0 ? <p className="small muted yr-none">No living costs with a category yet.</p> : (
                  <div className="yr-cats">
                    <div className="yr-cat-chart" aria-hidden>
                      <ResponsiveContainer>
                        <BarChart data={r.categories.slice(0, TOP).map((c) => ({ name: c.name, v: c.total / 100 }))} layout="vertical" margin={{ top: 0, right: 8, left: 0, bottom: 0 }}>
                          <XAxis type="number" hide />
                          <YAxis type="category" dataKey="name" width={110} tick={{ fill: pal.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                          <Tooltip formatter={(v: number) => crc(v * 100)} cursor={{ fill: 'rgb(var(--shadow-rgb) / .05)' }} />
                          <Bar dataKey="v" name="Living costs" radius={[0, 5, 5, 0]} barSize={16}>
                            {r.categories.slice(0, TOP).map((c, k) => <Cell key={c.id} fill={CAT_FILLS[Math.min(k, CAT_FILLS.length - 1)]} />)}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                    <table className="rq-table yr-table">
                      <thead><tr><th>Category</th><th className="r">Share</th><th className="r">Total</th>{r.prev && <th className="r">vs {year - 1}</th>}</tr></thead>
                      <tbody>
                        {r.categories.slice(0, TOP).map((c) => (
                          <tr key={c.id}>
                            <td><Link to={`/transactions?cat=${c.id}`}>{c.name}</Link></td>
                            <td className="r faint">{pct(c.share)}</td>
                            <td className="r money">{crc(c.total)}</td>
                            {r.prev && <td className="r money">{c.change === undefined ? <span className="faint">—</span> : c.prev === 0 ? <span className="faint">new</span> : <span className={c.change > 0 ? 'yr-up' : 'yr-down'}>{signed(c.change)}</span>}</td>}
                          </tr>
                        ))}
                        {r.categories.length > TOP && <tr><td className="faint">{r.categories.length - TOP} more</td><td className="r faint">{pct(r.categories.slice(TOP).reduce((s, c) => s + c.share, 0))}</td><td className="r money faint">{crc(r.categories.slice(TOP).reduce((s, c) => s + c.total, 0))}</td>{r.prev && <td />}</tr>}
                      </tbody>
                    </table>
                  </div>
                )}
                {!r.prev && <p className="small faint yr-none">{r.partial && r.window.from !== `${year}-01` ? `This is your first year of data, so there is nothing to compare with yet.` : `No full data for the same months of ${year - 1}, so there is no comparison.`}</p>}
              </section>

              <section className="home-card lg-card span-4" aria-label="Debts">
                <div className="head"><h2>Debts <InfoTip text="What you owed (loans, people, credit cards and tasa cero still to pay) at the start and at the end, in colones. Interest and fees are part of your living costs." /></h2>
                  <Link className="link-sm" to="/debts">Debts</Link></div>
                {!r.debts ? <p className="small muted yr-none">Add your accounts to follow your debts.</p> : <>
                  <div className="yr-debt-top">
                    <div><span className="stat-label">Owed at the start</span><b className="money">{crc(r.debts.start)}</b><span className="small faint">{r.netWorth?.startLabel.replace(/^the /, '')}</span></div>
                    <div><span className="stat-label">Owed at the end</span><b className="money">{crc(r.debts.end)}</b><span className="small faint">{r.netWorth?.endLabel.replace(/^the /, '')}</span></div>
                  </div>
                  {r.debts.lines.length > 0 && <ul className="yr-debts">{r.debts.lines.slice(0, 5).map((d) => (
                    <li key={d.key}><span>{d.name}</span><span className="money faint">{short(d.start)} → {short(d.end)}</span>
                      <b className={`money ${d.end < d.start ? 'yr-good' : d.end > d.start ? 'yr-up' : ''}`}>{d.end === 0 && d.start > 0 ? 'paid off' : signed(d.end - d.start)}</b></li>))}</ul>}
                  <p className="small muted yr-none">
                    Interest & fees: <b className="money">{crc(r.debts.interestAndFees)}</b>{r.debts.loanInterest > 0 && r.debts.loanInterest !== r.debts.interestAndFees ? <> (loans {crc(r.debts.loanInterest)})</> : null}.
                    {r.debts.paidOff.length > 0 && <> Paid off: <b>{r.debts.paidOff.join(', ')}</b>.</>}
                  </p>
                </>}
              </section>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Trend({ now, before, good, year }: { now: number; before: number; good: 'up' | 'down'; year: number }) {
  if (!before) return null;
  const d = (now - before) / Math.abs(before);
  if (Math.abs(d) < 0.005) return <span className="kpi-meta">same as {year - 1}</span>;
  const better = good === 'up' ? d > 0 : d < 0;
  return <span className={`kpi-trend ${better ? 'up' : 'down'}`}>{d > 0 ? '▲' : '▼'} {Math.abs(d * 100).toFixed(0)}% vs {year - 1}</span>;
}

function MonthBars({ bars }: { bars: ReturnType<typeof yearReview>['bars'] }) {
  const max = Math.max(1, ...bars.flatMap((b) => [b.income, b.living]));
  return (
    <div className="rep-trend yr-trend" role="img" aria-label="Money in and living costs per month">
      {bars.map((b) => (
        <div key={b.month} className={`rep-month yr-month ${b.inWindow ? '' : 'off'}`} title={b.inWindow ? `${mLong(b.month)}: in ${crc(b.income)} · living costs ${crc(b.living)} · left ${crc(b.net)}` : `${mLong(b.month)}: no data`}>
          <span className="rep-bars">{b.inWindow && <>
            <span className="b in" style={{ height: `${(b.income / max) * 100}%` }} />
            <span className="b out" style={{ height: `${(Math.max(0, b.living) / max) * 100}%` }} />
          </>}</span>
          <span className={`rep-free ${b.net < 0 ? 'neg' : ''}`}>{b.inWindow && (b.income || b.living) ? short(b.net) : ''}</span>
          <em>{MS[Number(b.month.slice(5)) - 1]}</em>
        </div>
      ))}
    </div>
  );
}

function EmptyYear({ year }: { year: number }) {
  return (
    <div className="scroll-box fill yr-scroll">
      <section className="home-card lg-card yr-empty">
        <h2>Nothing to review for {year} yet</h2>
        <p className="small muted">Once you log what comes in and what you spend, this page tells the story of your year: where the money went, your best and hardest months, and what happened to your debts.</p>
        <p><Link className="btn btn-sm" to="/transactions">Go to Activity</Link></p>
      </section>
    </div>
  );
}
