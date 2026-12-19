/**
 * Since last time (v0.43): every recurring bill and income since you last looked, in one list —
 * what still waits for a yes, what was posted for you, what you skipped, and what's coming this week.
 * Post (with the real amount), move to another day, skip, or take back.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock, Check, SkipForward, Undo2 } from 'lucide-react';
import { useLedger } from '../../app/data';
import { usePref } from '../../app/prefs';
import { Glass, Pill } from '../../design/components';
import { PageHeader, Toast } from '../../ui/Sheet';
import { confirmOccurrence, postOccurrenceOn, skipOccurrence, unpostOccurrence } from '../../db/repo';
import { sinceLastRun, type RunItem, type RunStatus } from '../../domain/dataquality';
import { describeSchedule } from '../../domain/recurring';
import { formatMoney, parseAmountInput } from '../../lib/money';
import { todayISO } from '../../lib/dates';
import { Empty, Stat } from '../reports/kit';
import { dShort } from './kit';

const HEAD: Record<RunStatus, string> = { pending: 'Waiting for you', posted: 'Posted for you', skipped: 'Skipped', upcoming: 'Coming in the next 7 days' };
const TONE = { pending: 'expense', posted: 'income', skipped: 'neutral', upcoming: 'savings' } as const;

export default function SinceLastRun() {
  const l = useLedger();
  const today = todayISO();
  const [last, setLast] = usePref('sinceLastRun');
  const [toast, setToast] = useState('');
  const items = useMemo(() => sinceLastRun(l.recurring, l.transactions, last, today), [l.recurring, l.transactions, last, today]);
  const by = (s: RunStatus) => items.filter((i) => i.status === s);
  const pending = by('pending');
  const kindOf = (i: RunItem) => String((i.rule.template as { kind?: string }).kind ?? 'expense');

  async function postAll() {
    for (const i of pending) await confirmOccurrence(i.rule, i.date);
    setToast(`${pending.length} posted.`);
  }

  return (
    <div className="fit">
      <PageHeader title="Since last time" sub={last ? `Your recurring bills and income since ${dShort(last)}, and what's coming this week.` : 'Your recurring bills and income from the last month, and what’s coming this week.'}>
        <Link className="btn btn-sm" to="/review-queue">← To review</Link>
        <button className="btn btn-sm btn-primary" onClick={() => { void setLast(today); setToast('Marked as seen. Next time starts from today.'); }}><Check size={14} /> All seen</button>
      </PageHeader>
      <div className="scroll-box fill" tabIndex={0} aria-label="Since last time">
        <div className="rq-page dq-page">
          <Glass strong pad={16} className="rep-card">
            <div className="rq-stats">
              <Stat label="Waiting" value={pending.length} tone={pending.length ? 'rgb(var(--amber))' : 'rgb(var(--win))'} note={pending.length ? formatMoney(pending.reduce((s, i) => s + i.amount, 0), 'CRC', { decimals: 0 }) : 'Nothing to confirm'} />
              <Stat label="Posted for you" value={by('posted').length} />
              <Stat label="Skipped" value={by('skipped').length} />
              <Stat label="This week" value={by('upcoming').length} note={<Link to="/calendar">Calendar →</Link>} />
            </div>
          </Glass>
          {!items.length ? <Glass strong pad={16} className="rep-card"><Empty>No recurring items in this window. Add bills and income in the Calendar.</Empty></Glass> : (['pending', 'posted', 'skipped', 'upcoming'] as const).filter((s) => by(s).length).map((s) => (
            <Glass key={s} strong pad={16} className="rep-card">
              <div className="rep-head dq-head"><h2 className="card-h">{HEAD[s]} <span className="faint">{by(s).length}</span></h2>
                {s === 'pending' && pending.length > 1 && <button className="btn btn-sm" onClick={() => void postAll()}><Check size={14} /> Post all {pending.length} as planned</button>}
              </div>
              <div className="dq-list">{by(s).map((i) => <Row key={i.txId} i={i} kind={kindOf(i)} onDone={setToast} />)}</div>
            </Glass>
          ))}
        </div>
      </div>
      {toast && <Toast message={toast} onDone={() => setToast('')} />}
    </div>
  );
}

function Row({ i, kind, onDone }: { i: RunItem; kind: string; onDone: (m: string) => void }) {
  const [amt, setAmt] = useState(String(i.amount / 100));
  const [move, setMove] = useState(false);
  const [on, setOn] = useState(i.date);
  const amount = parseAmountInput(amt, 'CRC');
  const changed = amount !== null && amount !== i.amount;
  const sign = kind === 'income' ? '+' : kind === 'expense' || kind === 'debt_payment' ? '−' : '';
  return (
    <div className="dq-line dq-run">
      <span className="dq-date small faint">{dShort(i.date)}</span>
      <span className="dq-main"><b className="dq-desc">{i.rule.name}</b><span className="small faint dq-meta">{describeSchedule(i.rule.schedule)} · {i.rule.mode === 'auto_post' ? 'posts itself' : 'asks first'}{i.posted && i.posted.date !== i.date ? ` · posted on ${dShort(i.posted.date)}` : ''}</span></span>
      {i.status === 'pending' || i.status === 'upcoming'
        ? <input className="input dq-amt-in" aria-label={`Amount for ${i.rule.name}`} inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} />
        : <span className="money dq-amt">{sign}{formatMoney(i.amount, 'CRC', { decimals: 0 })}</span>}
      <span className="dq-ctl">
        {i.status === 'posted' && <><Pill tone={TONE[i.status]}>posted</Pill><button className="btn btn-ghost btn-sm" title="Delete it and skip this one" onClick={() => void unpostOccurrence(i.rule, i.date).then(() => onDone(`${i.rule.name} on ${dShort(i.date)} taken back.`))}><Undo2 size={14} /> Take back</button></>}
        {i.status === 'skipped' && <><Pill tone={TONE[i.status]}>skipped</Pill><button className="btn btn-ghost btn-sm" onClick={() => void confirmOccurrence({ ...i.rule, skipped: (i.rule.skipped ?? []).filter((d) => d !== i.date) }, i.date).then(() => onDone(`${i.rule.name} posted.`))}>Post it after all</button></>}
        {(i.status === 'pending' || i.status === 'upcoming') && !move && <>
          <button className="btn btn-sm" disabled={amount === null || amount <= 0} onClick={() => void confirmOccurrence(i.rule, i.date, changed ? amount! : undefined).then(() => onDone(`${i.rule.name} posted${changed ? ' with the real amount' : ''}.`))}><Check size={14} /> {i.status === 'upcoming' ? 'Post now' : 'Post'}</button>
          <button className="btn btn-ghost btn-sm" onClick={() => setMove(true)}><CalendarClock size={14} /> Another day</button>
          {i.status === 'pending' && <button className="btn btn-ghost btn-sm" onClick={() => void skipOccurrence(i.rule, i.date).then(() => onDone(`${i.rule.name} on ${dShort(i.date)} skipped.`))}><SkipForward size={14} /> Skip</button>}
        </>}
        {move && <>
          <input className="input" type="date" aria-label="Post on" value={on} onChange={(e) => setOn(e.target.value)} />
          <button className="btn btn-sm" disabled={!on || amount === null} onClick={() => void postOccurrenceOn(i.rule, i.date, on, changed ? amount! : undefined).then(() => onDone(`${i.rule.name} posted on ${dShort(on)}.`))}>Post on {dShort(on)}</button>
          <button className="btn btn-ghost btn-sm" onClick={() => setMove(false)}>Cancel</button>
        </>}
      </span>
    </div>
  );
}
