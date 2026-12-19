/**
 * To review (v0.43): movements that came in on their own — from a bank statement, a bank alert, or an
 * automatic bill — plus anything without a category. Fix the category (and turn the fix into a rule
 * in one tap), mark it right, or delete a double.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Trash2 } from 'lucide-react';
import { useLedger } from '../../app/data';
import { usePref } from '../../app/prefs';
import { Glass, Pill, Segmented } from '../../design/components';
import { PageHeader, Toast } from '../../ui/Sheet';
import { deleteTransaction, lastAuditId, newId, saveTransactions, undoAudit } from '../../db/repo';
import { REASON_LABEL, reviewQueue, sinceLastRun, type ReviewReason } from '../../domain/dataquality';
import { todayISO } from '../../lib/dates';
import { applyAction, ruleFromExample } from '../../domain/userRules';
import type { Transaction } from '../../domain/schemas';
import { Empty, Stat } from '../reports/kit';
import { CategorySelect, groupsFor, TxLine } from './kit';

type Show = 'all' | ReviewReason;

export default function ReviewQueue() {
  const l = useLedger();
  const [rules, setRules] = usePref('userRules');
  const [show, setShow] = useState<Show>('all');
  const [toast, setToast] = useState<{ msg: string; rule?: () => void; undo?: () => void } | null>(null);
  const [limit, setLimit] = useState(80);
  const q = useMemo(() => reviewQueue(l.transactions), [l.transactions]);
  const [lastRun] = usePref('sinceLastRun');
  const pendingBills = useMemo(() => sinceLastRun(l.recurring, l.transactions, lastRun, todayISO(), 0).filter((i) => i.status === 'pending').length, [l.recurring, l.transactions, lastRun]);
  const counts = useMemo(() => q.reduce((m, x) => m.set(x.reason, (m.get(x.reason) ?? 0) + 1), new Map<ReviewReason, number>()), [q]);
  const list = q.filter((x) => show === 'all' || x.reason === show);
  const oldest = q[0] ? Math.round((Date.now() - Date.parse(`${q[0].tx.date}T12:00:00`)) / 86_400_000) : 0;

  const done = (t: Transaction) => ({ ...t, reviewed: t.reviewed === false ? true : t.reviewed });
  async function setCategory(t: Transaction, categoryId: string) {
    if (!categoryId) return;
    const next = done(applyAction(t, { type: 'category', categoryId }));
    await saveTransactions([next]);
    const name = l.category.get(categoryId)?.name ?? '';
    const similar = q.filter((x) => x.tx.id !== t.id && x.tx.kind === t.kind && x.tx.description && x.tx.description.toLowerCase() === t.description.toLowerCase()).map((x) => x.tx);
    setToast({
      msg: similar.length ? `Saved. ${similar.length} more “${t.description}” waiting — a rule can do them and future ones.` : `Saved as ${name}.`,
      rule: t.description.trim() ? async () => {
        const r = ruleFromExample(t, categoryId, newId(), Date.now());
        await setRules([...rules, r]);
        await saveTransactions(similar.map((x) => done(applyAction(x, { type: 'category', categoryId }))));
        setToast({ msg: `Rule added${similar.length ? ` and ${similar.length} more fixed` : ''}. Edit it in Rules.` });
      } : undefined,
    });
  }
  async function remove(t: Transaction) {
    await deleteTransaction(t.id);
    const id = await lastAuditId();
    setToast({ msg: `Deleted “${t.description || 'movement'}”.`, undo: id ? () => void undoAudit(id) : undefined });
  }
  const markAll = async () => { await saveTransactions(list.slice(0, limit).filter((x) => x.reason !== 'uncategorized').map((x) => done(x.tx))); setToast({ msg: 'Marked as reviewed.' }); };

  return (
    <div className="fit">
      <PageHeader title="To review" sub="Movements that came in on their own, and anything without a category. A quick look keeps every report right.">
        <Link className="btn btn-sm" to="/rules">Rules{rules.length ? ` · ${rules.filter((r) => r.active).length}` : ''}</Link>
        <Link className="btn btn-sm" to="/since-last-time">Since last time{pendingBills ? ` · ${pendingBills}` : ''}</Link>
        <Link className="btn btn-sm btn-primary" to="/import/statement">Import a statement</Link>
      </PageHeader>
      <div className="scroll-box fill" tabIndex={0} aria-label="To review">
        <div className="rq-page dq-page">
          <Glass strong pad={16} className="rep-card">
            <div className="rq-stats">
              <Stat label="Waiting" value={q.length} tone={q.length ? 'rgb(var(--amber))' : 'rgb(var(--win))'} note={q.length ? `Oldest ${oldest} day${oldest === 1 ? '' : 's'}` : 'All caught up'} />
              <Stat label="From statements" value={counts.get('imported') ?? 0} note={<Link to="/import/statement">Import a statement →</Link>} />
              <Stat label="From bank alerts" value={counts.get('alert') ?? 0} />
              <Stat label="No category" value={counts.get('uncategorized') ?? 0} />
            </div>
          </Glass>
          <Glass strong pad={16} className="rep-card">
            <div className="rep-head dq-head">
              <h2 className="card-h">Waiting for a look</h2>
              <Segmented label="Show" value={show} onChange={setShow} options={[{ value: 'all', label: 'All' }, ...(['imported', 'alert', 'auto', 'uncategorized', 'flagged'] as const).filter((r) => counts.get(r)).map((r) => ({ value: r, label: REASON_LABEL[r] }))]} />
            </div>
            {!list.length ? <Empty>Nothing waiting. Movements from statements, bank alerts and automatic bills show here until you've seen them.</Empty> : (
              <>
                <div className="dq-list">
                  {list.slice(0, limit).map(({ tx: t, reason }) => (
                    <TxLine key={t.id} l={l} t={t} sub={<Pill tone={reason === 'uncategorized' ? 'expense' : 'neutral'}>{REASON_LABEL[reason]}</Pill>}>
                      {groupsFor(t.kind) && <CategorySelect categories={l.categories} groups={groupsFor(t.kind)} label={`Category for ${t.description}`} placeholder="Change category…" value="" onChange={(v) => void setCategory(t, v)} />}
                      {reason !== 'uncategorized' && <button className="btn btn-sm" onClick={() => void saveTransactions([done(t)])} title="It's right"><Check size={14} /> Right</button>}
                      <button className="icon-btn" aria-label={`Delete ${t.description}`} title="Delete (a double)" onClick={() => void remove(t)}><Trash2 size={15} /></button>
                    </TxLine>
                  ))}
                </div>
                <div className="dq-foot">
                  {list.length > limit && <button className="btn btn-ghost btn-sm" onClick={() => setLimit(limit + 100)}>Show more ({list.length - limit})</button>}
                  {list.some((x) => x.reason !== 'uncategorized') && <button className="btn btn-sm" onClick={() => void markAll()}><Check size={14} /> Mark {Math.min(limit, list.length)} shown as right</button>}
                </div>
              </>
            )}
          </Glass>
        </div>
      </div>
      {toast && <Toast message={toast.msg} action={toast.rule ? 'Make a rule' : toast.undo ? 'Undo' : undefined} onAction={() => { const f = toast.rule ?? toast.undo; setToast(null); void f?.(); }} onDone={() => setToast(null)} />}
    </div>
  );
}
