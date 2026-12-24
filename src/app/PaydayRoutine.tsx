/**
 * The payday routine (domain/payday.ts): a five-step checklist on the 15th and the last day of the month,
 * for a few days. It shows in the bell (one note), the Today drawer and at the top of Balance check-in;
 * each step links to where it's done and can be ticked. Ticks are synced, per payday.
 * Turn it off in Settings → Notifications.
 */
import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check } from 'lucide-react';
import { useLedger } from './data';
import { usePref } from './prefs';
import { useQuickAdd } from './QuickAdd';
import { useCalendar } from './useRecurring';
import { checkInStatus } from '../domain/checkin';
import { buildRoutine, nextPayday, routineDone, routinePayday, salaryLogged, toggleTick, type DueItem, type RoutineStep } from '../domain/payday';
import { addDays, formatDateCR, todayISO } from '../lib/dates';
import { formatMoney } from '../lib/money';

const crc = (n: number) => formatMoney(n, 'CRC', { decimals: 0 });

export interface PaydayRoutineApi { payday: string; steps: RoutineStep[]; done: number; toggle: (id: RoutineStep['id']) => void }

/** The routine showing today, or null (turned off, or not in the days after a payday). */
export function usePaydayRoutine(): PaydayRoutineApi | null {
  const l = useLedger();
  const [pref, setPref] = usePref('paydayRoutine');
  const today = todayISO();
  const payday = routinePayday(today) ?? today;
  const showing = pref.enabled && routinePayday(today) !== null && l.accounts.length > 0;
  const until = addDays(nextPayday(payday), -1);
  const events = useCalendar(payday, showing ? until : payday);
  return useMemo(() => {
    if (!showing) return null;
    const bills: DueItem[] = [], savings: DueItem[] = [];
    for (const e of events) {
      if (e.status === 'skipped' || e.tone === 'income' || e.tone === 'info') continue;
      (e.tone === 'savings' ? savings : bills).push({ date: e.date, title: e.title, amount: e.amount, paid: e.status === 'posted' });
    }
    const steps = buildRoutine({
      payday, bills, savings, fmt: crc, ticks: pref.ticks[payday] ?? [],
      salaryLogged: salaryLogged(l.transactions, l.categories, payday, today),
      checkInDue: checkInStatus(l.accounts, l.snapshots, today).filter((s) => s.due).length,
    });
    return { payday, steps, done: routineDone(steps), toggle: (id) => void setPref({ ...pref, ticks: toggleTick(pref.ticks, payday, id) }) };
  }, [showing, events, payday, pref, setPref, l.transactions, l.categories, l.accounts, l.snapshots, today]);
}

/** The checklist. `compact` (Today drawer): lists fewer bills. */
export function PaydayChecklist({ r, compact, onGo }: { r: PaydayRoutineApi; compact?: boolean; onGo?: () => void }) {
  const nav = useNavigate();
  const qa = useQuickAdd();
  const go = (to: string) => { onGo?.(); if (to === 'quickadd:income') qa.open(undefined, 'income'); else nav(to); };
  return (
    <ol className={`payday-steps ${compact ? 'compact' : ''}`}>
      {r.steps.map((s, k) => {
        const items = (s.items ?? []).filter((x) => !x.paid);
        return (
          <li key={s.id} className={s.done ? 'done' : ''}>
            <button type="button" className="payday-tick" role="checkbox" aria-checked={s.done} disabled={s.auto}
              aria-label={`${s.title}${s.auto ? ' (done: the app can see it)' : ''}`} title={s.auto ? 'Done: the app can see it' : s.done ? 'Untick' : 'Tick when done'}
              onClick={() => r.toggle(s.id)}>{s.done ? <Check size={14} strokeWidth={3} aria-hidden /> : <span aria-hidden>{k + 1}</span>}</button>
            <span className="payday-what">
              <button type="button" className="payday-link" onClick={() => go(s.to)}>{s.title}</button>
              <small>{s.detail}</small>
              {items.length > 0 && !s.done && (
                <span className="payday-items">
                  {items.slice(0, compact ? 3 : 6).map((x, j) => <span key={j}><span>{x.title} <small>{formatDateCR(x.date).slice(0, 5)}</small></span>{x.amount !== undefined && <b className="money">{crc(x.amount)}</b>}</span>)}
                  {items.length > (compact ? 3 : 6) && <small>and {items.length - (compact ? 3 : 6)} more</small>}
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** The routine as a section of the Today drawer. */
export function PaydaySection({ onClose }: { onClose: () => void }) {
  const r = usePaydayRoutine();
  if (!r) return null;
  return (
    <div className="today-sec">
      <div className="label">Payday routine · {r.done} of {r.steps.length}</div>
      <PaydayChecklist r={r} compact onGo={onClose} />
    </div>
  );
}
