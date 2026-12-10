/**
 * Check and repair my data (Phase 1 of the rework): every past movement re-read under the rule book.
 * You see each change, grouped, with month totals and what you owe each person before/after, and
 * nothing is saved until you press Repair. A backup is taken first and it can be undone.
 */
import { useEffect, useMemo, useState } from 'react';
import { useLedger } from '../app/data';
import { PageHeader } from '../ui/Sheet';
import { Glass, Pill } from '../design/components';
import { GROUP_INFO, repairImpact, repairProposals, type Proposal, type RepairGroup } from '../domain/repair';
import { applyRepair, lastRepair, undoRepair, type RepairRecord } from '../db/repo';
import { formatMoney } from '../lib/money';
import { formatDateCR, monthName } from '../lib/dates';
import { GlassBtn } from '../design/liquid';

const fmt = (n: number) => formatMoney(n, 'CRC', { decimals: 0 });
const ROWS: { key: 'income' | 'expenses' | 'oldDebtPaid' | 'peoplePaid' | 'saved' | 'freeCash'; label: string }[] = [
  { key: 'expenses', label: 'Living costs' },
  { key: 'peoplePaid', label: 'Paid back to people' },
  { key: 'oldDebtPaid', label: 'Old debt paid' },
  { key: 'saved', label: 'Saved' },
  { key: 'income', label: 'Income' },
  { key: 'freeCash', label: 'Free cash' },
];

export default function Repair() {
  const l = useLedger();
  const proposals = useMemo(() => (l.ready ? repairProposals(l, l.flowCtx) : []), [l]);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const chosen = useMemo(() => {
    const set = picked ?? new Set(proposals.filter((p) => p.confident).map((p) => p.key));
    return proposals.filter((p) => set.has(p.key));
  }, [picked, proposals]);
  const impact = useMemo(() => (l.ready ? repairImpact(l, chosen, l.flowCtx) : { months: [], people: [] }), [l, chosen]);
  const [last, setLast] = useState<RepairRecord | undefined>();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { void lastRepair().then(setLast); }, [msg]);

  const toggle = (keys: string[], on: boolean) => {
    const set = new Set(picked ?? proposals.filter((p) => p.confident).map((p) => p.key));
    for (const k of keys) if (on) set.add(k); else set.delete(k);
    setPicked(set);
  };
  const groups = (Object.keys(GROUP_INFO) as RepairGroup[]).map((g) => ({ g, items: proposals.filter((p) => p.group === g) })).filter((x) => x.items.length);
  const isOn = (p: Proposal) => chosen.includes(p);

  const run = async () => {
    if (!chosen.length) return;
    if (!confirm(`Repair ${chosen.length} movement${chosen.length > 1 ? 's' : ''}? A backup is taken first, and you can undo it here.`)) return;
    setBusy(true);
    try { const r = await applyRepair(chosen); setPicked(null); setMsg(`Repaired ${r.count} movement${r.count > 1 ? 's' : ''}.`); }
    catch (e) { setMsg(`Couldn't repair: ${String(e)}`); }
    finally { setBusy(false); }
  };
  const undo = async () => {
    setBusy(true);
    try { const n = await undoRepair(); setMsg(`Put ${n} movement${n === 1 ? '' : 's'} back as they were.`); }
    finally { setBusy(false); }
  };

  return (
    <div className="page repair-page">
      <PageHeader title="Check and repair my data" sub="Every movement, re-read with the new counting rules. Nothing changes until you press Repair." />
      {msg && <p className="small" role="status" style={{ margin: '0 0 12px' }}>{msg}</p>}
      {last && (
        <Glass pad={14} className="repair-last">
          <span className="small">Last repair: <b>{last.count}</b> movement{last.count > 1 ? 's' : ''} on {new Date(last.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.</span>
          <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => void undo()}>Undo it</button>
        </Glass>
      )}

      {!l.ready ? <p className="small muted">Loading…</p> : !proposals.length ? (
        <Glass pad={20}><b>Everything is counted the right way.</b><p className="small muted" style={{ margin: '6px 0 0' }}>No movement needs repairing. New movements can’t be logged the wrong way anymore.</p></Glass>
      ) : (
        <div className="repair-grid">
          <div className="repair-list">
            {groups.map(({ g, items }) => {
              const on = items.filter(isOn).length;
              return (
                <Glass pad={16} key={g} className="repair-group">
                  <div className="repair-group-head">
                    <label className="repair-check">
                      <input type="checkbox" checked={on === items.length} ref={(el) => { if (el) el.indeterminate = on > 0 && on < items.length; }} onChange={(e) => toggle(items.map((p) => p.key), e.target.checked)} />
                      <b>{GROUP_INFO[g].title}</b> <Pill tone="neutral">{items.length}</Pill>
                    </label>
                    <span className="small muted">{GROUP_INFO[g].explain}</span>
                  </div>
                  <ul className="repair-items">
                    {items.map((p) => (
                      <li key={p.key}>
                        <label className="repair-check">
                          <input type="checkbox" checked={isOn(p)} onChange={(e) => toggle([p.key], e.target.checked)} />
                          <span className="repair-when">{formatDateCR(p.before.date)}</span>
                          <span className="repair-what">{p.before.description || '—'}<span className="small muted"> · {p.change}</span></span>
                          <b className="money">{formatMoney(p.before.kind === 'adjustment' ? p.before.signedAmount : p.before.amount, p.before.currency)}</b>
                        </label>
                      </li>
                    ))}
                  </ul>
                </Glass>
              );
            })}
          </div>

          <div className="repair-side">
            <Glass pad={16}>
              <b>What changes</b>
              {impact.people.filter((p) => p.before !== p.after).map((p) => (
                <p key={p.name} className="small" style={{ margin: '8px 0 0' }}>You owe {p.name}: <s className="muted">{fmt(p.before)}</s> → <b>{fmt(p.after)}</b></p>
              ))}
              {!impact.months.length ? <p className="small muted" style={{ margin: '8px 0 0' }}>Tick a change to see its effect.</p> : (
                <div className="repair-months">
                  {impact.months.slice(0, 8).map((m) => (
                    <div key={m.month} className="repair-month">
                      <span className="small"><b>{monthName(m.month)}</b></span>
                      {ROWS.filter((r) => m.before[r.key] !== m.after[r.key]).map((r) => (
                        <span key={r.key} className="small repair-row"><span>{r.label}</span><span><s className="muted">{fmt(m.before[r.key])}</s> → <b>{fmt(m.after[r.key])}</b></span></span>
                      ))}
                    </div>
                  ))}
                  {impact.months.length > 8 && <span className="small muted">…and {impact.months.length - 8} more months.</span>}
                </div>
              )}
              <GlassBtn className="btn btn-ink" style={{ marginTop: 14, width: '100%' }} disabled={busy || !chosen.length} onClick={() => void run()}>
                {busy ? 'Repairing…' : chosen.length ? `Repair ${chosen.length} movement${chosen.length > 1 ? 's' : ''}` : 'Tick what to repair'}
              </GlassBtn>
              <p className="small muted" style={{ margin: '8px 0 0' }}>A backup of your database is made first. Undo puts every movement back exactly as it was.</p>
            </Glass>
          </div>
        </div>
      )}
    </div>
  );
}
