/**
 * Reconcile (v0.43): match an account to its bank statement, line by line. Tick what's on the statement;
 * when the cleared balance equals the statement's closing balance, finish — the ticked movements are
 * marked cleared and the account is confirmed up to that date (earlier lines stay locked in).
 */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Lock } from 'lucide-react';
import { useLedger } from '../../app/data';
import { Glass, Pill } from '../../design/components';
import { InfoTip } from '../../design/components/InfoTip';
import { PageHeader, Toast } from '../../ui/Sheet';
import { finishReconcile } from '../../db/repo';
import { clearedBalance, initialTicks, reconcileRows, reconSummary } from '../../domain/dataquality';
import { formatMoney, parseAmountInput } from '../../lib/money';
import { todayISO } from '../../lib/dates';
import { Empty, Stat } from '../reports/kit';
import { Amount, dShort, TxLine } from './kit';

const lastOfPrevMonth = (iso: string) => { const d = new Date(`${iso.slice(0, 7)}-01T00:00:00Z`); d.setUTCDate(0); return d.toISOString().slice(0, 10); };

export default function Reconcile() {
  const l = useLedger();
  const accounts = l.accounts.filter((a) => !a.archived && a.type !== 'receivable');
  const [accId, setAccId] = useState(() => accounts.find((a) => a.type === 'checking')?.id ?? accounts[0]?.id ?? '');
  const acc = l.account.get(accId);
  const [date, setDate] = useState(() => lastOfPrevMonth(todayISO()));
  const [raw, setRaw] = useState('');
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [showLocked, setShowLocked] = useState(false);
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);

  const rows = useMemo(() => (acc ? reconcileRows(acc, l.transactions, date) : []), [acc, l.transactions, date]);
  useEffect(() => { setTicked(initialTicks(rows)); }, [accId, date]); // eslint-disable-line react-hooks/exhaustive-deps
  const snap = useMemo(() => l.snapshots.find((s) => s.accountId === accId && s.date === date), [l.snapshots, accId, date]);
  useEffect(() => { setRaw(snap ? String(snap.balance / 100) : ''); }, [snap?.id, accId, date]); // eslint-disable-line react-hooks/exhaustive-deps

  const statement = acc ? parseAmountInput(raw, acc.currency) : null;
  const sum = acc && statement !== null ? reconSummary(acc, rows, ticked, statement) : null;
  const open = rows.filter((r) => !r.locked);
  const shown = showLocked ? rows : open;
  const money = (v: number) => formatMoney(v, acc?.currency ?? 'CRC', { decimals: 0 });
  const toggle = (id: string) => { const s = new Set(ticked); if (s.has(id)) s.delete(id); else s.add(id); setTicked(s); };
  const allOpen = open.every((r) => ticked.has(r.tx.id));
  // The movements left unticked: if their total equals the difference, they're probably the reason.
  const untickedSum = open.filter((r) => !ticked.has(r.tx.id)).reduce((s, r) => s + r.amount, 0);

  async function finish() {
    if (!acc || !sum?.canFinish) return;
    setBusy(true);
    try {
      await finishReconcile(acc, [...ticked].filter((id) => rows.some((r) => r.tx.id === id && !r.locked)), date, sum.statement, sum.cleared);
      setToast(`${acc.name} reconciled through ${dShort(date)}.`);
    } catch (e) { setToast(String(e instanceof Error ? e.message : e)); } finally { setBusy(false); }
  }

  return (
    <div className="fit">
      <PageHeader title="Reconcile" sub="Match an account to its bank statement, line by line. It can only finish when the numbers agree.">
        <Link className="btn btn-sm" to="/check-in">← Balance check-in</Link>
      </PageHeader>
      <div className="scroll-box fill" tabIndex={0} aria-label="Reconcile">
        <div className="rq-page dq-page">
          <Glass strong pad={16} className="rep-card">
            <div className="dq-recon-form">
              <div className="field"><label className="field-label" htmlFor="rc-acc">Account</label>
                <select id="rc-acc" className="input" value={accId} onChange={(e) => setAccId(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}{a.reconciledThrough ? ` · ✓ ${dShort(a.reconciledThrough)}` : ''}</option>)}</select></div>
              <div className="field"><label className="field-label" htmlFor="rc-date">Statement closing date</label>
                <input id="rc-date" className="input" type="date" value={date} max={todayISO()} onChange={(e) => e.target.value && setDate(e.target.value)} /></div>
              <div className="field"><label className="field-label" htmlFor="rc-bal">Closing balance on the statement</label>
                <input id="rc-bal" className="input" inputMode="decimal" placeholder={acc?.type === 'credit_card' ? 'Owed, as a negative: -150000' : '₡'} value={raw} onChange={(e) => setRaw(e.target.value)} /></div>
            </div>
            {acc?.reconciledThrough && <p className="small faint" style={{ margin: 0 }}><Lock size={12} /> Already reconciled through {dShort(acc.reconciledThrough)}. Those lines are locked in.</p>}
          </Glass>

          <Glass strong pad={16} className="rep-card">
            <div className="rq-stats">
              <Stat label="Cleared balance" value={acc ? money(clearedBalance(acc, rows, ticked)) : '—'} note="Opening + ticked lines" />
              <Stat label="Statement" value={statement === null ? '—' : money(statement)} />
              <Stat label="Difference" value={sum ? money(sum.diff) : '—'} tone={!sum ? undefined : sum.diff === 0 ? 'rgb(var(--win))' : 'rgb(var(--loss))'} note={sum && sum.diff !== 0 && untickedSum === sum.diff ? 'Equals the unticked lines' : sum?.diff === 0 ? 'They agree' : undefined} />
              <Stat label="Unticked" value={sum?.unticked ?? open.length} note="Not on this statement" />
            </div>
            <div className="dq-recon-act">
              {sum?.canFinish
                ? <button className="btn btn-primary" disabled={busy} onClick={() => void finish()}><CheckCircle2 size={15} /> Finish: reconciled through {dShort(date)}</button>
                : <span className="small faint">{statement === null ? 'Type the closing balance from your statement.' : 'Tick each line that appears on the statement. If something is missing, add it, then come back.'} {sum && sum.diff !== 0 && <InfoTip text="Usual reasons: a movement you haven't logged (add it), one logged twice (delete one), a wrong amount, or one dated after the statement closed." />}</span>}
              {sum && sum.diff !== 0 && <Link className="btn btn-ghost btn-sm" to="/check-in">Balance check-in</Link>}
            </div>
          </Glass>

          <Glass strong pad={16} className="rep-card">
            <div className="rep-head dq-head"><h2 className="card-h">Lines up to {dShort(date)}</h2>
              <span className="dq-head-btns">
                {rows.some((r) => r.locked) && <button className="btn btn-ghost btn-sm" onClick={() => setShowLocked(!showLocked)}>{showLocked ? 'Hide' : 'Show'} locked ({rows.length - open.length})</button>}
                {open.length > 0 && <button className="btn btn-ghost btn-sm" onClick={() => { const s = new Set(ticked); for (const r of open) { if (allOpen) s.delete(r.tx.id); else s.add(r.tx.id); } setTicked(s); }}>{allOpen ? 'Untick all' : 'Tick all'}</button>}
              </span>
            </div>
            {!shown.length ? <Empty>{rows.length ? 'Everything up to this date is already reconciled.' : 'No movements on this account up to this date.'}</Empty> : (
              <div className="dq-list">
                {shown.slice().reverse().map((r) => (
                  <TxLine key={r.tx.id} l={l} t={r.tx} sub={r.locked ? <Pill tone="neutral">locked</Pill> : r.tx.cleared ? <Pill tone="income">cleared</Pill> : undefined}
                    lead={<input type="checkbox" aria-label={`On the statement: ${r.tx.description}`} disabled={r.locked} checked={r.locked || ticked.has(r.tx.id)} onChange={() => toggle(r.tx.id)} />} amount={<Amount value={r.amount} />} />
                ))}
              </div>
            )}
            <p className="small faint" style={{ margin: '8px 0 0' }}>The last column is what each line did to this account's balance. Opening balance: {acc ? money(acc.openingBalance) : '—'}.</p>
          </Glass>
        </div>
      </div>
      {toast && <Toast message={toast} onDone={() => setToast('')} />}
    </div>
  );
}
