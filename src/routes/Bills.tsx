import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLedger } from '../app/data';
import { usePendingReminders, useCalendar } from '../app/useRecurring';
import { places } from '../app/QuickAdd';
import { Glass, Pill, Segmented } from '../design/components';
import { PageHeader, Sheet } from '../ui/Sheet';
import { ChipGroup } from '../design/components/ChipGroup';
import { describeSchedule, occurrences, suggestRecurring, templateAmount, type CalendarEvent, type Schedule } from '../domain/recurring';
import { confirmOccurrence, newId, saveRecurring, skipOccurrence } from '../db/repo';
import { usePref } from '../app/prefs';
import { usePersisted } from '../app/persist';
import type { RecurringRule } from '../domain/schemas';
import { formatMoney, parseAmountInput, priv } from '../lib/money';
import { daysInMonth, formatDateCR, lastDayOfMonth, todayISO, toISO } from '../lib/dates';
import { GlassBtn } from '../design/liquid';

const MN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** ₡185k, ₡1.2M: fits in a calendar cell. */
const shortRaw = (v: number) => { const c = Math.abs(v) / 100; return c >= 1_000_000 ? `₡${(c / 1_000_000).toFixed(c >= 10_000_000 ? 0 : 1)}M` : c >= 1000 ? `₡${Math.round(c / 1000)}k` : `₡${Math.round(c)}`; };
const short = (v: number) => priv(shortRaw(v));
const TONE: Record<CalendarEvent['tone'], string> = { income: 'var(--income)', expense: 'var(--expense)', savings: 'var(--savings)', debt: 'var(--debt)', card: 'rgb(var(--accent))', info: 'var(--text-3)' };
const addDays = (d: string, n: number) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

/** Activity → Calendar (month grid + what happened / is due each day) and Activity → Bills (recurring items, to confirm, suggestions). */
export default function Bills({ mode = 'bills' }: { mode?: 'calendar' | 'bills' }) {
  const l = useLedger();
  const today = todayISO();
  const [ym, setYm] = useState(today.slice(0, 7));
  const [day, setDay] = useState<string | null>(today);
  const [edit, setEdit] = useState<RecurringRule | 'new' | null>(null);
  const cal = mode === 'calendar';
  // The calendar is also where bills live now: the side panel switches between the picked day, recurring items and suggestions.
  const [tabRaw, setTab] = usePersisted<'day' | 'next' | 'rec' | 'sug'>(cal ? 'cal.tab' : 'bills.tab2', cal ? 'day' : 'next');
  const tab = cal ? (tabRaw === 'next' ? 'day' : tabRaw) : tabRaw === 'day' ? 'next' : tabRaw;
  const [payroll] = usePref('payroll');
  const pending = usePendingReminders();
  const [y, m] = ym.split('-').map(Number) as [number, number];
  const m0 = m;
  const monthEvents = useCalendar(`${ym}-01`, lastDayOfMonth(y, m));
  const next60 = useCalendar(addDays(today, 1), addDays(today, 60));
  const suggestions = useMemo(() => suggestRecurring(l.transactions, l.categories, l.accounts, payroll, today, l.recurring), [l, payroll, today]);
  const shift = (d: number) => { const i = y * 12 + m - 1 + d; setYm(`${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`); };

  // Calendar grid, Monday first.
  const firstDow = (new Date(`${ym}-01T00:00:00Z`).getUTCDay() + 6) % 7;
  const cells: (string | null)[] = [...Array(firstDow).fill(null), ...Array.from({ length: daysInMonth(y, m) }, (_, i) => toISO(y, m, i + 1))];
  while (cells.length % 7) cells.push(null);
  const byDay = new Map<string, CalendarEvent[]>();
  for (const e of monthEvents) byDay.set(e.date, [...(byDay.get(e.date) ?? []), e]);
  // Bills the app spotted in your history but you haven't added yet: shown dashed, one tap to add.
  const suggestedByDay = useMemo(() => {
    const m = new Map<string, typeof suggestions>();
    for (const sg of suggestions) for (const d of occurrences(sg.rule.schedule, sg.rule.startDate, `${ym}-01`, lastDayOfMonth(y, m0))) m.set(d, [...(m.get(d) ?? []), sg]);
    return m;
  }, [suggestions, ym, y, m0]);
  const daySuggested = day ? suggestedByDay.get(day) ?? [] : [];
  const dayEvents = day ? byDay.get(day) ?? [] : [];
  const dayTx = day ? l.transactions.filter((t) => t.date === day && !t.recurringId && t.kind !== 'adjustment') : [];
  // What actually happened on past days (everything you logged, not only recurring).
  const spentByDay = useMemo(() => {
    const m = new Map<string, { out: number; in: number }>();
    for (const t of l.transactions) {
      if (!t.date.startsWith(ym) || t.currency !== 'CRC') continue;
      const cur = m.get(t.date) ?? { out: 0, in: 0 };
      if (t.kind === 'expense' || t.kind === 'debt_payment') cur.out += t.amount;
      else if (t.kind === 'income') cur.in += t.amount;
      m.set(t.date, cur);
    }
    return m;
  }, [l.transactions, ym]);
  const monthIn = monthEvents.filter((e) => e.tone === 'income' && e.status !== 'skipped').reduce((s, e) => s + (e.amount ?? 0), 0);
  const monthOut = monthEvents.filter((e) => ['expense', 'debt', 'card'].includes(e.tone) && e.source !== 'tasa_cero' && e.status !== 'skipped').reduce((s, e) => s + (e.amount ?? 0), 0);
  const monthSave = monthEvents.filter((e) => e.tone === 'savings' && e.status !== 'skipped').reduce((s, e) => s + (e.amount ?? 0), 0);
  const leftToPay = monthEvents.filter((e) => ['expense', 'debt', 'card'].includes(e.tone) && e.source !== 'tasa_cero' && e.date >= today && e.status !== 'posted' && e.status !== 'skipped').reduce((s, e) => s + (e.amount ?? 0), 0);
  const inflow = next60.filter((e) => e.tone === 'income').reduce((s, e) => s + (e.amount ?? 0), 0);
  const outflow = next60.filter((e) => ['expense', 'debt', 'card', 'savings'].includes(e.tone) && e.source !== 'tasa_cero').reduce((s, e) => s + (e.amount ?? 0), 0);

  // ── v0.50 Calendar: the month on the left, the month in numbers on the right, the picked day and the
  // bills underneath, and how the days ran at the bottom. ──
  if (cal) {
    const isThisMonth = ym === today.slice(0, 7);
    const pastDays = cells.filter((d): d is string => !!d && d <= today);
    const outs = pastDays.map((d) => spentByDay.get(d)?.out ?? 0);
    const spentSoFar = outs.reduce((a, b) => a + b, 0);
    const avg = pastDays.length ? spentSoFar / pastDays.length : 0;
    const noSpend = outs.filter((v) => v === 0).length;
    const biggest = pastDays.map((d) => ({ d, v: spentByDay.get(d)?.out ?? 0 })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
    const heavy = (v: number) => avg > 0 && v > 2 * avg;
    // Streaks of days with nothing spent.
    let run = 0, longest = 0;
    for (const v of outs) { run = v === 0 ? run + 1 : 0; longest = Math.max(longest, run); }
    const streakNow = run;
    const overAvg = outs.filter((v) => heavy(v)).length;
    const byDow = DOW.map((_, i) => {
      const ds = pastDays.filter((d) => (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7 === i);
      return { n: ds.length, v: ds.reduce((a, d) => a + (spentByDay.get(d)?.out ?? 0), 0) };
    });
    const dowMax = Math.max(1, ...byDow.map((x) => x.v));
    const catSum = new Map<string, number>();
    for (const t of l.transactions) {
      if (!t.date.startsWith(ym) || t.kind !== 'expense' || t.currency !== 'CRC' || !('categoryId' in t) || !t.categoryId) continue;
      catSum.set(t.categoryId, (catSum.get(t.categoryId) ?? 0) + t.amount);
    }
    const cats = [...catSum].map(([id, v]) => ({ name: l.category.get(id)?.name ?? '—', v })).sort((a, b) => b.v - a.v).slice(0, 5);
    const catMax = Math.max(1, ...cats.map((c) => c.v));
    const count = (tones: string[]) => monthEvents.filter((e) => tones.includes(e.tone) && e.source !== 'tasa_cero' && e.status !== 'skipped').length;
    const nextBill = next60.find((e) => e.tone !== 'income' && e.tone !== 'info');
    const weeks: (string | null)[][] = [];
    for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
    const editRule = (id: string) => setEdit(l.recurring.find((r) => r.id === id) ?? null);

    return (
      <div className="cal-page">
        <PageHeader title="Calendar" sub={`${MN[m - 1]} ${y} · what you spent each day, and what is due${pending.length ? ` · ${pending.length} to confirm` : ''}`}>
          <GlassBtn className="btn btn-primary" onClick={() => setEdit('new')}>+ Recurring</GlassBtn>
        </PageHeader>

        <div className="cal-top-grid">
          <section className="home-card cal-card" aria-label={`Calendar ${MN[m - 1]} ${y}`}>
            <div className="cal-card-head">
              <h2 className="cal-title">{MN[m - 1]} {y}</h2>
              <p className="small muted">One square per day. Green: nothing spent. Red: more than twice the month's daily average. Pick a day to see it below.</p>
            </div>
            <div className="cal-toolbar">
              <button className="btn btn-sm" onClick={() => shift(-1)}>← Previous</button>
              <button className="btn btn-sm" disabled={isThisMonth} onClick={() => setYm(today.slice(0, 7))}>This month</button>
              <button className="btn btn-sm" onClick={() => shift(1)}>Next →</button>
              <span className="cal-legend small muted">
                {(['income', 'expense', 'savings', 'debt', 'card'] as const).map((t) => <span key={t}><i style={{ background: TONE[t] }} />{{ income: 'Income', expense: 'Bills', savings: 'Savings', debt: 'Debt', card: 'Card / Tasa Cero' }[t]}</span>)}
                {suggestions.length > 0 && <span><i className="cal-legend-suggested" aria-hidden />Not added yet</span>}
              </span>
            </div>
            <div className="cal2" role="group" aria-label={`Days of ${MN[m - 1]} ${y}`}>
              {DOW.map((d) => <div key={d} className="cal-dow" aria-hidden="true">{d}</div>)}
              <div className="cal-dow" aria-hidden="true">Week</div>
              {weeks.map((wk, wi) => {
                const days = wk.filter((d): d is string => !!d);
                const wOut = days.reduce((a, d) => a + (d <= today ? spentByDay.get(d)?.out ?? 0 : 0), 0);
                const wN = days.reduce((a, d) => a + l.transactions.filter((t) => t.date === d && t.kind !== 'adjustment').length, 0);
                return [
                  ...wk.map((d, i) => {
                    if (!d) return <div key={`x${wi}-${i}`} className="cal-cell empty" />;
                    const evs = byDay.get(d) ?? [];
                    const out = spentByDay.get(d)?.out ?? 0;
                    const past = d <= today;
                    const mood = !past ? '' : out === 0 ? 'nospend' : heavy(out) ? 'heavy' : 'spent';
                    return (
                      <button key={d} className={`cal-cell ${mood} ${d === today ? 'today' : ''} ${d === day ? 'sel' : ''}`} aria-pressed={d === day} onClick={() => setDay(d)}>
                        <span className="cal-top"><span className="cal-num">{Number(d.slice(8))}</span>{evs.length > 0 && <span className="cal-dots" aria-hidden>{evs.slice(0, 3).map((e, k) => <i key={k} style={{ background: TONE[e.tone] }} />)}</span>}</span>
                        {past && out > 0 && <span className="cal-amt">−{short(out)}</span>}
                        {evs.slice(0, 1).map((e, k) => <span key={k} className={`cal-ev ${e.status}`} style={{ borderLeftColor: TONE[e.tone] }}><span className="cal-ev-t">{e.title}</span>{e.amount ? <span className="cal-ev-a">{short(e.amount)}</span> : null}</span>)}
                        {evs.length > 1 && <span className="cal-more">+{evs.length - 1} more</span>}
                        {evs.length === 0 && (suggestedByDay.get(d) ?? []).slice(0, 1).map((sg) => <span key={sg.key} className="cal-ev suggested"><span className="cal-ev-t">{sg.name}?</span></span>)}
                        <span className="sr-only">, {formatDateCR(d)}{past ? `, spent ${formatMoney(out, 'CRC')}` : ''}{evs.length ? `, ${evs.length} scheduled` : ''}</span>
                      </button>
                    );
                  }),
                  <div key={`w${wi}`} className="cal-week" aria-label={`Week ${wi + 1}: spent ${formatMoney(wOut, 'CRC')}`}>
                    {days.some((d) => d <= today) ? <><b className="money">{wOut ? `−${short(wOut)}` : priv('₡0')}</b><small>{wN} logged</small></> : <small>—</small>}
                  </div>,
                ];
              })}
            </div>
          </section>

          <div className="cal-side">
            <section className="home-card cal-sum" aria-label="The month at a glance">
              <h2 className="kpi-label">{MN[m - 1]} · at a glance</h2>
              <table className="cal-sum-table"><tbody>
                <tr><td>Scheduled in</td><td className="num muted">{count(['income'])}</td><td className="num money" style={{ color: 'var(--income)' }}>{formatMoney(monthIn, 'CRC')}</td></tr>
                <tr><td>Bills & debts</td><td className="num muted">{count(['expense', 'debt', 'card'])}</td><td className="num money" style={{ color: 'var(--expense)' }}>{formatMoney(monthOut, 'CRC')}</td></tr>
                <tr><td>Savings</td><td className="num muted">{count(['savings'])}</td><td className="num money" style={{ color: 'var(--savings)' }}>{formatMoney(monthSave, 'CRC')}</td></tr>
                {isThisMonth && <tr><td>Still to pay</td><td /><td className="num money">{formatMoney(leftToPay, 'CRC')}</td></tr>}
              </tbody></table>
              <p className="small faint" style={{ margin: 0 }}>Recurring items, cuotas and card due dates. What you logged is in the squares.</p>
            </section>
            <div className="cal-tiles">
              <div className="home-card cal-tile"><span className="kpi-label">Spent so far</span><b className="money">{formatMoney(spentSoFar, 'CRC')}</b><small>{pastDays.length} day{pastDays.length === 1 ? '' : 's'}</small></div>
              <div className="home-card cal-tile"><span className="kpi-label">Daily average</span><b className="money">{formatMoney(Math.round(avg), 'CRC')}</b><small>per day so far</small></div>
              <div className="home-card cal-tile"><span className="kpi-label">No-spend days</span><b style={{ color: 'var(--income)' }}>{noSpend} / {pastDays.length}</b><small>nothing went out</small></div>
              <div className="home-card cal-tile"><span className="kpi-label">Biggest day</span><b className="money" style={{ color: 'var(--expense)' }}>{biggest[0] ? formatMoney(biggest[0].v, 'CRC') : '—'}</b><small>{biggest[0] ? formatDateCR(biggest[0].d) : 'nothing yet'}</small></div>
              <div className="home-card cal-tile"><span className="kpi-label">Still to pay</span><b className="money">{isThisMonth ? formatMoney(leftToPay, 'CRC') : '—'}</b><small>{isThisMonth ? 'this month' : 'only this month'}</small></div>
              <div className="home-card cal-tile"><span className="kpi-label">Next bill</span><b className="money">{nextBill?.amount !== undefined ? formatMoney(nextBill.amount, 'CRC') : '—'}</b><small>{nextBill ? `${nextBill.title} · ${formatDateCR(nextBill.date).slice(0, 5)}` : 'nothing in 60 days'}</small></div>
            </div>
          </div>
        </div>

        <section className="home-card cal-around" aria-label="The picked day and your bills">
          <div className="cal-card-head">
            <h2 className="cal-title">{day ? formatDateCR(day) : 'Pick a day'}, and your bills</h2>
            <p className="small muted">The day you picked, what comes next, what waits for your OK, and every recurring item.</p>
          </div>
          <div className="cal-five">
            <div className="cal-sub">
              <div className="cal-sub-h"><b>Picked day</b><span className="small muted">{day ? formatDateCR(day).slice(0, 5) : ''}</span></div>
              {dayEvents.length === 0 && !dayTx.length && !daySuggested.length && <p className="muted small">Nothing on this day.</p>}
              {dayEvents.length > 0 && <EventList events={dayEvents} onEdit={editRule} />}
              {daySuggested.map((sg) => <SuggestionRow key={sg.key} s={sg} />)}
              {dayTx.length > 0 && (
                <ul className="cal-logged">
                  {dayTx.slice(0, 8).map((t) => (
                    <li key={t.id}><span>{t.description || ('categoryId' in t && t.categoryId ? l.category.get(t.categoryId)?.name : '') || t.kind}</span>{'amount' in t && <span className="money small">{formatMoney(t.amount, 'CRC')}</span>}</li>
                  ))}
                  {dayTx.length > 8 && <li className="small muted">+{dayTx.length - 8} more in <Link to="/transactions">Transactions</Link></li>}
                </ul>
              )}
            </div>
            <div className="cal-sub">
              <div className="cal-sub-h"><b>Coming next</b><span className="small muted">{next60.length} in 60 days</span></div>
              {next60.length ? <EventList events={next60.slice(0, 8)} showDate onEdit={editRule} /> : <p className="muted small">Nothing scheduled.</p>}
              <div className="small muted">In <b className="money" style={{ color: 'var(--income)' }}>{formatMoney(inflow, 'CRC')}</b> · Out <b className="money" style={{ color: 'var(--expense)' }}>{formatMoney(outflow, 'CRC')}</b></div>
            </div>
            <div className={`cal-sub ${pending.length ? 'attn' : ''}`}>
              <div className="cal-sub-h"><b>To confirm</b><span className="small muted">{pending.length}</span></div>
              {pending.length === 0 ? <p className="muted small">Nothing waiting. Reminders land here on their day.</p>
                : <><p className="small muted" style={{ margin: 0 }}>Check the real amount, then confirm or skip.</p>{pending.map((p) => <PendingRow key={`${p.rule.id}${p.date}`} p={p} />)}</>}
            </div>
            <div className="cal-sub">
              <div className="cal-sub-h"><b>Recurring</b><span className="small muted">{l.recurring.length}</span></div>
              {l.recurring.length === 0 ? <p className="muted small">None yet. Take one from Suggested.</p> : (
                <ul className="cal-rec">
                  {l.recurring.map((r) => {
                    const nx = occurrences(r.schedule, r.startDate, addDays(today, 1), addDays(today, 400))[0];
                    return (
                      <li key={r.id} style={{ opacity: r.active ? 1 : 0.55 }}>
                        <span className="cal-rec-top"><b>{r.name}</b><span className="money small">{formatMoney(templateAmount(r), 'CRC')}</span></span>
                        <span className="small muted">{describeSchedule(r.schedule)}{r.active && nx && (!r.endDate || nx <= r.endDate) ? ` · next ${formatDateCR(nx).slice(0, 5)}` : ''}{r.endDate ? ` · until ${formatDateCR(r.endDate)}` : ''}</span>
                        <span className="cal-rec-acts">{!r.active ? <Pill>paused</Pill> : r.informational ? <Pill>auto · info</Pill> : r.mode === 'auto_post' ? <Pill tone="income">auto</Pill> : <Pill tone="debt">reminds me</Pill>}
                          <button className="btn btn-sm btn-ghost" onClick={() => void saveRecurring({ ...r, active: !r.active })}>{r.active ? 'Pause' : 'Resume'}</button>
                          <GlassBtn className="btn btn-sm" onClick={() => setEdit(r)}>Edit</GlassBtn></span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <div className="cal-sub">
              <div className="cal-sub-h"><b>Suggested</b><span className="small muted">{suggestions.length}</span></div>
              <p className="small faint" style={{ margin: 0 }}>Spotted in your history. Each starts tomorrow, so your past isn't duplicated.</p>
              {suggestions.length === 0 ? <p className="small muted">Nothing new spotted.</p> : suggestions.map((sg) => <SuggestionRow key={sg.key} s={sg} />)}
            </div>
          </div>
        </section>

        <div className="cal-four">
          <section className="home-card cal-stat" aria-label="By weekday">
            <h2 className="kpi-label">{MN[m - 1]} by weekday</h2>
            {byDow.map((x, i) => <div key={i} className="cal-bar-row"><span>{DOW[i]}</span><span className="cal-bar"><i style={{ width: `${(x.v / dowMax) * 100}%` }} /></span><b className="money">{short(x.v)}</b><small>{x.n}</small></div>)}
          </section>
          <section className="home-card cal-stat" aria-label="By category">
            <h2 className="kpi-label">By category</h2>
            {cats.length === 0 ? <p className="small muted">No spending logged yet.</p> : cats.map((c) => <div key={c.name} className="cal-bar-row"><span title={c.name}>{c.name}</span><span className="cal-bar"><i style={{ width: `${(c.v / catMax) * 100}%` }} /></span><b className="money">{short(c.v)}</b></div>)}
          </section>
          <section className="home-card cal-stat" aria-label="Biggest days">
            <h2 className="kpi-label">Biggest days</h2>
            {biggest.length === 0 ? <p className="small muted">Nothing spent yet.</p> : biggest.slice(0, 5).map((x) => <button key={x.d} className="cal-big-row" onClick={() => setDay(x.d)}><span>{formatDateCR(x.d)}</span><b className="money" style={{ color: 'var(--expense)' }}>{formatMoney(x.v, 'CRC')}</b></button>)}
          </section>
          <section className="home-card cal-stat" aria-label="How the days ran">
            <h2 className="kpi-label">How the days ran</h2>
            <div className="cal-runs">
              <div><small>Now</small><b style={{ color: 'var(--income)' }}>{streakNow}</b><small>no-spend day{streakNow === 1 ? '' : 's'} in a row</small></div>
              <div><small>Per day</small><b>{short(Math.round(avg))}</b><small>on average</small></div>
              <div><small>Longest no-spend</small><b style={{ color: 'var(--income)' }}>{longest}</b><small>days</small></div>
              <div><small>Heavy days</small><b style={{ color: 'var(--expense)' }}>{overAvg}</b><small>over 2× the average</small></div>
            </div>
          </section>
        </div>

        <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit === 'new' ? 'New recurring item' : 'Edit recurring item'}>
          {edit && <RecurringForm rule={edit === 'new' ? undefined : edit} onDone={() => setEdit(null)} />}
        </Sheet>
      </div>
    );
  }

  return (
    <div className="fit">
      <PageHeader title={cal ? 'Calendar' : 'Bills & recurring'} sub={cal ? 'Each day: what you spent and what is due. Pick a day; your recurring bills are on the right.' : 'Everything that comes back: pay, bills, savings, cuotas and card due dates.'}>
        <GlassBtn className="btn btn-primary" onClick={() => setEdit('new')}>+ Recurring</GlassBtn>
      </PageHeader>

      {pending.length > 0 && (
        <Glass strong pad={12} style={{ display: 'grid', gap: 6, flex: 'none', maxHeight: '26vh', overflow: 'auto', borderColor: 'var(--debt)' }} role="region" aria-label="Waiting for confirmation">
          <h2 className="card-h">To confirm ({pending.length})</h2>
          <p className="small muted" style={{ margin: 0 }}>Reminders don't post by themselves. Check the real amount, then confirm or skip.</p>
          {pending.map((p) => <PendingRow key={`${p.rule.id}${p.date}`} p={p} />)}
        </Glass>
      )}

      <div className={`bills-grid fill ${cal ? '' : 'bills-only'}`}>
        {cal && <Glass strong pad={14} className="bills-cal">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <GlassBtn className="btn btn-sm" aria-label="Previous month" onClick={() => shift(-1)}>‹</GlassBtn>
            <h2 className="card-h">{MN[m - 1]} {y}</h2>
            <GlassBtn className="btn btn-sm" aria-label="Next month" onClick={() => shift(1)}>›</GlassBtn>
          </div>
          <div className="cal-summary small">
            <span>Scheduled in <b className="money" style={{ color: 'var(--income)' }}>{formatMoney(monthIn, 'CRC')}</b></span>
            <span>Bills & debts <b className="money" style={{ color: 'var(--expense)' }}>{formatMoney(monthOut, 'CRC')}</b></span>
            <span>Savings <b className="money" style={{ color: 'var(--savings)' }}>{formatMoney(monthSave, 'CRC')}</b></span>
            {ym === today.slice(0, 7) && <span>Still to pay <b className="money">{formatMoney(leftToPay, 'CRC')}</b></span>}
          </div>
          <div className="cal" role="group" aria-label={`Calendar ${MN[m - 1]} ${y}`}>
            {DOW.map((d) => <div key={d} className="cal-dow" aria-hidden="true">{d}</div>)}
            {cells.map((d, i) => {
              if (!d) return <div key={`x${i}`} className="cal-cell empty" />;
              const evs = byDay.get(d) ?? [];
              return (
                <button key={d} className={`cal-cell ${d === today ? 'today' : ''} ${d === day ? 'sel' : ''}`} onClick={() => { setDay(d); setTab('day'); }} >
                  <span className="cal-top"><span className="cal-num">{Number(d.slice(8))}</span>
                    {d <= today && spentByDay.get(d)?.out ? <span className="cal-spent" title="Spent that day">−{short(spentByDay.get(d)!.out)}</span> : null}</span>
                  {evs.slice(0, 3).map((e, k) => (
                    <span key={k} className={`cal-ev ${e.status}`} style={{ borderLeftColor: TONE[e.tone] }}>
                      <span className="cal-ev-t">{e.title}</span>{e.amount ? <span className="cal-ev-a">{short(e.amount)}</span> : null}
                    </span>
                  ))}
                  {evs.length > 3 && <span className="cal-more">+{evs.length - 3} more</span>}
                  {evs.length < 3 && (suggestedByDay.get(d) ?? []).slice(0, 3 - evs.length).map((sg) => (
                    <span key={sg.key} className="cal-ev suggested"><span className="cal-ev-t">{sg.name}?</span></span>
                  ))}
                  <span className="sr-only">, {formatDateCR(d)}{evs.length ? '' : ', nothing scheduled'}</span>
                </button>
              );
            })}
          </div>
          <div className="small muted" style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            {(['income', 'expense', 'savings', 'debt', 'card', 'info'] as const).map((t) => <span key={t}><i style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 4, background: TONE[t], marginRight: 4 }} />{{ income: 'Income', expense: 'Bills', savings: 'Savings', debt: 'Debt', card: 'Card / Tasa Cero', info: 'Payroll (info)' }[t]}</span>)}
            {suggestions.length > 0 && <span><i className="cal-legend-suggested" aria-hidden />Spotted in your history, not added yet</span>}
          </div>
        </Glass>}

        <Glass strong pad={14} className="bills-side">
          {cal ? <Segmented label="Show" value={tab} onChange={setTab} options={[{ value: 'day', label: day ? formatDateCR(day).slice(0, 5) : 'Day' }, { value: 'rec', label: `Bills · ${l.recurring.length}` }, { value: 'sug', label: `Suggested · ${suggestions.length}` }]} />
            : <Segmented label="Show" value={tab} onChange={setTab} options={[{ value: 'next', label: `Next 60 days · ${next60.length}` }, { value: 'rec', label: `Recurring · ${l.recurring.length}` }, { value: 'sug', label: `Suggested · ${suggestions.length}` }]} />}
          <div className="scroll-box fill" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {tab === 'day' && (<>
          <h2 className="card-h">{day ? formatDateCR(day) : 'Pick a day'}</h2>
          {dayEvents.length === 0 && !dayTx.length && !daySuggested.length ? <p className="muted small" style={{ margin: 0 }}>Nothing on this day.</p> : dayEvents.length > 0 && <EventList events={dayEvents} onEdit={(id) => setEdit(l.recurring.find((r) => r.id === id) ?? null)} />}
          {daySuggested.length > 0 && (<>
            <div className="small muted" style={{ marginTop: 4 }}>Looks like it happens on this day (not added yet)</div>
            {daySuggested.map((sg) => <SuggestionRow key={sg.key} s={sg} />)}
          </>)}
          {dayTx.length > 0 && (<>
            <div className="small muted" style={{ marginTop: 4 }}>Logged that day</div>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
              {dayTx.slice(0, 12).map((t) => (
                <li key={t.id} style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
                  <i aria-hidden style={{ width: 8, height: 8, borderRadius: 4, flex: 'none', alignSelf: 'center', background: t.kind === 'income' ? TONE.income : t.kind === 'savings' ? TONE.savings : t.kind === 'debt_payment' ? TONE.debt : t.kind === 'expense' ? TONE.expense : TONE.info }} />
                  <span style={{ flex: 1 }}>{t.description || ('categoryId' in t && t.categoryId ? l.category.get(t.categoryId)?.name : '') || t.kind}</span>
                  {'amount' in t && <span className="money small">{formatMoney(t.amount, 'CRC')}</span>}
                </li>
              ))}
              {dayTx.length > 12 && <li className="small muted">+{dayTx.length - 12} more in <Link to="/transactions">Transactions</Link></li>}
            </ul>
          </>)}
            {dayEvents.length === 0 && !dayTx.length && (<>
              <div className="label" style={{ marginTop: 6 }}>Coming next <span className="n">n {next60.length}</span></div>
              {next60.length ? <EventList events={next60.slice(0, 12)} showDate onEdit={(id) => setEdit(l.recurring.find((r) => r.id === id) ?? null)} />
                : <><p className="small faint" style={{ margin: 0 }}>Nothing scheduled in the next 60 days.</p>{suggestions.slice(0, 6).map((sg) => <SuggestionRow key={sg.key} s={sg} />)}</>}
            </>)}
          </>)}
          {tab === 'next' && (<>
            <div className="small" style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}><span>In <b className="money" style={{ color: 'var(--income)' }}>{formatMoney(inflow, 'CRC')}</b></span><span>Out <b className="money" style={{ color: 'var(--expense)' }}>{formatMoney(outflow, 'CRC')}</b></span><span className="n">n {next60.length}</span></div>
            {next60.length === 0 ? <p className="muted small" style={{ margin: 0 }}>Nothing scheduled yet. Add recurring items or take the suggestions.</p> : <EventList events={next60} showDate onEdit={(id) => setEdit(l.recurring.find((r) => r.id === id) ?? null)} />}
          </>)}
          {tab === 'rec' && (<>
        {l.recurring.length === 0 ? <p className="muted small" style={{ margin: 0 }}>None yet. Start from the Suggested tab, which come from your history and payroll settings.</p> : (
          <div style={{ overflowX: 'auto' }}><table className="table">
            <thead><tr><th>Item</th><th>When</th><th className="num">Amount</th><th>How</th><th>Next</th><th /></tr></thead>
            <tbody>{l.recurring.map((r) => {
              const next = occurrences(r.schedule, r.startDate, addDays(today, 1), addDays(today, 400))[0];
              return (
                <tr key={r.id} style={{ opacity: r.active ? 1 : 0.5 }}>
                  <td>{r.name}{r.endDate && <div className="small muted">until {formatDateCR(r.endDate)}</div>}</td>
                  <td className="small">{describeSchedule(r.schedule)}</td>
                  <td className="num">{formatMoney(templateAmount(r), 'CRC')}</td>
                  <td>{!r.active ? <Pill>paused</Pill> : r.informational ? <Pill>auto · info</Pill> : r.mode === 'auto_post' ? <Pill tone="income">auto</Pill> : <Pill tone="debt">reminds me</Pill>}</td>
                  <td className="small">{r.active && next && (!r.endDate || next <= r.endDate) ? formatDateCR(next) : '—'}</td>
                  <td style={{ whiteSpace: 'nowrap' }}><button className="btn btn-sm btn-ghost" onClick={() => void saveRecurring({ ...r, active: !r.active })}>{r.active ? 'Pause' : 'Resume'}</button><GlassBtn className="btn btn-sm" onClick={() => setEdit(r)}>Edit</GlassBtn></td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
          </>)}
          {tab === 'sug' && (<>
            <p className="small faint" style={{ margin: 0 }}>Spotted in your history. Each starts tomorrow, so your past isn't duplicated. "Auto" posts on the day; "reminds me" waits for the real amount.</p>
            {suggestions.length === 0 ? <p className="small muted" style={{ margin: 0 }}>Nothing new spotted.</p> : suggestions.map((sg) => <SuggestionRow key={sg.key} s={sg} />)}
          </>)}
          </div>
        </Glass>
      </div>

      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit === 'new' ? 'New recurring item' : 'Edit recurring item'}>
        {edit && <RecurringForm rule={edit === 'new' ? undefined : edit} onDone={() => setEdit(null)} />}
      </Sheet>
    </div>
  );
}

function EventList({ events, showDate, onEdit }: { events: CalendarEvent[]; showDate?: boolean; onEdit?: (ruleId: string) => void }) {
  return (
    <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
      {events.map((e, k) => (
        <li key={k}><Link to={e.to} onClick={(ev) => { if (e.ruleId && onEdit) { ev.preventDefault(); onEdit(e.ruleId); } }} title={e.ruleId && onEdit ? 'Edit this recurring item' : undefined} style={{ display: 'flex', gap: 8, alignItems: 'baseline', color: 'inherit', textDecoration: e.status === 'skipped' ? 'line-through' : 'none' }}>
          <i aria-hidden style={{ width: 8, height: 8, borderRadius: 4, background: TONE[e.tone], flex: 'none', alignSelf: 'center' }} />
          {showDate && <span className="small muted" style={{ width: 40, flex: 'none' }}>{formatDateCR(e.date).slice(0, 5)}</span>}
          <span style={{ flex: 1 }}>{e.title}{e.status === 'pending' && <> <Pill tone="debt">confirm</Pill></>}{e.status === 'posted' && <span className="small muted"> ✓</span>}</span>
          {e.amount !== undefined && <span className="money small">{formatMoney(e.amount, 'CRC')}</span>}
        </Link></li>
      ))}
    </ul>
  );
}

export function PendingRow({ p }: { p: { rule: RecurringRule; date: string } }) {
  const [raw, setRaw] = useState(String(templateAmount(p.rule) / 100));
  const amount = parseAmountInput(raw, 'CRC');
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
      <span style={{ minWidth: 200, flex: 1 }}><b>{p.rule.name}</b> <span className="muted small">· {formatDateCR(p.date)}</span></span>
      <input className="input" style={{ width: 150, height: 36 }} inputMode="decimal" aria-label={`Amount for ${p.rule.name} on ${p.date}`} value={raw} onChange={(e) => setRaw(e.target.value)} />
      <GlassBtn className="btn btn-sm btn-primary" disabled={!amount} onClick={() => amount && void confirmOccurrence(p.rule, p.date, amount)}>Confirm</GlassBtn>
      <button className="btn btn-sm btn-ghost" onClick={() => void skipOccurrence(p.rule, p.date)}>Skip</button>
    </div>
  );
}

function SuggestionRow({ s }: { s: ReturnType<typeof suggestRecurring>[number] }) {
  const [raw, setRaw] = useState(s.needsAmount ? '' : String(templateAmount({ ...s.rule, id: '', createdAt: 0, updatedAt: 0 }) / 100));
  const amount = parseAmountInput(raw, 'CRC');
  async function add() {
    if (!amount) return;
    const t = { ...(s.rule.template as Record<string, unknown>) };
    if (t.kind === 'adjustment') t.signedAmount = amount; else t.amount = amount;
    const now = Date.now();
    await saveRecurring({ ...s.rule, template: t, id: newId(), createdAt: now, updatedAt: now } as RecurringRule);
  }
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', paddingTop: 6, borderTop: '1px solid var(--glass-hairline)' }}>
      <span style={{ flex: 1, minWidth: 240 }}><b>{s.name}</b> <span className="small muted">· {describeSchedule(s.rule.schedule)} · {s.rule.mode === 'auto_post' ? 'auto' : 'reminds me'}</span><div className="small muted">{s.reason}</div></span>
      <input className="input" style={{ width: 140, height: 36 }} inputMode="decimal" placeholder="Amount" aria-label={`Amount for ${s.name}`} value={raw} onChange={(e) => setRaw(e.target.value)} />
      <GlassBtn className="btn btn-sm" disabled={!amount} onClick={() => void add()}>Add</GlassBtn>
    </div>
  );
}

type FormKind = 'expense' | 'income' | 'savings' | 'transfer' | 'debt_payment' | 'adjustment';

/** What a new bill starts with when the Coach (or another page) already knows it. Places are account ids, or `account|pot`. */
export interface RecurringDraft { name?: string; kind?: FormKind; amount?: number; categoryId?: string; from?: string; to?: string; debtId?: string; day?: number; mode?: RecurringRule['mode'] }

export function RecurringForm({ rule, draft, onDone }: { rule?: RecurringRule; draft?: RecurringDraft; onDone: () => void }) {
  const l = useLedger();
  const plc = places(l);
  const t = (rule?.template ?? {}) as Record<string, unknown> & { from?: { accountId: string; potId?: string }; to?: { accountId: string; potId?: string }; side?: { accountId: string } };
  const key = (s?: { accountId: string; potId?: string }) => (s ? `${s.accountId}|${s.potId ?? ''}` : '');
  const side = (k: string) => { const [accountId, potId] = k.split('|'); return potId ? { accountId: accountId!, potId } : { accountId: accountId! }; };
  const spending = plc.find((p) => !p.savings)?.key ?? '';
  const known = (k?: string) => (k && plc.some((p) => p.key === k) ? k : k && plc.some((p) => p.key === `${k}|`) ? `${k}|` : '');
  const [name, setName] = useState(rule?.name ?? draft?.name ?? '');
  const [kind, setKind] = useState<FormKind>((t.kind as FormKind) ?? draft?.kind ?? 'expense');
  const [raw, setRaw] = useState(rule ? String(templateAmount(rule) / 100) : draft?.amount ? String(draft.amount / 100) : '');
  const [categoryId, setCategoryId] = useState((t.categoryId as string) ?? draft?.categoryId ?? '');
  const [from, setFrom] = useState(key(t.from) || (kind === 'adjustment' ? key(t.side) : '') || known(draft?.from) || spending);
  const [to, setTo] = useState(key(t.to) || known(draft?.to) || plc.find((p) => p.savings)?.key || '');
  const [debtId, setDebtId] = useState((t.debtId as string) ?? draft?.debtId ?? '');
  const [sched, setSched] = useState<Schedule>(rule?.schedule ?? { type: 'monthly', day: draft?.day ?? 1 });
  const [mode, setMode] = useState<RecurringRule['mode']>(rule?.mode ?? draft?.mode ?? 'remind');
  const [startDate, setStart] = useState(rule?.startDate ?? addDays(todayISO(), 1));
  const [endDate, setEnd] = useState(rule?.endDate ?? '');
  const [err, setErr] = useState('');
  const groups: Record<FormKind, string[]> = { expense: ['Fixed', 'Living', 'Discretionary', 'Debt Service'], income: ['Income'], savings: ['Savings'], transfer: [], debt_payment: ['Debt Service'], adjustment: [] };
  const cats = l.categories.filter((c) => groups[kind].includes(c.group));

  async function save() {
    const amount = parseAmountInput(raw, 'CRC');
    if (!name.trim()) return setErr('Give it a name');
    if (!amount) return setErr('Enter the amount');
    const base = { description: name.trim() };
    const template: Record<string, unknown> =
      kind === 'expense' ? { ...base, kind, from: side(from), amount, categoryId } :
      kind === 'income' ? { ...base, kind, to: side(from), amount, categoryId } :
      kind === 'savings' ? { ...base, kind, direction: 'deposit', from: side(from), to: side(to), amount, categoryId } :
      kind === 'transfer' ? { ...base, kind, from: side(from), to: side(to), amount } :
      kind === 'debt_payment' ? { ...base, kind, from: side(from), amount, debtId, categoryId, interestPortion: 0 } :
      { ...base, kind, side: side(from), signedAmount: amount, reason: 'Payroll contribution' };
    const now = Date.now();
    try {
      await saveRecurring({ id: rule?.id ?? newId(), name: name.trim(), template, schedule: sched, mode, startDate, endDate: endDate || undefined, lastHandledDate: rule?.lastHandledDate, skipped: rule?.skipped ?? [], informational: kind === 'adjustment', active: rule?.active ?? true, createdAt: rule?.createdAt ?? now, updatedAt: now });
      onDone();
    } catch (e) { setErr(/categoryId/.test(String(e)) ? 'Pick a category' : /debtId/.test(String(e)) ? 'Pick a debt' : e instanceof Error ? e.message.slice(0, 200) : String(e)); }
  }
  const sel = (id: string, label: string, v: string, set: (v: string) => void) => (
    <div className="field"><label htmlFor={id}>{label}</label><select id={id} className="input" value={v} onChange={(e) => set(e.target.value)}>{plc.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</select></div>
  );
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }} style={{ display: 'grid', gap: 12 }}>
      <div className="field"><label htmlFor="rf-n">Name</label><input id="rf-n" data-autofocus className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Rent, Netflix, Salary…" /></div>
      <div className="field"><label htmlFor="rf-k">What is it?</label>
        <select id="rf-k" className="input" value={kind} onChange={(e) => { setKind(e.target.value as FormKind); setCategoryId(''); }}>
          <option value="expense">A bill or expense</option><option value="income">Income</option><option value="savings">Money into savings</option>
          <option value="transfer">Transfer between my accounts</option><option value="debt_payment">A debt payment</option><option value="adjustment">Payroll contribution (adds to an account, e.g. association)</option>
        </select></div>
      <div className="grid2">
        <div className="field"><label htmlFor="rf-a">Amount</label><input id="rf-a" className="input" inputMode="decimal" value={raw} onChange={(e) => setRaw(e.target.value)} /></div>
        {cats.length > 0 && <div className="field"><label htmlFor="rf-c">Category</label><select id="rf-c" className="input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}><option value="">Choose…</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>}
      </div>
      <div className="grid2">
        {sel('rf-f', kind === 'income' ? 'Into' : kind === 'adjustment' ? 'Account' : 'From', from, setFrom)}
        {(kind === 'savings' || kind === 'transfer') && sel('rf-t', 'To', to, setTo)}
        {kind === 'debt_payment' && <div className="field"><label htmlFor="rf-d">Debt</label><select id="rf-d" className="input" value={debtId} onChange={(e) => setDebtId(e.target.value)}><option value="">Choose…</option>{l.debts.map((d) => <option key={d.id} value={d.id}>{d.creditor}</option>)}</select></div>}
      </div>
      <div className="field"><span className="small" style={{ fontWeight: 600, color: 'var(--text-2)' }}>How often</span>
        <Segmented<Schedule['type']> label="Frequency" value={sched.type} onChange={(v) => setSched(v === 'quincena' ? { type: v } : v === 'monthly' ? { type: v, day: 1 } : v === 'days' ? { type: v, days: [1, 16] } : v === 'weekly' ? { type: v, weekday: 1 } : { type: v, month: 12, day: 15 })}
          options={[{ value: 'quincena', label: 'Quincena' }, { value: 'monthly', label: 'Monthly' }, { value: 'days', label: 'Specific days' }, { value: 'weekly', label: 'Weekly' }, { value: 'yearly', label: 'Yearly' }]} />
        {sched.type === 'days' && <DaysPicker value={sched.days} onChange={(days) => setSched({ type: 'days', days })} />}
        {sched.type === 'monthly' && <label className="small">Day of month <input className="input" style={{ width: 80, height: 34 }} type="number" min={1} max={31} value={sched.day} onChange={(e) => setSched({ type: 'monthly', day: Math.min(31, Math.max(1, Number(e.target.value) || 1)) })} /> <span className="muted">(31 = last day)</span></label>}
        {sched.type === 'weekly' && <select className="input" style={{ maxWidth: 200 }} aria-label="Weekday" value={sched.weekday} onChange={(e) => setSched({ type: 'weekly', weekday: Number(e.target.value) })}>{['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, i) => <option key={d} value={i}>{d}</option>)}</select>}
        {sched.type === 'yearly' && <div style={{ display: 'flex', gap: 8 }}><select className="input" aria-label="Month" value={sched.month} onChange={(e) => setSched({ ...sched, month: Number(e.target.value) })}>{MN.map((mm, i) => <option key={mm} value={i + 1}>{mm}</option>)}</select><input className="input" style={{ width: 80 }} aria-label="Day" type="number" min={1} max={31} value={sched.day} onChange={(e) => setSched({ ...sched, day: Math.min(31, Math.max(1, Number(e.target.value) || 1)) })} /></div>}
      </div>
      <Segmented<RecurringRule['mode']> label="Mode" value={mode} onChange={setMode} options={[{ value: 'auto_post', label: 'Post automatically' }, { value: 'remind', label: 'Remind me to confirm' }]} />
      <div className="grid2">
        <div className="field"><label htmlFor="rf-s">Starts</label><input id="rf-s" className="input" type="date" value={startDate} onChange={(e) => setStart(e.target.value)} /></div>
        <div className="field"><label htmlFor="rf-e">Ends (optional)</label><input id="rf-e" className="input" type="date" value={endDate} onChange={(e) => setEnd(e.target.value)} /></div>
      </div>
      {err && <p role="alert" style={{ color: 'var(--expense)', margin: 0 }}>{err}</p>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
        {rule && <button type="button" className="btn btn-ghost" onClick={() => void saveRecurring({ ...rule, active: false, endDate: todayISO() }).then(onDone)}>End it today</button>}
        <GlassBtn className="btn btn-primary" type="submit">Save</GlassBtn>
      </div>
    </form>
  );
}

/** Days of the month as a chip menu (31 = last day). */
export function DaysPicker({ value, onChange, label = 'Days of the month' }: { value: number[]; onChange: (d: number[]) => void; label?: string }) {
  return <ChipGroup<number> multi label={label} required max={8} size="sm" spread={false} value={value} onChange={(d) => onChange([...d].sort((a, b) => a - b))}
    options={Array.from({ length: 31 }, (_, i) => ({ value: i + 1, label: i === 30 ? 'Last' : String(i + 1) }))} />;
}
