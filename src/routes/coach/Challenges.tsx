/**
 * Challenges (v0.42): short experiments tracked from your movements — nothing to tick by hand.
 * Start one from an idea picked from your own data, or build your own. When one is won, what you
 * didn't spend against your usual goes to "Money not wasted".
 */
import { useMemo, useState } from 'react';
import { Flag, X } from 'lucide-react';
import { useCoach } from '../../app/coach';
import { useLedger } from '../../app/data';
import { Glass, Pill, Segmented } from '../../design/components';
import { InfoTip } from '../../design/components/InfoTip';
import { PageHeader } from '../../ui/Sheet';
import { endOf, ideas, KIND_LABEL, progressOf, type ChallengeKind } from '../../coach/challenges';
import { parseAmountInput } from '../../lib/money';
import { todayISO } from '../../lib/dates';
import { crc, Empty, Stat } from '../reports/kit';

const LENGTHS = [7, 14, 21, 30];
const STATUS_TONE = { won: 'income', lost: 'expense', quit: 'neutral', active: 'savings' } as const;
const dLabel = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export default function Challenges() {
  const l = useLedger();
  const coach = useCoach();
  const today = todayISO();
  const cats = useMemo(() => new Map(l.categories.map((c) => [c.id, c])), [l.categories]);
  const all = coach.challenges;
  const live = all.filter((c) => c.status === 'active').map((c) => ({ c, p: progressOf(c, l.transactions, cats, today) }));
  const done = all.filter((c) => c.status !== 'active').sort((a, b) => (b.endedAt ?? b.start).localeCompare(a.endedAt ?? a.start));
  const won = done.filter((c) => c.status === 'won');
  const credited = won.reduce((s, c) => s + (c.credited ?? 0), 0);
  const starters = useMemo(() => ideas(l.transactions, l.categories, today).filter((i) => !live.some(({ c }) => c.kind === i.kind && c.categoryId === i.categoryId)), [l.transactions, l.categories, today, live.length]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="fit">
      <PageHeader title="Challenges" sub="Short experiments, counted from your own movements. Win one and what you didn't spend goes to Money not wasted." />
      <div className="scroll-box fill" tabIndex={0} aria-label="Challenges">
        <div className="rq-page">
          <Glass strong pad={16} className="rep-card">
            <div className="rq-stats">
              <Stat label="Running" value={live.length} />
              <Stat label="Won" value={`${won.length} of ${done.length || 0}`} tone={won.length ? 'rgb(var(--win))' : undefined} note={done.length ? `${Math.round((won.length / done.length) * 100)}% win rate` : 'None finished yet'} />
              <Stat label="Saved by challenges" value={crc(credited)} tone="rgb(var(--win))" note="vs your usual spending" />
              <Stat label="Money not wasted" value={crc(coach.state.moneyNotWasted)} note="Challenges + cooling-off skips" />
            </div>
          </Glass>

          <Glass strong pad={16} className="rep-card">
            <div className="rep-head"><h2 className="card-h">Running now</h2></div>
            {!live.length ? <Empty>Nothing running. Pick an idea below, or make your own.</Empty> : (
              <div className="ch-list">
                {live.map(({ c, p }) => (
                  <div key={c.id} className={`ch-item ${p.onPace ? '' : 'behind'}`}>
                    <div className="ch-top">
                      <b>{c.title}</b>
                      <span className="ch-meta small faint">{KIND_LABEL[c.kind]} · {dLabel(c.start)} – {dLabel(endOf(c))}</span>
                      <button className="icon-btn" aria-label={`Quit ${c.title}`} title="Quit" onClick={() => { if (confirm(`Quit “${c.title}”?`)) void coach.quitChallenge(c.id); }}><X size={15} /></button>
                    </div>
                    <span className="track"><i style={{ width: `${Math.round(p.progress * 100)}%`, background: p.onPace ? 'rgb(var(--win))' : 'rgb(var(--amber))' }} /></span>
                    <div className="ch-foot small">
                      <span>{p.line}</span>
                      <span className="faint">{p.streak ? `🔥 ${p.streak}-day streak · ` : ''}{p.daysLeft} day{p.daysLeft === 1 ? '' : 's'} left</span>
                      {!p.onPace && <Pill tone="expense">behind pace</Pill>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Glass>

          <div className="ch-two">
            <Glass strong pad={16} className="rep-card">
              <div className="rep-head"><h2 className="card-h">Ideas from your data <InfoTip text="Picked from your last 90 days: the everyday category that costs most, your biggest weekly category, and small buys if you make many." /></h2></div>
              {!starters.length ? <Empty>No ideas right now — they come from your last 90 days of spending.</Empty> : (
                <div className="ch-ideas">
                  {starters.map((i) => (
                    <div key={i.title} className="ch-idea">
                      <div><b>{i.title}</b><div className="small faint">{i.why}</div></div>
                      <button className="btn btn-sm" onClick={() => void coach.startChallenge({ kind: i.kind, title: i.title, days: i.days, categoryId: i.categoryId, amount: i.amount, target: i.target })}><Flag size={14} /> Start</button>
                    </div>
                  ))}
                </div>
              )}
            </Glass>
            <Custom />
          </div>

          <Glass strong pad={16} className="rep-card">
            <div className="rep-head"><h2 className="card-h">Finished</h2></div>
            {!done.length ? <Empty>Finished challenges and what they saved show here.</Empty> : (
              <div className="rq-table-wrap">
                <table className="rq-table">
                  <thead><tr><th>Challenge</th><th>Dates</th><th>Result</th><th className="r">Saved</th></tr></thead>
                  <tbody>{done.map((c) => (
                    <tr key={c.id}><td><b>{c.title}</b><div className="small faint">{KIND_LABEL[c.kind]}</div></td>
                      <td className="small">{dLabel(c.start)} – {dLabel(c.endedAt ?? endOf(c))}</td>
                      <td><Pill tone={STATUS_TONE[c.status]}>{c.status}</Pill></td>
                      <td className="r money">{c.credited ? crc(c.credited) : '—'}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </Glass>
        </div>
      </div>
    </div>
  );
}

function Custom() {
  const l = useLedger();
  const coach = useCoach();
  const [kind, setKind] = useState<ChallengeKind>('no_category');
  const [cat, setCat] = useState('');
  const [days, setDays] = useState(14);
  const [amount, setAmount] = useState('');
  const [target, setTarget] = useState(5);
  const spendCats = l.categories.filter((c) => !c.archived && ['Living', 'Discretionary'].includes(c.group)).sort((a, b) => a.name.localeCompare(b.name));
  const needsCat = kind === 'no_category' || kind === 'weekly_cap';
  const needsAmt = kind !== 'no_category' && kind !== 'no_spend_days';
  const amt = needsAmt ? parseAmountInput(amount, 'CRC') : null;
  const catName = spendCats.find((c) => c.id === cat)?.name ?? '';
  const ok = (!needsCat || !!cat) && (!needsAmt || (amt !== null && amt > 0)) && (kind !== 'no_spend_days' || target <= days);
  const money = amt ? crc(amt) : '₡…';
  const title = kind === 'no_category' ? `No ${catName || '…'} for ${days} days`
    : kind === 'weekly_cap' ? `${catName || '…'} under ${money} a week`
    : kind === 'no_spend_days' ? `${target} no-spend days in the next ${days}`
    : kind === 'small_buys' ? `No buys under ${money} for ${days} days` : `Weekends under ${money}`;

  return (
    <Glass strong pad={16} className="rep-card">
      <div className="rep-head"><h2 className="card-h">Make your own</h2></div>
      <div className="ch-form">
        <div className="field"><label className="field-label" htmlFor="ch-kind">Kind</label>
          <select id="ch-kind" className="input" value={kind} onChange={(e) => setKind(e.target.value as ChallengeKind)}>
            {(Object.keys(KIND_LABEL) as ChallengeKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select></div>
        {needsCat && <div className="field"><label className="field-label" htmlFor="ch-cat">Category</label>
          <select id="ch-cat" className="input" value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">Choose…</option>{spendCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></div>}
        {needsAmt && <div className="field"><label className="field-label" htmlFor="ch-amt">{kind === 'small_buys' ? 'Buys under' : kind === 'weekly_cap' ? 'Per week' : 'Per weekend'}</label>
          <input id="ch-amt" className="input" inputMode="decimal" placeholder="₡" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>}
        {kind === 'no_spend_days' && <div className="field"><label className="field-label" htmlFor="ch-target">No-spend days</label>
          <input id="ch-target" className="input" type="number" min={1} max={days} value={target} onChange={(e) => setTarget(Math.max(1, Number(e.target.value) || 1))} /></div>}
        <div className="field"><span className="field-label">Length</span>
          <Segmented label="Length" value={String(days)} onChange={(v) => setDays(Number(v))} options={LENGTHS.map((n) => ({ value: String(n), label: `${n} days` }))} /></div>
      </div>
      <div className="ch-idea" style={{ marginTop: 12 }}>
        <div><b>{title}</b><div className="small faint">Counted from your movements; nothing to tick by hand.</div></div>
        <button className="btn btn-sm btn-primary" disabled={!ok} onClick={() => { void coach.startChallenge({ kind, title, days, categoryId: needsCat ? cat : undefined, amount: needsAmt ? amt ?? undefined : undefined, target: kind === 'no_spend_days' ? target : undefined }); setAmount(''); }}><Flag size={14} /> Start</button>
      </div>
    </Glass>
  );
}
