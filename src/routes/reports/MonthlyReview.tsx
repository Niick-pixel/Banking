/**
 * Review (v0.40): a guided monthly check-in you can leave and resume, and a year in review.
 * Month: money in & out → plan vs actual → where it went → trend → wins → debts & net worth →
 * coming up → one commitment. Progress and commitments sync with your other devices.
 */
import { useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { usePref } from '../../app/prefs';
import { useCalendar } from '../../app/useRecurring';
import { Glass, Segmented } from '../../design/components';
import { GlassBtn } from '../../design/liquid';
import { PageHeader } from '../../ui/Sheet';
import { balanceSheet } from '../../domain/networth';
import { emptyFlow, type MonthFlow } from '../../domain/ledger';
import { monthsBetween, runQuery, shiftMk, spendingByDay, sumFlows, topN } from '../../domain/reportQuery';
import { budgetGrid } from '../../domain/statements';
import { monthWins, rankMonths, reviewKey } from '../../domain/review';
import { crc, Empty, mLabel, mLong, pct, short, Stat, usePalette, useReport } from './kit';

const SPEND = ['Fixed', 'Living', 'Discretionary', 'Debt Service'];
const STEPS = ['Money in & out', 'Plan vs actual', 'Where it went', 'Trend', 'Wins', 'Debts & net worth', 'Coming up', 'Commitment'];
const monthEnd = (mk: string) => new Date(Date.UTC(Number(mk.slice(0, 4)), Number(mk.slice(5)), 0)).toISOString().slice(0, 10);
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${crc(Math.abs(n))}`;

export default function MonthlyReview() {
  const rep = useReport();
  const { today, first } = rep;
  const [mode, setMode] = useState<'month' | 'year'>('month');
  const thisMk = today.slice(0, 7);
  const months = useMemo(() => monthsBetween(first, thisMk).reverse(), [first, thisMk]);
  const [month, setMonth] = useState(() => shiftMk(thisMk, -1) >= first ? shiftMk(thisMk, -1) : thisMk);
  const years = [...new Set(months.map((m) => m.slice(0, 4)))];
  const [year, setYear] = useState(() => (Number(today.slice(5, 7)) <= 2 ? String(Number(today.slice(0, 4)) - 1) : today.slice(0, 4)));
  const y = years.includes(year) ? year : years[0]!;
  const [reviews] = usePref('reviews');
  const done = (k: string) => reviews[k]?.doneAt;

  return (
    <div className="fit">
      <PageHeader title="Review" sub="A guided look back — what happened, what went well, and one thing to do next. You can stop and pick up later.">
        <span className="rq-range no-print">
          <Segmented label="Review" value={mode} onChange={setMode} options={[{ value: 'month', label: 'Month' }, { value: 'year', label: 'Year' }]} />
          {mode === 'month'
            ? <select className="input" aria-label="Month to review" value={month} onChange={(e) => setMonth(e.target.value)}>{months.map((m) => <option key={m} value={m}>{mLong(m)}{done(m) ? ' ✓' : reviews[m] ? ' (in progress)' : ''}</option>)}</select>
            : <select className="input" aria-label="Year to review" value={y} onChange={(e) => setYear(e.target.value)}>{years.map((v) => <option key={v} value={v}>{v}{done(`Y${v}`) ? ' ✓' : ''}</option>)}</select>}
          <GlassBtn className="btn btn-sm" onClick={() => window.print()}>Print / PDF</GlassBtn>
        </span>
      </PageHeader>
      {mode === 'month' ? <MonthReview key={month} month={month} rep={rep} /> : <YearReview key={y} year={y} rep={rep} />}
    </div>
  );
}

type Rep = ReturnType<typeof useReport>;

function useProgress(key: string) {
  const [reviews, setReviews] = usePref('reviews');
  const p = reviews[key] ?? { step: 0 };
  const save = (patch: Partial<typeof p>) => void setReviews({ ...reviews, [key]: { ...p, ...patch } });
  return [p, save] as const;
}

function MonthReview({ month, rep }: { month: string; rep: Rep }) {
  const { l, entries, labels, today } = rep;
  const pal = usePalette();
  const [target] = usePref('savingsRateTarget');
  const [p, save] = useProgress(reviewKey('month', month));
  const [draft, setDraft] = useState(p.commitment ?? '');
  const step = Math.min(p.step, STEPS.length - 1);
  const prevMk = shiftMk(month, -1);
  const r = { from: month, to: month };
  const f: MonthFlow = l.flows.get(month) ?? emptyFlow(month);
  const pf: MonthFlow | undefined = l.flows.get(prevMk);
  const grid = useMemo(() => budgetGrid(entries, l.budgets, r, labels, (id) => SPEND.includes(l.category.get(id)?.group ?? '')), [entries, l.budgets, month, labels, l.category]); // eslint-disable-line react-hooks/exhaustive-deps
  const inp = { accounts: l.accounts, snapshots: l.snapshots, transactions: l.transactions, debts: l.debts, installments: l.installments, toCRC: l.toCRC };
  const bsEnd = useMemo(() => balanceSheet(inp, Number(month.slice(0, 4)), Number(month.slice(5)), today), [l, month, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const bsStart = useMemo(() => balanceSheet(inp, Number(prevMk.slice(0, 4)), Number(prevMk.slice(5)), today), [l, prevMk, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const nwChange = bsEnd && bsStart ? bsEnd.netWorth - bsStart.netWorth : undefined;
  const noSpend = useMemo(() => spendingByDay(entries, `${month}-01`, month === today.slice(0, 7) ? today : monthEnd(month)).noSpend, [entries, month, today]);
  const wins = monthWins({ flow: f, prevFlow: pf, grid, savingsTarget: target, noSpendDays: noSpend, netWorthChange: nwChange });
  const cats = useMemo(() => {
    const now = runQuery(entries, { range: r, measure: 'living', split: 'category' }, labels);
    const before = runQuery(entries, { range: { from: prevMk, to: prevMk }, measure: 'living', split: 'category' }, labels);
    return topN(now.rows, 8).map((x) => ({ ...x, prev: before.rows.find((b) => b.key === x.key)?.total ?? 0 }));
  }, [entries, month, labels]); // eslint-disable-line react-hooks/exhaustive-deps
  const trend = monthsBetween(shiftMk(month, -3), month).map((m) => { const x = l.flows.get(m) ?? emptyFlow(m); return { x: mLabel(m), income: x.income / 100, living: x.expenses / 100, saved: x.saved / 100 }; });
  const nextMk = shiftMk(month, 1);
  const events = useCalendar(`${nextMk}-01`, monthEnd(nextMk)).filter((e) => e.status !== 'posted' && e.status !== 'skipped');
  const rate = f.income > 0 ? f.saved / f.income : 0;
  const go = (n: number) => save({ step: Math.max(0, Math.min(STEPS.length - 1, n)) });
  const axis = { tick: { fill: pal.axis, fontSize: 11 }, axisLine: false, tickLine: false } as const;
  const debtRows = (bsEnd?.debts ?? []).map((d) => ({ d, name: l.debts.find((x) => x.id === d.debtId)?.creditor ?? 'Debt', before: bsStart?.debts.find((x) => x.debtId === d.debtId)?.balance ?? 0 })).filter((x) => x.d.balance || x.before);

  const body = [
    <>
      <div className="rq-stats">
        <Stat label="Came in" value={crc(f.income)} />
        <Stat label="Living costs" value={crc(f.expenses)} note={pf ? `${signed(f.expenses - pf.expenses)} vs ${mLabel(prevMk)}` : undefined} />
        <Stat label="Saved & invested" value={crc(f.saved + f.invested)} note={`${pct(rate)} of income · target ${pct(target)}`} />
        <Stat label="Unassigned at the end" value={crc(f.freeCash)} note={f.freeCash < 0 ? 'Shortfall — covered from savings or credit' : 'Left after everything'} />
      </div>
      <p className="small faint">Earned − spent this month: <b>{signed(f.income - f.expenses)}</b>{f.costOfDebt ? ` · of which interest & fees ${crc(f.costOfDebt)}` : ''}.</p>
    </>,
    !grid.length ? <Empty>No budgets for {mLong(month)}. Setting a few in Budget makes this step useful.</Empty> : (
      <ul className="rq-list">{grid.map((g) => { const c = g.cells[0]!; const tone = c.ratio === null ? '' : c.ratio <= 0.9 ? 'win' : c.ratio <= 1 ? 'amber' : 'loss'; return (
        <li key={g.categoryId}><span className="sw" style={{ width: 10, height: 10, borderRadius: 3, background: tone ? `rgb(var(--${tone}))` : pal.faint }} /><span><b>{g.name}</b> <span className="small faint">{crc(c.actual)} of {crc(c.budget)}</span></span><b>{c.ratio === null ? '—' : pct(c.ratio)}</b></li>); })}</ul>
    ),
    !cats.length ? <Empty>No living costs in {mLong(month)}.</Empty> : (
      <table className="rq-table"><thead><tr><th>Category</th><th className="r">{mLabel(month)}</th><th className="r">{mLabel(prevMk)}</th><th className="r">Change</th></tr></thead>
        <tbody>{cats.map((c) => <tr key={c.key}><td>{c.label}</td><td className="r money">{crc(c.total)}</td><td className="r money faint">{crc(c.prev)}</td><td className="r money" style={{ color: c.total > c.prev ? 'rgb(var(--loss))' : 'rgb(var(--win))' }}>{signed(c.total - c.prev)}</td></tr>)}</tbody></table>
    ),
    <div style={{ height: 260 }}>
      <ResponsiveContainer>
        <BarChart data={trend} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={pal.grid} vertical={false} /><XAxis dataKey="x" {...axis} /><YAxis {...axis} width={50} tickFormatter={(v: number) => short(v * 100)} />
          <Tooltip formatter={(v: number) => crc(v * 100)} /><Legend wrapperStyle={{ fontSize: 11 }} />
          <Bar dataKey="income" name="Came in" fill={pal.income} radius={[4, 4, 0, 0]} /><Bar dataKey="living" name="Living costs" fill={pal.expense} radius={[4, 4, 0, 0]} /><Bar dataKey="saved" name="Saved" fill={pal.savings} radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>,
    !wins.length ? <Empty>No clear wins this month — that happens. The commitment step is where to turn it around.</Empty>
      : <ul className="rq-list">{wins.map((w) => <li key={w.key}><Check size={16} aria-hidden style={{ color: 'rgb(var(--win))' }} /><span>{w.text}</span><span /></li>)}</ul>,
    <>
      <div className="rq-stats">
        <Stat label="Net worth at month end" value={bsEnd ? crc(bsEnd.netWorth) : '—'} note={nwChange !== undefined ? `${signed(nwChange)} in the month` : undefined} />
        <Stat label="Debt principal paid" value={crc(f.loanPaid)} />
        <Stat label="Interest & fees" value={crc(f.costOfDebt)} />
        <Stat label="People" value={signed(f.peopleReceived - f.peoplePaid)} note={`${crc(f.peopleReceived)} received · ${crc(f.peoplePaid)} paid`} />
      </div>
      {debtRows.length > 0 && <table className="rq-table"><thead><tr><th>Debt</th><th className="r">Start</th><th className="r">End</th><th className="r">Change</th></tr></thead>
        <tbody>{debtRows.map(({ d, name, before }) => <tr key={d.debtId}><td>{name}</td><td className="r money faint">{crc(before)}</td><td className="r money">{crc(d.balance)}</td><td className="r money" style={{ color: d.balance <= before ? 'rgb(var(--win))' : 'rgb(var(--loss))' }}>{signed(d.balance - before)}</td></tr>)}</tbody></table>}
    </>,
    !events.length ? <Empty>Nothing scheduled for {mLong(nextMk)}.</Empty> : (
      <>
        <p className="small faint">Known for {mLong(nextMk)}: <b>{crc(events.reduce((s, e) => s + (e.tone === 'income' ? 0 : e.amount ?? 0), 0))}</b> going out across {events.length} items.</p>
        <ul className="rq-list">{events.slice(0, 20).map((e, i) => <li key={i}><span className="small faint">{e.date.slice(8)}</span><span>{e.title}</span><b className="money">{e.amount ? crc(e.amount) : ''}</b></li>)}</ul>
      </>
    ),
    <div className="field">
      <label className="field-label" htmlFor="rv-commit">One thing to do differently in {mLong(nextMk)}</label>
      <textarea id="rv-commit" className="input" rows={3} value={draft} placeholder="e.g. Cap eating out at ₡60 000, or move ₡50 000 to savings on payday" onChange={(e) => setDraft(e.target.value)} onBlur={() => draft !== (p.commitment ?? '') && save({ commitment: draft })} />
      {p.doneAt && <p className="small faint">Review finished {new Date(p.doneAt).toLocaleDateString()}.</p>}
    </div>,
  ];

  return (
    <div className="scroll-box fill print-area" tabIndex={0} aria-label="Monthly review">
      <div className="rq-page">
        <div className="rq-steps no-print" role="tablist" aria-label="Review steps">
          {STEPS.map((s, i) => <button key={s} role="tab" aria-selected={i === step} className={`rq-step ${i === step ? 'on' : ''} ${i < step || p.doneAt ? 'done' : ''}`} onClick={() => go(i)}>{(i < step || p.doneAt) && <Check size={12} aria-hidden />}{i + 1}. {s}</button>)}
        </div>
        <Glass strong pad={18} className="rep-card">
          <div className="rep-head"><h2 className="card-h">{mLong(month)} · {STEPS[step]}</h2><span className="small faint">Step {step + 1} of {STEPS.length}</span></div>
          {body[step]}
        </Glass>
        <div className="rq-review-nav no-print">
          <GlassBtn className="btn btn-sm" disabled={step === 0} onClick={() => go(step - 1)}><ChevronLeft size={14} aria-hidden /> Back</GlassBtn>
          {step < STEPS.length - 1
            ? <GlassBtn className="btn btn-primary btn-sm" onClick={() => go(step + 1)}>Next <ChevronRight size={14} aria-hidden /></GlassBtn>
            : <GlassBtn className="btn btn-primary btn-sm" onClick={() => save({ commitment: draft, doneAt: Date.now() })}><Check size={14} aria-hidden /> {p.doneAt ? 'Save' : 'Finish review'}</GlassBtn>}
        </div>
      </div>
    </div>
  );
}

function YearReview({ year, rep }: { year: string; rep: Rep }) {
  const { l, entries, labels, today } = rep;
  const pal = usePalette();
  const [p, save] = useProgress(reviewKey('year', year));
  const [draft, setDraft] = useState(p.commitment ?? '');
  const last = year === today.slice(0, 4) ? today.slice(0, 7) : `${year}-12`;
  const r = { from: `${year}-01`, to: last };
  const pr = { from: `${Number(year) - 1}-01`, to: `${Number(year) - 1}-${last.slice(5)}` };
  const f = sumFlows(l.flows, r);
  const ranks = rankMonths(monthsBetween(r.from, r.to).map((m) => l.flows.get(m) ?? emptyFlow(m)));
  const q = (range: typeof r, split: 'category' | 'place' | 'category', measure: 'living' | 'income') => runQuery(entries, { range, measure, split }, labels);
  const cats = useMemo(() => { const now = q(r, 'category', 'living'); const before = q(pr, 'category', 'living'); return topN(now.rows, 8).map((x) => ({ ...x, prev: before.rows.find((b) => b.key === x.key)?.total ?? 0 })); }, [entries, year, labels]); // eslint-disable-line react-hooks/exhaustive-deps
  const places = useMemo(() => q(r, 'place', 'living').rows.slice(0, 8), [entries, year, labels]); // eslint-disable-line react-hooks/exhaustive-deps
  const income = useMemo(() => topN(q(r, 'category', 'income').rows, 6), [entries, year, labels]); // eslint-disable-line react-hooks/exhaustive-deps
  const inp = { accounts: l.accounts, snapshots: l.snapshots, transactions: l.transactions, debts: l.debts, installments: l.installments, toCRC: l.toCRC };
  const nwEnd = useMemo(() => balanceSheet(inp, Number(last.slice(0, 4)), Number(last.slice(5)), today)?.netWorth, [l, last, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const nwStart = useMemo(() => balanceSheet(inp, Number(year) - 1, 12, today)?.netWorth, [l, year, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const axis = { tick: { fill: pal.axis, fontSize: 11 }, axisLine: false, tickLine: false } as const;
  if (!ranks.months.length) return <div className="scroll-box fill"><Glass strong pad={16}><Empty>Nothing recorded in {year}.</Empty></Glass></div>;
  const rate = f.income > 0 ? f.saved / f.income : 0;

  return (
    <div className="scroll-box fill print-area" tabIndex={0} aria-label="Year in review">
      <div className="rq-page">
        <Glass strong pad={18} className="rep-card">
          <div className="rep-head"><h2 className="card-h">{year} in review{last.slice(5) !== '12' ? ` (to ${mLong(last)})` : ''}</h2>{p.doneAt && <span className="small faint">Reviewed ✓</span>}</div>
          <div className="rq-stats">
            <Stat label="Came in" value={crc(f.income)} />
            <Stat label="Living costs" value={crc(f.expenses)} note={`${crc(f.expenses / ranks.months.length)} a month`} />
            <Stat label="Saved & invested" value={crc(f.saved + f.invested)} note={`${pct(rate)} of income`} />
            <Stat label="Net worth" value={nwEnd !== undefined ? crc(nwEnd) : '—'} note={nwEnd !== undefined && nwStart !== undefined ? `${signed(nwEnd - nwStart)} in the year` : undefined} />
            <Stat label="Debt principal paid" value={crc(f.loanPaid)} note={`Interest & fees ${crc(f.costOfDebt)}`} />
          </div>
        </Glass>
        <Glass strong pad={16} className="rep-card">
          <div className="rep-head"><h2 className="card-h">Month by month</h2>{ranks.best && <span className="small faint">Best: <b>{mLong(ranks.best.month)}</b> ({signed(ranks.best.net)}){ranks.worst ? <> · Hardest: <b>{mLong(ranks.worst.month)}</b> ({signed(ranks.worst.net)})</> : null}</span>}</div>
          <div style={{ height: 240 }}>
            <ResponsiveContainer>
              <BarChart data={ranks.months.map((m) => ({ x: mLabel(m.month), income: m.income / 100, living: m.living / 100 }))} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={pal.grid} vertical={false} /><XAxis dataKey="x" {...axis} /><YAxis {...axis} width={50} tickFormatter={(v: number) => short(v * 100)} />
                <Tooltip formatter={(v: number) => crc(v * 100)} /><Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="income" name="Came in" fill={pal.income} radius={[4, 4, 0, 0]} /><Bar dataKey="living" name="Living costs" fill={pal.expense} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Glass>
        <div className="rq-two">
          <Glass strong pad={16} className="rep-card">
            <div className="rep-head"><h2 className="card-h">Biggest costs vs {Number(year) - 1}</h2></div>
            <table className="rq-table"><thead><tr><th>Category</th><th className="r">{year}</th><th className="r">{Number(year) - 1}</th></tr></thead>
              <tbody>{cats.map((c) => <tr key={c.key}><td>{c.label}</td><td className="r money">{crc(c.total)}</td><td className="r money faint">{c.prev ? crc(c.prev) : '—'}</td></tr>)}</tbody></table>
          </Glass>
          <Glass strong pad={16} className="rep-card">
            <div className="rep-head"><h2 className="card-h">Where you spent most</h2></div>
            <table className="rq-table"><thead><tr><th>Place</th><th className="r">Total</th><th className="r">Visits</th></tr></thead>
              <tbody>{places.map((c) => <tr key={c.key}><td>{c.label}</td><td className="r money">{crc(c.total)}</td><td className="r">{c.count}</td></tr>)}</tbody></table>
          </Glass>
          <Glass strong pad={16} className="rep-card">
            <div className="rep-head"><h2 className="card-h">Where money came from</h2></div>
            <table className="rq-table"><tbody>{income.map((c) => <tr key={c.key}><td>{c.label}</td><td className="r money">{crc(c.total)}</td><td className="r">{f.income ? pct(c.total / f.income) : ''}</td></tr>)}</tbody></table>
          </Glass>
          <Glass strong pad={16} className="rep-card">
            <div className="field">
              <label className="field-label" htmlFor="ry-commit">One goal for {Number(year) + 1}</label>
              <textarea id="ry-commit" className="input" rows={3} value={draft} placeholder="e.g. Six months of emergency fund, or the car loan gone by December" onChange={(e) => setDraft(e.target.value)} />
              <GlassBtn className="btn btn-primary btn-sm no-print" style={{ justifySelf: 'start' }} onClick={() => save({ commitment: draft, doneAt: Date.now(), step: 0 })}><Check size={14} aria-hidden /> {p.doneAt ? 'Save' : 'Mark year reviewed'}</GlassBtn>
            </div>
          </Glass>
        </div>
      </div>
    </div>
  );
}
