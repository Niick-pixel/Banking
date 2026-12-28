import { LiquidRow } from '../design/LiquidRow';
/**
 * Home: the month at a glance, laid out like a modern finance dashboard.
 *   1. Money health (score ring, cushion, what to watch) + three pastel tiles
 *   2. Cash flow by week (with the next 3 weeks forecast) + what needs attention
 *   3. Upcoming bills (14 days) + spending by category against budget
 */
import { useMemo, useRef, useState } from 'react';
import { GLASS, useGlass } from '../design/lg/useGlass';
import { useWhereMoney } from './WhereMoney';
import { classify, COLUMN, ruleContextOf } from '../domain/rules';
import { Link, useNavigate } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertOctagon, AlertTriangle, ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, CreditCard, FileText, Landmark, Lightbulb, PiggyBank, Repeat, ShoppingBag, Trophy, Info, ListChecks } from 'lucide-react';
import { useLedger } from '../app/data';
import { usePref } from '../app/prefs';
import { useCssVar } from '../app/theme';
import { Empty, PageHeader } from '../ui/Sheet';
import { monthSummary } from '../domain/insights';
import { budgetFor } from '../domain/tracker';
import { emergencyFund, liquidSeries as liquidByMonth, netWorthSeries } from '../domain/networth';
import { formatMoney } from '../lib/money';
import { todayISO } from '../lib/dates';
import { useEssentials } from './NetWorth';
import { useCalendar } from '../app/useRecurring';
import { useCoach } from '../app/coach';
import { useCards } from './CardsWidget';
import { useSetup } from './Setup';
import { SPEND_GROUPS } from '../domain/spending';
import { moneyHealth, weekStart } from '../domain/healthScore';
import { shortMoney } from '../design/components';
import type { Severity } from '../coach/types';
import { BudgetPace, FundsAndDebts, RecentMovements } from './HomeMore';
import { GlassBtn } from '../design/liquid';
import { cap, monthLong, monthShort, t, useT, weekdayLong, type Key } from '../i18n';

const addDays = (d: string, n: number) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const MN = monthLong;
const MS = monthShort;
const DOW = weekdayLong;
const shift = (mk: string, d: number) => { const [y, m] = mk.split('-').map(Number) as [number, number]; const i = y * 12 + m - 1 + d; return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`; };
const dm = (iso: string) => `${Number(iso.slice(8, 10))} ${MS(Number(iso.slice(5, 7)) - 1)}`;
const crc = (v: number) => formatMoney(v, 'CRC', { decimals: 0 });

export default function Dashboard() {
  const l = useLedger();
  useT();
  const where = useWhereMoney();
  const coach = useCoach();
  const nav = useNavigate();
  const today = todayISO();
  const [mk, setMk] = useState(today.slice(0, 7));
  const [flowMode, setFlowMode] = useState<'weekly' | 'monthly'>('weekly');
  const [target] = usePref('savingsRateTarget');
  const [efTarget] = usePref('efTargetMonths');
  const year = Number(mk.slice(0, 4)), month = Number(mk.slice(5, 7));
  const isNow = mk === today.slice(0, 7);
  const f = l.flows.get(mk);
  const prev = l.flows.get(shift(mk, -1));
  const sum = monthSummary(f, prev, l.categories, l.budgets, target);
  const essentials = useEssentials(year);
  const nw = useMemo(() => netWorthSeries({ accounts: l.accounts, snapshots: l.snapshots, transactions: l.transactions, debts: l.debts, installments: l.installments, toCRC: l.toCRC }, Number(today.slice(0, 4)), today), [l, today]);
  // Available now at each month end, on ef.liquid's basis (dollars converted, her funds left out), for the spark and "% vs last month".
  const liquidSeries = useMemo(() => liquidByMonth(nw, l.accounts, l.pots, l.transactions, today, l.toCRC), [nw, l, today]);
  const calendar = useCalendar(today, addDays(today, 14));
  const setup = useSetup();
  const cards = useCards();
  const [axis, grid] = useCssVar(['--chart-axis', '--chart-grid']);
  const [cIn, cOut] = useCssVar(['--money-in', '--money-out']);
  // Living costs by day, by the rule book (the same basis as the Living costs tile, f.expenses): expenses in their
  // column, refunds subtracted, dollars converted, and of a loan payment only its interest (v0.61: before, the "vs same
  // day" trend counted whole loan and card payments and skipped dollars, so it compared a different number).
  const livingOf = useMemo(() => {
    const rctx = ruleContextOf(l.flowCtx);
    return (t: (typeof l.transactions)[number]): number => {
      if (t.date > today || t.kind === 'adjustment') return 0;
      if (t.kind === 'debt_payment') return t.tags.includes('settled') ? 0 : (l.flowCtx.toBase?.(t.interestPortion, t) ?? (t.currency === 'CRC' ? t.interestPortion : 0));
      const ty = classify(t, rctx);
      if (COLUMN[ty] !== 'living') return 0;
      return (ty === 'refund' ? -1 : 1) * (l.flowCtx.toBase?.(t.amount, t) ?? (t.currency === 'CRC' ? t.amount : 0));
    };
  }, [l, today]);
  const daily = useMemo(() => {
    const byDay = new Map<string, number>(), from = addDays(today, -400);
    for (const t of l.transactions) { if (t.date < from) break; if (t.dateEstimated) continue; const v = livingOf(t); if (v) byDay.set(t.date, (byDay.get(t.date) ?? 0) + v); }
    return { byDay };
  }, [l.transactions, today, livingOf]);

  if (!l.ready) return <div className="fit" aria-busy="true" />;
  if (!l.accounts.length) {
    return (<><PageHeader title="Northstar Economy" sub={t('home.tagline')} /><Empty title={t('home.welcome')}><p className="muted" style={{ margin: 0 }}>{t('home.importFirst')}</p><Link className="btn btn-primary" to="/import">{t('home.importWorkbook')}</Link></Empty></>);
  }

  // ── Health ──
  const current = nw.at(-1);
  const potBal = new Map(l.pots.map((p) => [p.id, l.balances.get(p.accountId)?.pots.get(p.id) ?? 0]));
  const ef = current ? emergencyFund(current, l.accounts, l.pots, potBal, essentials, l.toCRC) : null;
  const spendCats = l.categories.filter((c) => SPEND_GROUPS.includes(c.group as (typeof SPEND_GROUPS)[number]));
  const budgeted = spendCats.map((c) => ({ c, b: budgetFor(l.budgets, c.id, mk), v: Math.max(0, f?.byCategory.get(c.id) ?? 0) })).filter((x) => x.b > 0);
  const health = moneyHealth({
    savingsRate: f && f.income > 0 ? sum.savingsRate : undefined, savingsTarget: target,
    budgetsTotal: budgeted.length, budgetsOver: budgeted.filter((x) => x.v > x.b).length,
    efMonths: ef && essentials > 0 ? ef.liquidMonths : undefined, efTarget,
    cardUtilization: cards.utilization,
  });
  const run = coach?.run;
  const watch = (run?.dispatch.inbox ?? []).filter((i) => i.severity === 'critical' || i.severity === 'warning').slice(0, 2);

  // ── Tiles ──
  const liquid = ef?.liquid ?? l.accounts.filter((a) => a.isLiquid && a.type !== 'credit_card').reduce((s, a) => s + l.toCRC(l.balances.get(a.id)?.total ?? 0, a.currency), 0);
  const dayN = isNow ? Number(today.slice(8, 10)) : 31;
  const spentTo = (m: string, day: number) => { let s = 0; for (const [d, v] of daily.byDay) if (d.startsWith(m) && Number(d.slice(8, 10)) <= day) s += v; return s; };
  const spent = f?.expenses ?? 0;
  const prevSameDay = spentTo(shift(mk, -1), dayN);
  const spentDelta = prevSameDay > 0 ? spentTo(mk, dayN) / prevSameDay - 1 : undefined;
  const crcCards = cards.cards.filter((c) => c.account.currency === 'CRC');
  const owed = crcCards.reduce((s, c) => s + c.owed, 0);
  const usdOwed = cards.cards.filter((c) => c.account.currency === 'USD').reduce((s, c) => s + c.owed, 0);
  const nextCard = cards.cards.filter((c) => c.owed > 0 && c.daysToDue !== undefined).sort((a, b) => a.daysToDue! - b.daysToDue!)[0];

  // ── Cash flow ──
  type FlowRow = { label: string; in: number; out: number; fc: boolean; title: string };
  const flow: FlowRow[] = [];
  if (flowMode === 'weekly') {
    const thisWeek = weekStart(today);
    const incomeBy = new Map<string, number>();
    // By the rule book, like every other screen: money in = income, money out = living costs (dollars converted).
    const outBy = new Map<string, number>();
    const rctx = ruleContextOf(l.flowCtx);
    // Only the 9 weeks on the chart: movements are newest first, so stop once past the first of them.
    const from = addDays(thisWeek, -7 * 8);
    for (const t of l.transactions) {
      if (t.date < from) break;
      if (t.date > today || t.kind === 'adjustment') continue;
      const w = weekStart(t.date);
      const out = livingOf(t); // loan interest included (v0.61: its branch could never run, so weekly "out" missed it)
      if (out) { outBy.set(w, (outBy.get(w) ?? 0) + out); continue; }
      const ty = classify(t, rctx);
      if (COLUMN[ty] === 'income') incomeBy.set(w, (incomeBy.get(w) ?? 0) + (l.flowCtx.toBase?.(t.amount, t) ?? (t.currency === 'CRC' ? t.amount : 0)));
    }
    for (let k = 8; k >= 0; k--) { const w = addDays(thisWeek, -7 * k); flow.push({ label: dm(w), in: incomeBy.get(w) ?? 0, out: outBy.get(w) ?? 0, fc: false, title: t('home.weekOf', { d: dm(w) }) }); }
    if (run) {
      for (let k = 1; k <= 3; k++) {
        const w = addDays(thisWeek, 7 * k), end = addDays(w, 6);
        const days = run.forecast.days.filter((d) => d.date >= w && d.date <= end);
        const inc = days.reduce((s, d) => s + d.events.filter((e) => e.kind === 'income').reduce((a, e) => a + Math.abs(e.amount), 0), 0);
        const out = days.reduce((s, d) => s + d.variable + d.events.filter((e) => e.kind === 'bill').reduce((a, e) => a + Math.abs(e.amount), 0), 0);
        flow.push({ label: dm(w), in: inc, out, fc: true, title: t('home.weekOfFc', { d: dm(w) }) });
      }
    }
  } else {
    for (let k = 5; k >= 0; k--) { const m = shift(today.slice(0, 7), -k); const x = l.flows.get(m); flow.push({ label: MS(Number(m.slice(5)) - 1), in: x?.income ?? 0, out: x?.expenses ?? 0, fc: false, title: `${cap(MN(Number(m.slice(5)) - 1))} ${m.slice(0, 4)}` }); }
  }
  const fcRows = flow.filter((r) => r.fc);
  const biggestFc = fcRows.reduce<FlowRow | undefined>((b, r) => (!b || r.out > b.out ? r : b), undefined);

  // ── Needs attention ──
  const nextStep = setup.steps?.find((s: { done: boolean }) => !s.done) as { title: string; why: string; to: string } | undefined;
  const attn = (run?.dispatch.inbox ?? []).slice(0, nextStep ? 3 : 4);
  const attnCount = (run?.dispatch.inbox.length ?? 0) + (nextStep ? 1 : 0);

  // ── Bills ──
  const bills = calendar.filter((e) => (e.status === 'upcoming' || e.status === 'pending') && e.tone !== 'income').sort((a, b) => a.date.localeCompare(b.date));
  const billsTotal = bills.reduce((s, b) => s + (b.amount ?? 0), 0);

  // ── Spending by category ──
  // Same basis as the Living costs card (v0.56): what you consumed, by category. Card payments, loan principal and
  // savings are not spending (the purchases were already counted), so they are one line of their own below.
  const spendRows = [...(f?.livingByCategory ?? [])].map(([id, v]) => ({ c: l.category.get(id)!, v })).filter((x) => x.c && x.v > 0).sort((a, b) => b.v - a.v);
  const spendTotal = Math.max(0, f?.expenses ?? 0);
  const uncategorized = Math.max(0, spendTotal - spendRows.reduce((s, x) => s + x.v, 0));
  const paidOnDebts = f ? f.cardPaid + f.loanPaid : 0;
  // Living costs are compared with living budgets only: loan and card payments aren't in the spent figure, so their
  // budgets (Debt Service) can't be in the budget figure either (v0.61: they were, so a paid loan read as "under budget").
  const spendBudget = spendCats.filter((c) => c.group !== 'Debt Service').reduce((s, c) => s + budgetFor(l.budgets, c.id, mk), 0);
  const top = spendRows.slice(0, 4);
  const rest = spendRows.slice(4).reduce((s, x) => s + x.v, 0) + uncategorized;
  const restCount = spendRows.slice(4).length + (uncategorized > 0 ? 1 : 0);

  const hour = new Date().getHours();
  const greet = hour < 12 ? t('home.morning') : hour < 19 ? t('home.afternoon') : t('home.evening');

  // ── Headline cards: a small chart beside each number ──
  const liqPrev = liquidSeries.length >= 2 ? liquidSeries.at(-2)! : undefined;
  const liqDelta = liqPrev && liqPrev > 0 ? liquid / liqPrev - 1 : undefined;
  const budgetUse = spendBudget > 0 ? spent / spendBudget : undefined;
  const util = cards.totalLimit > 0 ? Math.min(1, owed / cards.totalLimit) : undefined;

  return (
    <div className="home home-v2">
      <header className="home-head">
        <div style={{ minWidth: 0 }}>
          <div className="when">{cap(DOW(new Date(`${today}T12:00:00Z`).getUTCDay()))}, {dm(today)} · {t('home.allAccounts')}</div>
          <h1>{greet}</h1>
          <p className="home-line">{watch.length > 0
            ? <><b>{t.n('home.toWatch', watch.length)}</b> {watch.map((w) => w.title.replace(/\.$/, '')).join('; ')}.</>
            : t('home.nothingUrgent')}</p>
        </div>
        <div className="page-actions">
          <MonthPill label={isNow ? t('home.thisMonth') : `${cap(MN(month - 1))} ${year}`} isNow={isNow} onPrev={() => setMk(shift(mk, -1))} onNow={() => setMk(today.slice(0, 7))} onNext={() => setMk(shift(mk, 1))} />
          <Link className="btn btn-quiet" to="/reports"><FileText size={15} aria-hidden /> {t('home.monthReport')}</Link>
        </div>
      </header>

      <div className="kpi-row" data-tour="kpis">
        <section className="home-card lg-card kpi" aria-label={t('home.healthAria', { score: health.score, label: t(HEALTH[health.label]) })}>
          <div className="kpi-top"><span className="kpi-label">{t('home.health')}</span><span className={`h-tag ${health.label === 'Good' ? 'good' : health.label === 'Fair' ? 'warn' : 'bad'}`}>{t(HEALTH[health.label])}</span></div>
          <div className="kpi-body">
            <div className="kpi-main">
              <div className="kpi-val">{health.score}<small>/100</small></div>
              <div className="kpi-sub">{ef && essentials > 0 ? t('home.cushion', { n: ef.liquidMonths.toFixed(1), target: efTarget }) : t('home.keepLogging')}</div>
            </div>
            <Gauge value={health.score / 100} parts={health.parts.map((p) => ({ label: t(`home.part.${p.id}`), score: Math.round(p.score), max: p.max }))} />
          </div>
        </section>

        <Link to="/net-worth" className="home-card lg-card kpi" aria-label={`${t('home.available')} ${crc(liquid)}`}>
          <div className="kpi-top"><span className="kpi-label">{t('home.available')}</span>{liqDelta !== undefined && <span className={`kpi-trend ${liqDelta >= 0 ? 'up' : 'down'}`}>{liqDelta >= 0 ? <ArrowUpRight size={12} aria-hidden /> : <ArrowDownRight size={12} aria-hidden />}{t('home.vsLastMonth', { pct: Math.abs(liqDelta * 100).toFixed(1) })}</span>}</div>
          <div className="kpi-val">{crc(liquid)}</div>
          {liquidSeries.length >= 2 && <Spark values={liquidSeries} />}
          <div className="kpi-sub">{run ? t.rich('home.safeUntil', { amt: <b className="money">{shortMoney(run.safe.value)}</b>, d: dm(run.safe.until) }) : t('home.inLiquid')}{where.total.hers > 0 && <> · {t('home.isHers', { amt: shortMoney(where.total.hers) })}</>}</div>
        </Link>

        <Link to={`/transactions?month=${mk}&col=living`} className="home-card lg-card kpi" title={t('home.openInActivity')}>
          <div className="kpi-top"><span className="kpi-label">{t('home.livingIn', { m: t.lang() === 'es' ? MS(month - 1) : MN(month - 1) })}</span>{spentDelta !== undefined && <span className={`kpi-trend ${spentDelta > 0 ? 'down' : 'up'}`}>{spentDelta >= 0 ? <ArrowUpRight size={12} aria-hidden /> : <ArrowDownRight size={12} aria-hidden />}{t('home.vsSameDay', { pct: Math.abs(spentDelta * 100).toFixed(1) })}</span>}</div>
          <div className="kpi-body">
            <div className="kpi-main">
              <div className="kpi-val">{crc(spent)}</div>
              <div className="kpi-sub">{spendBudget > 0 ? t('home.ofBudgeted', { amt: crc(spendBudget) }) : t('home.noBudgets')}</div>
            </div>
            {budgetUse !== undefined && <Ring value={budgetUse} label={t('home.budgetUsed', { pct: Math.round(budgetUse * 100) })} />}
          </div>
        </Link>

        <Link to="/debts" className="home-card lg-card kpi" aria-label={`${t('home.owedCards')} ${crc(owed)}`}>
          <div className="kpi-top"><span className="kpi-label">{t('home.owedCards')}</span><span className="kpi-meta">{nextCard ? (nextCard.daysToDue === 0 ? t('home.dueToday') : t.n('home.nextDueIn', nextCard.daysToDue!)) : t('home.nothingDue')}</span></div>
          <div className="kpi-body">
            <div className="kpi-main">
              <div className="kpi-val">{crc(owed)}</div>
              <div className="kpi-sub">{nextCard ? nextCard.account.name : t('home.noCardDue')}{usdOwed > 0 && <> · +{formatMoney(usdOwed, 'USD')}</>}</div>
            </div>
            {util !== undefined && (
              <div className="kpi-split" role="img" aria-label={t('home.limitsUsed', { pct: Math.round(util * 100) })}>
                <div className="kpi-split-bar"><span className="used" style={{ flex: util }} /><span className="free" style={{ flex: 1 - util }} /></div>
                <div className="kpi-split-nums"><span className="used">{t('home.pctUsed', { pct: Math.round(util * 100) })}</span><span className="free">{t('home.free', { amt: shortMoney(Math.max(0, cards.totalLimit - owed)) })}</span></div>
              </div>
            )}
          </div>
        </Link>
      </div>

      <div className="home-row main-row">
        <section className="home-card lg-card span-8" aria-label={t('home.cashFlow')}>
          <div className="head">
            <h2>{t('home.cashFlow')}</h2>
            <div className="h-legend"><span><i style={{ background: cIn }} />{t('home.moneyIn')}</span><span><i style={{ background: cOut }} />{t('home.moneyOut')}</span>{flowMode === 'weekly' && fcRows.length > 0 && <span><i className="fc" />{t('home.forecast')}</span>}</div>
            <LiquidRow className="segmented" role="radiogroup" aria-label={t('home.cashFlowPeriod')}>
              {(['weekly', 'monthly'] as const).map((m) => <button key={m} role="radio" data-lq aria-checked={flowMode === m} onClick={() => setFlowMode(m)}>{m === 'weekly' ? t('home.weekly') : t('home.monthly')}</button>)}
            </LiquidRow>
          </div>
          <div className="flow-chart" role="img" aria-label={`${t('home.inAndOut')} ${flow.map((r) => t('home.inOutRow', { w: r.title, i: crc(r.in), o: crc(r.out) })).join('; ')}`}>
            <ResponsiveContainer>
              <BarChart data={flow} margin={{ top: 18, right: 4, left: 0, bottom: 0 }} barGap={4} barCategoryGap="26%">
                <defs>
                  <linearGradient id="fade-in" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={cIn} /><stop offset="1" stopColor={cIn} stopOpacity=".55" /></linearGradient>
                  <linearGradient id="fade-out" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={cOut} /><stop offset="1" stopColor={cOut} stopOpacity=".6" /></linearGradient>
                  <pattern id="hatch-in" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill={cIn} opacity=".18" /><line x1="0" y1="0" x2="0" y2="6" stroke={cIn} strokeWidth="2" opacity=".5" /></pattern>
                  <pattern id="hatch-out" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill={cOut} opacity=".2" /><line x1="0" y1="0" x2="0" y2="6" stroke={cOut} strokeWidth="2" opacity=".6" /></pattern>
                </defs>
                <CartesianGrid vertical={false} stroke={grid} strokeDasharray="3 4" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: axis, fontSize: 11 }} interval={0} />
                <YAxis tickLine={false} axisLine={false} tick={{ fill: axis, fontSize: 11 }} width={48} tickFormatter={(v: number) => shortMoney(v)} />
                {fcRows.length > 0 && <ReferenceArea ifOverflow="visible" x1={fcRows[0]!.label} x2={fcRows.at(-1)!.label} fill="color-mix(in srgb, var(--money-in) 4%, transparent)" stroke="color-mix(in srgb, var(--money-in) 22%, transparent)" strokeDasharray="2 5" label={{ value: t('home.forecast').toLocaleUpperCase(), position: 'insideTopRight', fill: 'var(--text-dim)', fontSize: 10, fontWeight: 700 }} />}
                <Tooltip formatter={(v: number, n: string) => [crc(v), n]} labelFormatter={(_, p) => (p?.[0]?.payload as FlowRow | undefined)?.title ?? ''} contentStyle={{ background: 'var(--bg-raised)', border: '1px solid var(--glass-stroke)', borderRadius: 12, fontSize: 12 }} cursor={{ fill: 'rgb(var(--shadow-rgb) / .04)' }} />
                <Bar dataKey="in" name={t('home.moneyIn')} radius={[6, 6, 6, 6]} maxBarSize={18}>{flow.map((r) => <Cell key={r.label} fill={r.fc ? 'url(#hatch-in)' : 'url(#fade-in)'} stroke={r.fc ? cIn : undefined} strokeDasharray={r.fc ? '3 3' : undefined} />)}</Bar>
                <Bar dataKey="out" name={t('home.moneyOut')} radius={[6, 6, 6, 6]} maxBarSize={18}>{flow.map((r) => <Cell key={r.label} fill={r.fc ? 'url(#hatch-out)' : 'url(#fade-out)'} stroke={r.fc ? cOut : undefined} strokeDasharray={r.fc ? '3 3' : undefined} />)}</Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          {biggestFc && biggestFc.out > 0 && <p className="small muted" style={{ margin: 0 }}>{t.rich('home.busiest', { w: <b>{biggestFc.title.replace(t('home.fcSuffix'), '')}</b>, amt: crc(biggestFc.out) })}</p>}
        </section>

        <section className="home-card lg-card span-4" aria-label={t('home.attention')}>
          <div className="head"><h2>{t('home.attention')} {attnCount > 0 && <span className="h-count">{attnCount}</span>}</h2><Link to="/coach">{t('home.viewAll')}</Link></div>
          {attn.length === 0 && !nextStep ? <p className="muted small" style={{ margin: 0 }}>{t('home.nothingNeeds')}</p> : (
            <ul className="attn">
              {nextStep && <li><span className="ico info"><ListChecks size={16} aria-hidden /></span><span><b>{nextStep.title}</b><small>{nextStep.why}</small></span><Link className="btn btn-sm btn-primary" to={nextStep.to}>{t('home.setUp')}</Link></li>}
              {attn.map((i) => {
                const ic = ICON[i.severity];
                const p = (i.action?.payload ?? {}) as Record<string, unknown>;
                // Cards whose button does something (add a bill, confirm it, raise a plan) are worked on in the Coach, not on a bare page.
                const acts = !!(p.recurring || p.quickAdd || p.extra || p.ruleId || p.ids);
                const to = i.action?.kind === 'open' && !acts && typeof p.to === 'string' ? p.to : `/coach`;
                const label = i.action?.kind === 'open' && !acts ? i.action.label : t('home.review');
                return (
                  <li key={i.dedupeKey}>
                    <span className={`ico ${ic.tone}`}><ic.Icon size={16} aria-hidden /></span>
                    <span><b title={i.title}>{i.title}</b><small title={i.body}>{i.body}</small></span>
                    <GlassBtn className="btn btn-sm btn-quiet" onClick={() => nav(to)}>{label.length > 16 ? t('home.review') : label}</GlassBtn>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <div className="home-row five-row">
        <section className="home-card lg-card span-4" aria-label={t('home.bills')}>
          <div className="head"><h2>{t('home.bills')} <span className="small muted" style={{ fontWeight: 500 }}>{crc(billsTotal)} · {t('home.days14')}</span></h2><Link to="/calendar">{t('home.viewAll')}</Link></div>
          {bills.length === 0 ? <p className="muted small" style={{ margin: 0 }}>{t('home.noBills2w')}</p> : (
            <table className="h-bills">
              <thead><tr><th>{t('home.th.what')}</th><th>{t('home.th.due')}</th><th className="num">{t('home.th.amount')}</th><th style={{ textAlign: 'right' }}>{t('home.th.status')}</th></tr></thead>
              <tbody>
                {bills.slice(0, 5).map((b, k) => {
                  const S = SOURCE[b.source];
                  const st = b.status === 'pending' ? { t: t('today.toConfirm'), c: 'warn' } : { t: t(S.status), c: b.source === 'card' ? 'info' : 'good' };
                  return (
                    <tr key={k} onClick={() => nav(b.to)} style={{ cursor: 'pointer' }}>
                      <td><Link to={b.to} className="what" style={{ color: 'inherit', textDecoration: 'none' }}><span className="b-ico"><S.Icon size={15} aria-hidden /></span><span><b>{b.title}</b><small>{t(S.label)}</small></span></Link></td>
                      <td>{b.date === today ? t('common.today') : dm(b.date)}</td>
                      <td className="num">{b.amount !== undefined ? crc(b.amount) : '—'}</td>
                      <td style={{ textAlign: 'right' }}><span className={`h-tag ${st.c}`}><i />{st.t}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>

        <section className="home-card lg-card span-4" aria-label={t('home.spendByCat')}>
          <div className="head"><h2>{t('home.spendByCat')}</h2><span className="small muted">{cap(MN(month - 1))}</span></div>
          <div className="spend-total"><b>{crc(spendTotal)}</b>{spendBudget > 0 && <span className={`h-tag ${spendTotal <= spendBudget ? 'good' : 'bad'}`}>{crc(Math.abs(spendBudget - spendTotal))} {spendTotal <= spendBudget ? t('home.underBudget') : t('home.overBudget')}</span>}
            {paidOnDebts > 0 && <Link to="/debts" className="h-debt-line small" title={t('home.alsoPaid', { amt: crc(paidOnDebts) })}>{t('home.toDebts', { amt: shortMoney(paidOnDebts) })}</Link>}</div>
          {spendTotal > 0 && (
            <div className="h-stack" role="img" aria-label={`${t('home.split')} ${top.map((x) => `${x.c.name} ${Math.round((x.v / spendTotal) * 100)}%`).join(', ')}${rest ? `, ${t('home.everythingElse').toLocaleLowerCase()} ${Math.round((rest / spendTotal) * 100)}%` : ''}`}>
              {top.map((x, k) => <span key={x.c.id} style={{ flex: x.v, background: `var(--cat-${k + 1})` }} />)}
              {rest > 0 && <span style={{ flex: rest, background: 'var(--cat-5)' }} />}
            </div>
          )}
          <ul className="h-cats">
            {top.map((x, k) => {
              const b = budgetFor(l.budgets, x.c.id, mk);
              const pct = b > 0 && x.c.group !== 'Debt Service' ? x.v / b : undefined; // a loan's row here is its interest only
              const st = x.c.group === 'Debt Service' ? { t: t('home.interest'), c: '' } : pct === undefined ? { t: t('home.noBudget'), c: '' } : pct > 1 ? { t: t('home.pctOver', { pct: Math.round((pct - 1) * 100) }), c: 'over' } : pct >= 0.9 ? { t: t('home.onBudget'), c: '' } : { t: t('home.pctUnder', { pct: Math.round((1 - pct) * 100) }), c: 'under' };
              return (<li key={x.c.id}><i style={{ background: `var(--cat-${k + 1})` }} /><Link to={`/transactions?month=${mk}&cat=${x.c.id}`}>{x.c.name}</Link><span className={`st ${st.c}`}>{st.t}</span><span className="amt">{crc(x.v)}</span></li>);
            })}
            {rest > 0 && <li><i style={{ background: 'var(--cat-5)' }} /><Link to="/tracker">{t('home.everythingElse')}</Link><span className="st">{restCount === 1 && uncategorized > 0 ? t('home.noCategory') : t.n('home.categories', restCount)}</span><span className="amt">{crc(rest)}</span></li>}
            {top.length === 0 && rest === 0 && <li style={{ display: 'block' }} className="muted small">{t('home.noSpending')}</li>}
          </ul>
        </section>
        <BudgetPace month={mk} />
        <FundsAndDebts />
        <RecentMovements month={mk} />
      </div>
    </div>
  );
}

const ICON: Record<Severity, { Icon: typeof Info; tone: string }> = {
  critical: { Icon: AlertOctagon, tone: 'bad' }, warning: { Icon: AlertTriangle, tone: 'warn' },
  heads_up: { Icon: Lightbulb, tone: 'info' }, info: { Icon: Info, tone: 'info' }, win: { Icon: Trophy, tone: 'good' },
};
const SOURCE: Record<'recurring' | 'tasa_cero' | 'debt' | 'card' | 'self_loan', { Icon: typeof Info; label: Key; status: Key }> = {
  recurring: { Icon: Repeat, label: 'home.src.recurring', status: 'home.st.scheduled' },
  tasa_cero: { Icon: ShoppingBag, label: 'home.src.tasaCero', status: 'home.st.scheduled' },
  debt: { Icon: Landmark, label: 'home.src.debt', status: 'home.st.planned' },
  card: { Icon: CreditCard, label: 'home.src.card', status: 'home.st.cardDue' },
  self_loan: { Icon: PiggyBank, label: 'home.src.selfLoan', status: 'home.st.planned' },
};
const HEALTH: Record<'Good' | 'Fair' | 'Needs work', Key> = { Good: 'home.good', Fair: 'home.fair', 'Needs work': 'home.needsWork' };

/** Over 999% the ring says ">999%" (the exact number is on hover). */
const pctText = (v: number) => (v * 100 > 999 ? '>999%' : `${Math.round(v * 100)}%`);

/** ‹ This month › as one small piece of floating glass (the kit's bar preset). */
function MonthPill({ label, isNow, onPrev, onNow, onNext }: { label: string; isNow: boolean; onPrev: () => void; onNow: () => void; onNext: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useGlass(ref, GLASS.bar);
  return (
    <div ref={ref} className="month-pill" role="group" aria-label={t('home.month')}>
      <button type="button" aria-label={t('home.prevMonth')} onClick={onPrev}><ChevronLeft size={16} aria-hidden /></button>
      <button type="button" className="month-now" aria-pressed={isNow} onClick={onNow}>{label}</button>
      <button type="button" aria-label={t('home.nextMonth')} disabled={isNow} onClick={onNext}><ChevronRight size={16} aria-hidden /></button>
    </div>
  );
}

/** A half-circle gauge (0..1) with the score's parts as small numbers under it. */
function Gauge({ value, parts }: { value: number; parts: { label: string; score: number; max: number }[] }) {
  const v = Math.max(0, Math.min(1, value));
  const r = 30, len = Math.PI * r;
  const tone = v >= 0.7 ? 'var(--income)' : v >= 0.45 ? 'var(--debt)' : 'var(--expense)';
  return (
    <div className="kpi-gauge" aria-hidden>
      <svg viewBox="0 0 72 40" width="72" height="40">
        <path d="M6 36 A30 30 0 0 1 66 36" fill="none" stroke="rgb(var(--shadow-rgb) / .1)" strokeWidth="7" strokeLinecap="round" />
        <path d="M6 36 A30 30 0 0 1 66 36" fill="none" stroke={tone} strokeWidth="7" strokeLinecap="round" strokeDasharray={`${v * len} ${len}`} />
      </svg>
      <div className="kpi-gauge-parts">{parts.map((p) => <span key={p.label} title={t('home.partOf', { label: p.label, score: p.score, max: p.max })}>{p.score}</span>)}</div>
    </div>
  );
}

/** A ring (0..1, more than 1 is over and turns red). */
function Ring({ value, label }: { value: number; label: string }) {
  const r = 19, C = 2 * Math.PI * r, v = Math.min(1, value);
  return (
    <svg className="kpi-ring" viewBox="0 0 48 48" width="48" height="48" role="img" aria-label={label}>
      <circle cx="24" cy="24" r={r} fill="none" stroke="rgb(var(--shadow-rgb) / .1)" strokeWidth="6" />
      <circle cx="24" cy="24" r={r} fill="none" stroke={value > 1 ? 'var(--expense)' : value > 0.9 ? 'var(--debt)' : 'var(--income)'} strokeWidth="6" strokeLinecap="round" strokeDasharray={`${v * C} ${C}`} transform="rotate(-90 24 24)" />
      <text x="24" y="27.5" textAnchor="middle" fontSize="10" fontWeight="700" fill="currentColor">{pctText(value)}</text>
      <title>{`${Math.round(value * 100)}%`}</title>
    </svg>
  );
}

/** A small filled line of the months so far. */
function Spark({ values }: { values: number[] }) {
  const W = 300, H = 34;
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * W, H - 3 - ((v - min) / span) * (H - 6)] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  return (
    <svg className="kpi-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
      <path d={`${line} L${W} ${H} L0 ${H} Z`} fill="color-mix(in srgb, var(--money-in) 14%, transparent)" />
      <path d={line} fill="none" stroke="var(--money-in)" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
