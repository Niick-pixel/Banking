/**
 * Coach journal (v0.42): every alert the Coach showed you and what happened next — acted on,
 * dismissed, snoozed, or fixed on its own — plus how often each rule actually helps.
 */
import { useMemo, useState } from 'react';
import { useCoach } from '../../app/coach';
import { Glass, Pill, Segmented } from '../../design/components';
import { InfoTip } from '../../design/components/InfoTip';
import { PageHeader } from '../../ui/Sheet';
import { RULES } from '../../coach/rules';
import type { JournalAction, JournalEntry } from '../../coach/types';
import { Empty, pct, Stat } from '../reports/kit';

type Filter = 'all' | 'acted' | 'resolved' | 'dismissed' | 'challenges';
const LABEL: Record<JournalAction, string> = {
  shown: 'Shown', acted: 'Acted on', dismissed: 'Dismissed', snoozed: 'Snoozed', not_useful: 'Not useful', resolved: 'Fixed',
  challenge_started: 'Challenge started', challenge_won: 'Challenge won', challenge_lost: 'Challenge lost', note: 'Note',
};
const TONE: Record<JournalAction, 'income' | 'expense' | 'savings' | 'neutral' | 'debt'> = {
  shown: 'neutral', acted: 'savings', dismissed: 'neutral', snoozed: 'neutral', not_useful: 'expense', resolved: 'income',
  challenge_started: 'savings', challenge_won: 'income', challenge_lost: 'expense', note: 'neutral',
};
const MATCH: Record<Filter, (a: JournalAction) => boolean> = {
  all: () => true, acted: (a) => a === 'acted', resolved: (a) => a === 'resolved',
  dismissed: (a) => a === 'dismissed' || a === 'snoozed' || a === 'not_useful', challenges: (a) => a.startsWith('challenge_'),
};
const ruleName = new Map(RULES.map((r) => [r.id as string, r.name]));
const when = (at: string) => new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function Journal() {
  const { state } = useCoach();
  const [f, setF] = useState<Filter>('all');
  const [shown, setShown] = useState(60);
  const j = state.journal ?? [];

  const stats = useMemo(() => {
    // Per alert (dedupeKey): its last outcome. Per rule: how many alerts ended each way.
    const last = new Map<string, JournalEntry>();
    for (const e of j) if (e.action !== 'shown' && e.action !== 'note') last.set(e.dedupeKey, e); else if (!last.has(e.dedupeKey)) last.set(e.dedupeKey, e);
    const by = new Map<string, { shown: number; acted: number; resolved: number; dismissed: number; notUseful: number }>();
    for (const e of j) {
      if (e.dedupeKey.startsWith('challenge:')) continue;
      const r = by.get(e.ruleId) ?? { shown: 0, acted: 0, resolved: 0, dismissed: 0, notUseful: 0 };
      if (e.action === 'shown') r.shown++;
      if (e.action === 'acted') r.acted++;
      if (e.action === 'resolved') r.resolved++;
      if (e.action === 'dismissed' || e.action === 'snoozed') r.dismissed++;
      if (e.action === 'not_useful') r.notUseful++;
      by.set(e.ruleId, r);
    }
    const rows = [...by].map(([id, r]) => ({ id, ...r, helped: r.shown ? Math.min(1, (r.acted + r.resolved) / r.shown) : 0 })).filter((r) => r.shown).sort((a, b) => b.shown - a.shown);
    const tot = rows.reduce((s, r) => ({ shown: s.shown + r.shown, acted: s.acted + r.acted, resolved: s.resolved + r.resolved }), { shown: 0, acted: 0, resolved: 0 });
    return { rows, tot, open: [...last.values()].filter((e) => e.action === 'shown').length };
  }, [j]);

  const list = j.filter((e) => MATCH[f](e.action)).slice().reverse();

  return (
    <div className="fit">
      <PageHeader title="Coach journal" sub="Every alert the Coach showed you and what happened next — and which rules actually help." />
      <div className="scroll-box fill" tabIndex={0} aria-label="Coach journal">
        <div className="rq-page">
          <Glass strong pad={16} className="rep-card">
            <div className="rq-stats">
              <Stat label="Alerts shown" value={stats.tot.shown} />
              <Stat label="Acted on" value={stats.tot.acted} tone="rgb(var(--accent))" />
              <Stat label="Fixed" value={stats.tot.resolved} tone="rgb(var(--win))" note="The condition went away" />
              <Stat label="Helped" value={stats.tot.shown ? pct(Math.min(1, (stats.tot.acted + stats.tot.resolved) / stats.tot.shown)) : '—'} note={`${stats.open} still open`} />
            </div>
          </Glass>

          <Glass strong pad={16} className="rep-card">
            <div className="rep-head"><h2 className="card-h">Which rules help <InfoTip text="Helped = (acted on + fixed) ÷ shown. A rule you keep dismissing or marking not useful is a good one to tune or turn off in Settings → Coach → Rules." /></h2></div>
            {!stats.rows.length ? <Empty>Once the Coach has shown you a few alerts, this shows which ones lead to something.</Empty> : (
              <div className="rq-table-wrap">
                <table className="rq-table jr-table">
                  <thead><tr><th>Rule</th><th className="r">Shown</th><th className="r">Acted</th><th className="r">Fixed</th><th className="r">Dismissed</th><th className="r">Not useful</th><th className="r">Helped</th></tr></thead>
                  <tbody>{stats.rows.map((r) => (
                    <tr key={r.id}><td><b>{ruleName.get(r.id) ?? r.id}</b> <span className="small faint">{r.id}</span>
                      <span className="track"><i style={{ width: `${Math.round(r.helped * 100)}%`, background: r.helped >= 0.5 ? 'rgb(var(--win))' : r.helped >= 0.2 ? 'rgb(var(--amber))' : 'rgb(var(--loss))' }} /></span></td>
                      <td className="r">{r.shown}</td><td className="r">{r.acted}</td><td className="r">{r.resolved}</td><td className="r">{r.dismissed}</td><td className="r">{r.notUseful}</td><td className="r"><b>{pct(r.helped)}</b></td></tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </Glass>

          <Glass strong pad={16} className="rep-card">
            <div className="rep-head jr-head"><h2 className="card-h">Timeline</h2>
              <Segmented label="Show" value={f} onChange={setF} options={[{ value: 'all', label: 'All' }, { value: 'acted', label: 'Acted' }, { value: 'resolved', label: 'Fixed' }, { value: 'dismissed', label: 'Dismissed' }, { value: 'challenges', label: 'Challenges' }]} />
            </div>
            {!list.length ? <Empty>Nothing here yet.</Empty> : (
              <ol className="jr-list">
                {list.slice(0, shown).map((e, i) => (
                  <li key={`${e.at}-${i}`}><span className="small faint jr-when">{when(e.at)}</span><Pill tone={TONE[e.action]}>{LABEL[e.action]}</Pill><span className="jr-title">{e.title}{e.note && <span className="faint"> — {e.note}</span>}</span></li>
                ))}
              </ol>
            )}
            {list.length > shown && <button className="btn btn-ghost btn-sm" style={{ marginTop: 8 }} onClick={() => setShown(shown + 100)}>Show more ({list.length - shown})</button>}
          </Glass>
        </div>
      </div>
    </div>
  );
}
