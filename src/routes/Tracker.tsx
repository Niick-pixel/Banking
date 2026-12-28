/**
 * Budget: a clean overview of the last months.
 *  1. Four numbers for the month: spent, budget, on track (ring), income.
 *  2. Monthly comparison: income, budget and spending side by side.
 *  3. One table: every category by month, how much of this month's budget is used, and its trend.
 * The full workbook-style year table is still one click away ("Year table").
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChevronRight } from 'lucide-react';
import { useLedger } from '../app/data';
import { useCssVar } from '../app/theme';
import { Glass, Pill, Segmented } from '../design/components';
import { InfoTip } from '../design/components/InfoTip';
import { ChipGroup } from '../design/components/ChipGroup';
import { usePersisted } from '../app/persist';
import { PageHeader } from '../ui/Sheet';
import Categories from './Categories';
import { budgetAlerts, budgetFor, computeTracker, type TrackerRow } from '../domain/tracker';
import { CATEGORY_GROUPS, type Category } from '../domain/schemas';
import { formatMoney, parseAmountInput, priv } from '../lib/money';
import { todayISO } from '../lib/dates';
import { saveBudget } from '../db/repo';
import { peopleSummary } from '../domain/people';
import { usePref } from '../app/prefs';
import { RepairBanner } from './RepairBanner';

const MS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const GROUP_LABEL: Record<string, string> = { Income: 'Income', Fixed: 'Fixed costs', Living: 'Living', Discretionary: 'Discretionary', 'Debt Service': 'Debt payments', Savings: 'Savings', Investment: 'Resale investment' };
const SPEND = ['Fixed', 'Living', 'Discretionary', 'Debt Service'];
/** Real spending. Loan payments (Debt Service) pay debt down; they are tracked on their own line. */
const SPENDING = ['Fixed', 'Living', 'Discretionary'];
const fmt = (v: number) => (v === 0 ? '—' : formatMoney(v, 'CRC', { parens: true }));
const shortRaw = (v: number) => { const a = Math.abs(v) / 100; const s = a >= 1_000_000 ? `${(a / 1_000_000).toFixed(1)}M` : a >= 1000 ? `${Math.round(a / 1000)}k` : `${Math.round(a)}`; return `${v < 0 ? '-' : ''}₡${s}`; };
const short = (v: number) => priv(shortRaw(v));
const shiftMonth = (mk: string, d: number) => { const [y, m] = mk.split('-').map(Number) as [number, number]; const i = y * 12 + m - 1 + d; return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`; };
const SLOT = ['--chart-1', '--chart-2', '--chart-3', '--chart-4', '--chart-5'];

export default function Tracker({ initial }: { initial?: 'categories' } = {}) {
  const [stored, setView] = usePersisted<'overview' | 'year' | 'plans' | 'categories'>('budget.view2', 'overview');
  const [first, setFirst] = useState(initial);
  const view = first ?? stored;
  const pick = (v: typeof stored) => { setFirst(undefined); setView(v); };
  return (
    <div className="fit">
      <PageHeader title="Budget" sub={view === 'overview' ? 'Your spending against your budget, month by month. Debt payments, her money and savings are in Plans.' : view === 'plans' ? 'Money moves with a target: saving, paying old debt, paying her back. Never counted as spending.' : view === 'year' ? 'The full year, laid out like your workbook.' : 'Your categories and their monthly budgets.'}>
        <Segmented label="View" value={view} onChange={pick} options={[{ value: 'overview', label: 'Spending' }, { value: 'plans', label: 'Plans' }, { value: 'year', label: 'Year table' }, { value: 'categories', label: 'Categories' }]} />
      </PageHeader>
      {view !== 'categories' && <RepairBanner />}
      {view === 'overview' ? <Overview /> : view === 'plans' ? <Plans /> : view === 'year' ? <YearTable /> : <Categories embedded />}
    </div>
  );
}

// ── Overview ──────────────────────────────────────────────────────────────
function Overview() {
  const l = useLedger();
  const today = todayISO();
  const cur = today.slice(0, 7);
  const [span, setSpan] = usePersisted<number>('budget.span', 6);
  const [warnAt] = usePref('budgetWarnPct');
  const months = useMemo(() => Array.from({ length: span }, (_, i) => shiftMonth(cur, i - span + 1)), [cur, span]);
  const [income, spend, budgetLine, axis, grid] = useCssVar(['--chart-income', '--chart-2', '--chart-4', '--chart-axis', '--chart-grid']);
  const cats = l.categories.filter((c) => !c.archived);
  const spendCats = cats.filter((c) => SPENDING.includes(c.group));
  const flow = (m: string) => l.flows.get(m);
  const spentIn = (m: string) => flow(m)?.expenses ?? 0;
  const budgetIn = (m: string) => spendCats.reduce((s, c) => s + budgetFor(l.budgets, c.id, m), 0);
  const prev = shiftMonth(cur, -1);
  const spent = spentIn(cur), budget = budgetIn(cur), inc = flow(cur)?.income ?? 0, incPrev = flow(prev)?.income ?? 0, spentPrev = spentIn(prev);
  const used = budget ? spent / budget : 0;
  const day = Number(today.slice(8, 10)), dim = new Date(Date.UTC(Number(cur.slice(0, 4)), Number(cur.slice(5, 7)), 0)).getUTCDate();
  const expectedByNow = budget * (day / dim);
  const status = !budget ? 'none' : spent > budget ? 'over' : spent > expectedByNow * 1.1 ? 'ahead' : 'ok';
  const chart = months.map((m) => ({ month: MS[Number(m.slice(5)) - 1], Income: flow(m)?.income ?? 0, Budget: budgetIn(m), Spending: spentIn(m) }));
  const alerts = useMemo(() => budgetAlerts(computeTracker(Number(cur.slice(0, 4)), l.transactions, l.categories, l.budgets, l.flowCtx), today, warnAt), [l, cur, today, warnAt]);
  const budgeted = spendCats.map((c) => ({ c, budget: budgetFor(l.budgets, c.id, cur), spent: flow(cur)?.byCategory.get(c.id) ?? 0 })).filter((b) => b.budget > 0).sort((a, b) => b.spent / b.budget - a.spent / a.budget);
  const pctChange = (a: number, b: number) => (b ? Math.round(((a - b) / b) * 100) : null);
  const sc = pctChange(spent, spentPrev), ic = pctChange(inc, incPrev);

  return (
    <div className="fit budget-fit">
      <CategoriesTable months={months} />
      <div className="budget-bottom">
      <div className="bkpis">
        <Glass pad={18} className="bkpi">
          <span className="bkpi-label">Spent this month <InfoTip text="What you spent this month: fixed costs, living and discretionary, plus loan interest. Paying back a loan or a card is not spending (the debt goes down), and savings are not spending." /></span>
          <b className="money bkpi-val">{formatMoney(spent, 'CRC')}</b>
          {sc !== null && <span className="small" style={{ color: sc > 0 ? 'var(--expense)' : 'var(--income)' }}>{sc > 0 ? '↑' : '↓'} {Math.abs(sc)}% vs last month</span>}
        </Glass>
        <Glass pad={18} className="bkpi">
          <span className="bkpi-label">Budget <InfoTip text="The sum of this month's budgets for all spending categories. Change them in the table below (click an amount) or in Categories." /></span>
          <b className="money bkpi-val">{budget ? formatMoney(budget, 'CRC') : 'Not set'}</b>
          <span className="small muted">for {spendCats.filter((c) => budgetFor(l.budgets, c.id, cur) > 0).length} categories</span>
        </Glass>
        <Glass pad={18} className="bkpi bkpi-ring">
          <Ring pct={used} tone={status === 'over' ? 'var(--expense)' : status === 'ahead' ? 'var(--debt)' : 'var(--income)'} />
          <div style={{ display: 'grid', gap: 2 }}>
            <b style={{ fontSize: 20 }}>{status === 'over' ? 'Over budget' : status === 'ahead' ? 'Spending fast' : status === 'ok' ? 'On track' : 'No budget'} {status === 'ok' && <span style={{ color: 'var(--income)' }}>✓</span>}</b>
            <span className="small muted">{budget ? (spent <= budget ? `${formatMoney(budget - spent, 'CRC')} left for ${dim - day} days` : `${formatMoney(spent - budget, 'CRC')} over`) : 'Set budgets to track this'}
              <InfoTip text={`On track means you've used no more of the budget than the share of the month that has passed (${Math.round((day / dim) * 100)}% today), with a 10% margin.`} label="How on track is decided" /></span>
          </div>
        </Glass>
        <Glass pad={18} className="bkpi">
          <span className="bkpi-label">Income this month <InfoTip text="Salary and any other money that came in this month." /></span>
          <b className="money bkpi-val" style={{ color: 'var(--income)' }}>{formatMoney(inc, 'CRC')}</b>
          {ic !== null && <span className="small" style={{ color: ic >= 0 ? 'var(--income)' : 'var(--expense)' }}>{ic >= 0 ? '↑' : '↓'} {Math.abs(ic)}% vs last month</span>}
        </Glass>
      </div>

      <div className="budget-mid">
      <Glass strong pad={14} className="budget-chart">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h2 className="card-h" style={{ margin: 0 }}>Monthly comparison <InfoTip text="For each month: what came in, what you planned to spend, and what you actually spent. Spending above the budget bar means that month went over." /></h2>
          <Segmented label="Period" value={String(span)} onChange={(v) => setSpan(Number(v))} options={[{ value: '3', label: '3 mo' }, { value: '6', label: '6 mo' }, { value: '12', label: '12 mo' }]} />
        </div>
        <div className="chart-fill" role="img" aria-label={`Income, budget and spending by month: ${chart.map((c) => `${c.month} income ${short(c.Income)}, budget ${short(c.Budget)}, spending ${short(c.Spending)}`).join('; ')}`}>
          <ResponsiveContainer>
            <BarChart data={chart} margin={{ top: 18, right: 4, left: 0, bottom: 0 }} barGap={4} barCategoryGap="22%">
              <CartesianGrid vertical={false} stroke={grid} />
              <XAxis dataKey="month" tickLine={false} axisLine={false} tick={{ fill: axis, fontSize: 11 }} />
              <YAxis tickFormatter={short} tickLine={false} axisLine={false} width={56} tick={{ fill: axis, fontSize: 11 }} />
              <Tooltip formatter={(v: number) => formatMoney(v, 'CRC')} contentStyle={{ background: 'var(--solid-surface)', border: '1px solid var(--glass-border)', borderRadius: 12 }} cursor={{ fill: 'var(--accent-soft)' }} />
              <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11.5 }} align="right" verticalAlign="top" height={26} />
              <Bar dataKey="Income" fill={income} radius={[4, 4, 0, 0]} />
              <Bar dataKey="Budget" fill={budgetLine} radius={[4, 4, 0, 0]} />
              <Bar dataKey="Spending" fill={spend} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Glass>

      <Glass strong pad={14} className="budget-watch" role="region" aria-label="Budget alerts this month">
        <h2 className="card-h" style={{ margin: '0 0 6px' }}>Watch this month <span className="n">n {alerts.length}</span><InfoTip text="Categories at 80% or more of their budget (change the threshold in Settings → Budgets). For living and discretionary spending it also projects where you'll end the month at today's pace." /></h2>
        {alerts.length === 0 && <p className="small faint" style={{ margin: 0 }}>Nothing at 80% of its budget yet.</p>}
        <ul className="watch-list scroll-box" tabIndex={0} aria-label="Budget alerts and what is left">
            {alerts.map((a) => (
              <li key={a.category.id}>
                <Pill tone={a.level === 'over' ? 'expense' : a.level === 'full' ? 'neutral' : 'debt'}>{a.level === 'over' ? 'Over' : a.level === 'full' ? 'At budget' : `${Math.round(a.pct * 100)}%`}</Pill>
                <span className="small"><b>{a.category.name}</b> {formatMoney(a.spent, 'CRC')} of {formatMoney(a.budget, 'CRC')}{a.projected > a.spent && a.projected > a.budget ? <span className="guess"> · pace {formatMoney(a.projected, 'CRC')} (guess)</span> : null}</span>
              </li>
            ))}
          {budgeted.filter((b) => !alerts.some((a) => a.category.id === b.c.id)).map((b) => (
            <li key={b.c.id} className="watch-rest">
              <span className="small" style={{ minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.c.name}</span>
              <span className="bar" style={{ width: 70, height: 5 }} aria-hidden><span style={{ width: `${Math.min(1, b.spent / b.budget) * 100}%`, background: 'var(--income)' }} /></span>
              <span className="small faint money" style={{ width: 92, textAlign: 'right' }}>{formatMoney(b.budget - b.spent, 'CRC')} left</span>
            </li>
          ))}
        </ul>
      </Glass>
      </div>

      </div>
    </div>
  );
}

function Ring({ pct, tone }: { pct: number; tone: string }) {
  const r = 30, c = 2 * Math.PI * r, p = Math.max(0, Math.min(1, pct));
  return (
    <svg width="76" height="76" viewBox="0 0 76 76" role="img" aria-label={`${Math.round(pct * 100)}% of the budget used`}>
      <circle cx="38" cy="38" r={r} fill="none" stroke="var(--input-bg)" strokeWidth="8" />
      <circle cx="38" cy="38" r={r} fill="none" stroke={tone} strokeWidth="8" strokeLinecap="round" strokeDasharray={`${c * p} ${c}`} transform="rotate(-90 38 38)" />
      <text x="38" y="43" textAnchor="middle" fontSize="16" fontWeight="750" fill="var(--text)">{Math.round(pct * 100)}%</text>
    </svg>
  );
}

/** Every category by month, this month's use of its budget, and the trend. Grouped, with group totals. */
function CategoriesTable({ months }: { months: string[] }) {
  const l = useLedger();
  const cur = months.at(-1)!;
  const [open, setOpen] = usePersisted<string[]>('budget.groupsOpen2', ['Income', ...SPEND]);
  const colors = useCssVar(SPEND.map((_, i) => SLOT[i % SLOT.length]!));
  const val = (c: Category, m: string) => l.flows.get(m)?.byCategory.get(c.id) ?? 0;
  // Income first, then spending, then savings.
  // Income, then spending only. Debt payments, savings and resale stock are money moves: they live in Plans.
  const groups: Category['group'][] = ['Income', ...CATEGORY_GROUPS.filter((g) => SPENDING.includes(g))];
  return (
    <Glass strong pad={0} className="btable-card">
      <div className="btable-head">
        <h2 className="card-h" style={{ margin: 0 }}>Categories <InfoTip text="Each row is one category. Month columns show what you spent (or saved, or earned). The bar shows how much of this month's budget is used; click the budget to change it. Trend is the same months as a line. The arrow opens its movements." /></h2>
      </div>
      <div className="btable-wrap scroll-box">
        <table className="btable">
          <thead>
            <tr>
              <th className="bt-name">Category</th>
              {months.map((m) => <th key={m} className={`num ${m === cur ? 'cur' : ''}`}>{MS[Number(m.slice(5)) - 1]}</th>)}
              <th className="bt-budget">This month vs budget</th>
              <th className="bt-trend">Trend</th>
              <th><span className="sr-only">Open</span></th>
            </tr>
          </thead>
          {groups.map((g, gi) => {
            const rows = l.categories.filter((c) => c.group === g && !c.archived).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
            if (!rows.length) return null;
            const isOpen = open.includes(g);
            const totals = months.map((m) => rows.reduce((s, c) => s + val(c, m), 0));
            const gBudget = rows.reduce((s, c) => s + budgetFor(l.budgets, c.id, cur), 0);
            const color = g === 'Income' ? 'var(--income)' : g === 'Savings' ? 'var(--savings)' : colors[gi % colors.length]!;
            return (
              <tbody key={g}>
                <tr className="bt-group">
                  <th className="bt-name">
                    <button className="bt-toggle" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? open.filter((x) => x !== g) : [...open, g])}>
                      <ChevronRight size={15} className={isOpen ? 'rot' : ''} aria-hidden /><span className="bt-dot" style={{ background: color }} />{GROUP_LABEL[g]} <span className="muted small">· {rows.length}</span>
                    </button>
                  </th>
                  {totals.map((v, i) => <td key={i} className={`num ${months[i] === cur ? 'cur' : ''}`}>{fmt(v)}</td>)}
                  <td><UseBar spent={totals.at(-1)!} budget={gBudget} inverse={g === 'Income' || g === 'Savings'} /></td>
                  <td><Spark values={totals} color={color} /></td>
                  <td />
                </tr>
                {isOpen && rows.map((c) => <CatRow key={c.id} c={c} months={months} cur={cur} color={color} values={months.map((m) => val(c, m))} />)}
              </tbody>
            );
          })}
          <tbody className="bt-foot">
            {[
              ['Income', months.map((m) => l.flows.get(m)?.income ?? 0)],
              ['Spending', months.map((m) => l.flows.get(m)?.expenses ?? 0)],
              ['Debt paid, her money, saved (see Plans)', months.map((m) => { const f = l.flows.get(m); return f ? f.oldDebtPaid + f.peoplePaid + f.saved + f.invested : 0; })],
              ['Left after saving', months.map((m) => l.flows.get(m)?.freeCash ?? 0)],
            ].map(([label, vals]) => (
              <tr key={label as string}>
                <th className="bt-name">{label as string}</th>
                {(vals as number[]).map((v, i) => { const q = label === 'Income' ? 'col=income' : label === 'Spending' ? 'col=living' : label === 'Debt paid, her money, saved (see Plans)' ? 'col=moves' : ''; return <td key={i} className={`num ${months[i] === cur ? 'cur' : ''}`} style={{ color: label === 'Left after saving' && v < 0 ? 'var(--expense)' : undefined }}>{q && v ? <Link className="num-link" to={`/transactions?month=${months[i]}&${q}`}>{fmt(v)}</Link> : fmt(v)}</td>; })}
                <td colSpan={3} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Glass>
  );
}

function CatRow({ c, months, cur, color, values }: { c: Category; months: string[]; cur: string; color: string; values: number[] }) {
  const l = useLedger();
  const budget = budgetFor(l.budgets, c.id, cur);
  const [editing, setEditing] = useState(false);
  const [raw, setRaw] = useState('');
  const commit = async () => { const v = raw.trim() === '' ? 0 : parseAmountInput(raw, 'CRC'); if (v !== null) await saveBudget(c.id, '*', v); setEditing(false); };
  return (
    <tr>
      <th className="bt-name bt-cat" scope="row" title={c.name}>{c.name}{c.discretionary && <span className="bt-tag">avoidable</span>}</th>
      {values.map((v, i) => <td key={i} className={`num ${months[i] === cur ? 'cur' : ''}`}>{fmt(v)}</td>)}
      <td>
        <div className="bt-use">
          <UseBar spent={values.at(-1)!} budget={budget} inverse={c.group === 'Income' || c.group === 'Savings'} />
          {editing ? (
            <input className="input" style={{ height: 28, width: 110, fontSize: 13 }} autoFocus aria-label={`Budget for ${c.name}`} value={raw}
              onChange={(e) => setRaw(e.target.value)} onBlur={() => void commit()} onKeyDown={(e) => { if (e.key === 'Enter') void commit(); if (e.key === 'Escape') setEditing(false); }} />
          ) : (
            <button className="budget-btn small" onClick={() => { setRaw(budget ? String(budget / 100) : ''); setEditing(true); }} aria-label={`${budget ? `of ${short(budget)}` : 'set budget'}, edit the budget for ${c.name}`}>{budget ? `of ${short(budget)}` : 'set budget'}</button>
          )}
        </div>
      </td>
      <td><Spark values={values} color={color} /></td>
      <td><Link to={`/transactions?cat=${c.id}&month=${cur}`} className="bt-go" aria-label={`See ${c.name} movements`}><ChevronRight size={16} /></Link></td>
    </tr>
  );
}

function UseBar({ spent, budget, inverse }: { spent: number; budget: number; inverse?: boolean }) {
  if (!budget) return null;
  const pct = spent / budget;
  const color = inverse ? (pct >= 1 ? 'var(--income)' : 'var(--debt)') : pct > 1 ? 'var(--expense)' : pct >= 0.8 ? 'var(--debt)' : 'var(--income)';
  return (
    <span className="bt-bar" title={`${formatMoney(spent, 'CRC')} of ${formatMoney(budget, 'CRC')}`}>
      <span className="bar" aria-hidden><span style={{ width: `${Math.min(1, Math.max(0, pct)) * 100}%`, background: color }} /></span>
      <b className="small" style={{ color: !inverse && pct > 1 ? 'var(--expense)' : undefined }}>{Math.round(pct * 100)}%</b>
    </span>
  );
}

function Spark({ values, color }: { values: number[]; color: string }) {
  if (!values.some((v) => v !== 0)) return <span className="small muted">—</span>;
  return (
    <div className="bt-spark" aria-hidden>
      <ResponsiveContainer>
        <LineChart data={values.map((v, i) => ({ i, v }))} margin={{ top: 4, right: 4, bottom: 4, left: 4 }}>
          <YAxis hide domain={['dataMin', 'dataMax']} />
          <Line dataKey="v" stroke={color} strokeWidth={2} dot={{ r: 2.2, strokeWidth: 0, fill: color }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

// ── Year table (the workbook layout) ──────────────────────────────────────
function YearTable() {
  const l = useLedger();
  const today = todayISO();
  const years = useMemo(() => [...new Set([...l.transactions.map((t) => Number(t.date.slice(0, 4))), Number(today.slice(0, 4))])].sort(), [l.transactions, today]);
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const t = useMemo(() => computeTracker(year, l.transactions, l.categories, l.budgets, l.flowCtx), [year, l]);
  const curMonth = year === Number(today.slice(0, 4)) ? Number(today.slice(5, 7)) - 1 : -1;
  return (
    <div className="fit">
      <ChipGroup<number> inline size="sm" label="Year" value={year} onChange={(v) => v && setYear(v)} options={years.map((y) => ({ value: y, label: String(y) }))} />
      <Glass strong pad={0} className="btable-card">
        <div className="tracker-wrap scroll-box" tabIndex={0} aria-label="Year table">
          <table className="table tracker">
            <thead>
              <tr>
                <th className="sticky">Category</th><th className="num">Budget</th>
                {MS.map((m, i) => <th key={m} className={`num ${i === curMonth ? 'cur' : ''}`}>{m}</th>)}
                <th className="num">YTD</th><th className="num">Avg / mo</th><th className="num">vs budget</th><th className="num">% income</th>
              </tr>
            </thead>
            {t.sections.filter((s) => s.group === 'Income' || SPENDING.includes(s.group)).map((s) => (
              <tbody key={s.group}>
                <tr className="group-row"><th className="sticky" colSpan={1}>{GROUP_LABEL[s.group]}</th><td colSpan={17} /></tr>
                {s.rows.map((r) => <YearRow key={r.category.id} r={r} income={s.group === 'Income'} curMonth={curMonth} />)}
                <tr className="subtotal">
                  <th className="sticky">Total {GROUP_LABEL[s.group]!.toLowerCase()}</th>
                  <td className="num">{fmt(s.subtotal.budget)}</td>
                  {s.subtotal.months.map((v, i) => <td key={i} className="num">{fmt(v)}</td>)}
                  <td className="num">{fmt(s.subtotal.ytd)}</td><td className="num">{fmt(s.subtotal.avg)}</td><td /><td className="num">{t.ytd.income ? `${((s.subtotal.ytd / t.ytd.income) * 100).toFixed(1)}%` : '—'}</td>
                </tr>
              </tbody>
            ))}
            <tbody className="bottom">
              <BottomRow label="Total income" values={t.income} ytd={t.ytd.income} budget={t.budgetTotals.income} n={t.monthsWithData} />
              <BottomRow label="Total spending" values={t.expenses} ytd={t.ytd.expenses} budget={t.budgetTotals.expenses} n={t.monthsWithData} />
              <BottomRow label="Net income" values={t.net} ytd={t.ytd.net} budget={t.budgetTotals.income - t.budgetTotals.expenses} n={t.monthsWithData} signed />
              <BottomRow label="Paid down debt (not spending)" values={t.loanPaid} ytd={t.ytd.loanPaid} budget={t.budgetTotals.debt} n={t.monthsWithData} />
              <BottomRow label="Total saved" values={t.saved} ytd={t.ytd.saved} budget={t.budgetTotals.saved} n={t.monthsWithData} />
              <BottomRow label="Left after saving (free cash)" values={t.freeCash} ytd={t.ytd.freeCash} budget={t.budgetTotals.income - t.budgetTotals.expenses - t.budgetTotals.debt - t.budgetTotals.saved - t.budgetTotals.invested} n={t.monthsWithData} signed strong />
            </tbody>
          </table>
        </div>
      </Glass>
      <p className="small muted" style={{ margin: 0 }}>Red cells: spending over budget, or saving under target. Averages count only months with income. Click a budget to edit it.</p>
    </div>
  );
}

function YearRow({ r, income, curMonth }: { r: TrackerRow; income: boolean; curMonth: number }) {
  const [editing, setEditing] = useState(false);
  const [raw, setRaw] = useState('');
  const commit = async () => { const v = raw.trim() === '' ? 0 : parseAmountInput(raw, 'CRC'); if (v !== null) await saveBudget(r.category.id, '*', v); setEditing(false); };
  const vsBad = income ? r.vsBudget > 0 : r.category.group === 'Savings' ? r.vsBudget > 0 : r.vsBudget < 0;
  return (
    <tr>
      <th className="sticky" scope="row">{r.category.name}{r.memo && <span className="row-memo" title="What you paid to your cards. The purchases were already counted when you made them, so it's not added to spending again.">paid to cards · not in total</span>}</th>
      <td className="num">
        {editing ? (
          <input className="input" style={{ height: 30, width: 110, fontSize: 13 }} autoFocus aria-label={`Budget for ${r.category.name}`} value={raw}
            onChange={(e) => setRaw(e.target.value)} onBlur={() => void commit()} onKeyDown={(e) => { if (e.key === 'Enter') void commit(); if (e.key === 'Escape') setEditing(false); }} />
        ) : (
          <button className="budget-btn" onClick={() => { setRaw(r.budget ? String(r.budget / 100) : ''); setEditing(true); }} aria-label={`${r.budget ? formatMoney(r.budget, 'CRC') : 'set'}, edit budget for ${r.category.name}`}>{r.budget ? formatMoney(r.budget, 'CRC') : 'set'}</button>
        )}
      </td>
      {r.months.map((v, i) => <td key={i} className={`num ${r.over[i] ? 'over' : ''} ${i === curMonth ? 'cur' : ''}`} title={r.over[i] ? 'Over budget' : undefined}>{fmt(v)}</td>)}
      <td className="num">{fmt(r.ytd)}</td>
      <td className="num">{fmt(r.avg)}</td>
      <td className="num" style={{ color: r.budget && vsBad ? 'var(--expense)' : undefined }}>{r.budget ? formatMoney(r.vsBudget, 'CRC', { parens: true }) : '—'}</td>
      <td className="num">{r.ytd ? `${(r.pctOfIncome * 100).toFixed(1)}%` : '—'}</td>
    </tr>
  );
}

function BottomRow({ label, values, ytd, budget, n, signed, strong }: { label: string; values: number[]; ytd: number; budget: number; n: number; signed?: boolean; strong?: boolean }) {
  const c = (v: number) => (signed && v < 0 ? 'var(--expense)' : undefined);
  return (
    <tr style={strong ? { fontWeight: 750 } : undefined}>
      <th className="sticky" scope="row">{label}</th>
      <td className="num" style={{ color: c(budget) }}>{fmt(budget)}</td>
      {values.map((v, i) => <td key={i} className="num" style={{ color: c(v) }}>{fmt(v)}</td>)}
      <td className="num" style={{ color: c(ytd) }}>{fmt(ytd)}</td>
      <td className="num" style={{ color: c(Math.round(ytd / n)) }}>{fmt(Math.round(ytd / n))}</td>
      <td /><td />
    </tr>
  );
}

// ── Plans: money moves with a target (never spending) ─────────────────────
function Plans() {
  const l = useLedger();
  const cur = todayISO().slice(0, 7);
  const f = l.flows.get(cur);
  const people = peopleSummary(l.debts, l.transactions, l.pots, l.balances);
  const savingsCats = l.categories.filter((c) => c.group === 'Savings' && !c.archived);
  const saveTarget = savingsCats.reduce((s, c) => s + budgetFor(l.budgets, c.id, cur), 0);
  const debtTarget = l.categories.filter((c) => c.group === 'Debt Service' && !c.archived).reduce((s, c) => s + budgetFor(l.budgets, c.id, cur), 0);
  const stockTarget = l.categories.filter((c) => c.group === 'Investment' && !c.archived).reduce((s, c) => s + budgetFor(l.budgets, c.id, cur), 0);
  const cardsNow = [...l.cards.now.values()].filter((c) => l.account.get(c.cardId)?.currency === 'CRC');
  const oldLeft = cardsNow.reduce((s, c) => s + c.old, 0);
  const loanPaid = f ? f.loanPaid - f.peoplePaid : 0;
  const plans: { key: string; title: string; done: number; target: number; note: string; to: string; to2?: string; tone: string }[] = [
    { key: 'save', title: 'Saving', done: f?.saved ?? 0, target: saveTarget, note: saveTarget ? `target ${formatMoney(saveTarget, 'CRC')} this month (your Savings budgets)` : 'Set a target on your Savings categories (Categories view).', to: `/transactions?month=${cur}&type=saved`, tone: 'var(--savings)' },
    { key: 'old', title: 'Old card debt', done: f?.cardPaidOld ?? 0, target: (f?.cardPaidOld ?? 0) + oldLeft, to2: `/transactions?month=${cur}&old=1`, note: oldLeft ? `${formatMoney(oldLeft, 'CRC')} still past due on your cards: it charges interest, pay it first.` : cardsNow.length ? 'No old debt on your cards. 🎉' : (f?.cardPaidOld ?? 0) > 0 ? 'Paid this month to cards the app doesn’t follow yet. Add your cards (Debts & cards → Balance check-in) to see what’s left.' : 'No cards tracked yet: add them in Debts & cards → Balance check-in.', to: '/debts', tone: 'var(--expense)' },
    ...people.map((p) => ({ key: p.debt.id, title: `Paying ${p.name} back`, done: p.paid, target: p.paid + p.owed, note: `${formatMoney(f?.peoplePaid ?? 0, 'CRC')} this month · still to pay ${formatMoney(p.stillToPay, 'CRC')} after the ${formatMoney(p.setAside, 'CRC')} set aside`, to: '/people', tone: 'var(--debt)' })),
    { key: 'loans', title: 'Loan payments', done: loanPaid, target: debtTarget, note: debtTarget ? `planned ${formatMoney(debtTarget, 'CRC')} this month (Debt payments budgets)` : 'No loan payment planned this month.', to: `/transactions?month=${cur}&type=loan`, tone: 'var(--debt)' },
    ...(stockTarget || f?.invested ? [{ key: 'stock', title: 'Stock to resell', done: f?.invested ?? 0, target: stockTarget, note: 'Money put into stock comes back when you sell it.', to: '/inventory/investment', tone: 'var(--accent)' }] : []),
  ];
  return (
    <div className="scroll-box fill plans-grid" tabIndex={0}>
      {plans.map((p) => {
        const pct = p.target > 0 ? Math.min(1, Math.max(0, p.done / p.target)) : 0;
        return (
          <Glass key={p.key} strong pad={18} className="plan-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' }}><b>{p.title}</b><Link to={p.to} className="small">Open →</Link></div>
            <div className="money" style={{ fontSize: 24, fontWeight: 750 }}><Link className="num-link" to={p.to2 ?? p.to} title="The movements behind this number">{formatMoney(p.done, 'CRC')}</Link>{p.target > 0 && <span className="small muted"> of {formatMoney(p.target, 'CRC')}</span>}</div>
            <div className="bar" aria-hidden><span style={{ width: `${pct * 100}%`, background: p.tone }} /></div>
            <span className="small muted">{p.note}</span>
          </Glass>
        );
      })}
      <p className="small muted" style={{ gridColumn: '1 / -1', margin: 0 }}>None of these count as spending, so they never inflate your living costs or your budget. They come out of your free cash: what's left after living costs.</p>
    </div>
  );
}
