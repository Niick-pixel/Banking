/**
 * Budget → Weak spots: where you overspend, by type of purchase. Plain rules, no AI
 * (docs/WEAK_SPOTS.md). Each flag says which rule fired; the keyword list that sorts
 * purchases into areas is on the right and you can add your own words.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, X } from 'lucide-react';
import { useLedger } from '../app/data';
import { usePref } from '../app/prefs';
import { usePersisted } from '../app/persist';
import { Glass, Pill } from '../design/components';
import { ChipGroup } from '../design/components/ChipGroup';
import { InfoTip } from '../design/components/InfoTip';
import { PageHeader, Toast } from '../ui/Sheet';
import { saveBudget } from '../db/repo';
import { weakSpots, normalize, type AreaResult } from '../domain/weakspots';
import { AREAS, NATURE_LABEL } from '../domain/spendAreas';
import { formatMoney } from '../lib/money';
import { todayISO } from '../lib/dates';

const crc = (n: number) => formatMoney(Math.round(n), 'CRC', { decimals: 0 });
const MS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LEVEL = { weak: { label: 'Weak spot', tone: 'expense' as const }, watch: { label: 'Watch', tone: 'debt' as const }, ok: { label: 'OK', tone: 'neutral' as const } };

export default function WeakSpots() {
  const l = useLedger();
  const nav = useNavigate();
  const [keywords, setKeywords] = usePref('spendKeywords');
  const [months, setMonths] = usePersisted<number>('weak.months', 6);
  const [showAll, setShowAll] = useState(false);
  const [toast, setToast] = useState('');
  const today = todayISO();
  const r = useMemo(() => weakSpots({ transactions: l.transactions, categories: l.categories, budgets: l.budgets, today, flows: l.flows, keywords }, { months }), [l, today, keywords, months]);
  const flagged = r.areas.filter((a) => a.level !== 'ok');
  const list = showAll ? r.areas : flagged;
  const totalExcess = r.areas.filter((a) => a.level === 'weak').reduce((s, a) => s + a.excess, 0);

  async function setCap(a: AreaResult) {
    const id = a.categoryIds[0]!;
    await saveBudget(id, '*', Math.round(a.target > 0 ? a.target : a.recent * 0.8));
    setToast(`Budget for ${l.category.get(id)?.name}: ${crc(a.target > 0 ? a.target : a.recent * 0.8)}/month`);
  }

  return (
    <div className="fit">
      <PageHeader title="Weak spots" sub="Where you overspend, by type of purchase. Plain rules, no AI: each flag says why.">
        <ChipGroup<number> inline compact size="sm" label="Look back" value={months} onChange={(v) => v && setMonths(v)} options={[{ value: 3, label: '3 mo' }, { value: 6, label: '6 mo' }, { value: 12, label: '12 mo' }]} />
      </PageHeader>

      <div className="ws-kpis">
        <Glass pad={14}><span className="stat-label">Months in the red <InfoTip text="Months where spending plus savings were more than income. The shortfall came from savings or credit." /></span><b className="stat-value" style={{ color: r.deficitMonths ? 'var(--expense)' : 'var(--income)' }}>{r.deficitMonths} of {r.window.length}</b><span className="small faint">short {crc(r.shortfall)} in total</span></Glass>
        <Glass pad={14}><span className="stat-label">Over budget <InfoTip text="Everything spent above each category's budget, added up over the period." /></span><b className="stat-value money" style={{ color: r.overBudget ? 'var(--expense)' : 'var(--income)' }}>{crc(r.overBudget)}</b><span className="small faint">in the last {r.window.length} months</span></Glass>
        <Glass pad={14}><span className="stat-label">Spending vs income</span><b className="stat-value money">{crc(r.spendingPerMonth)}<span className="small faint"> /month</span></b><span className="small faint">income {crc(r.incomePerMonth)}/month · {r.incomePerMonth ? Math.round((r.spendingPerMonth / r.incomePerMonth) * 100) : 0}%</span></Glass>
        <Glass pad={14}><span className="stat-label">If the weak spots went back to normal</span><b className="stat-value money" style={{ color: 'var(--income)' }}>+{crc(totalExcess)}<span className="small faint"> /month</span></b><span className="small faint">{crc(totalExcess * 12)} a year</span></Glass>
      </div>

      <div className="ws-grid fill">
        <div className="scroll-box ws-list" tabIndex={0} aria-label="Spending areas, weakest first">
          <div className="ws-list-head">
            <span className="small muted">{flagged.length ? `${flagged.filter((a) => a.level === 'weak').length} weak spots, ${flagged.filter((a) => a.level === 'watch').length} to watch` : 'No weak spots: nothing is clearly above your normal or your budgets.'}</span>
            <button className="btn btn-ghost btn-sm" onClick={() => setShowAll((x) => !x)}>{showAll ? 'Only flagged' : `All ${r.areas.length} areas`}</button>
          </div>
          {list.map((a) => <AreaCard key={a.areaId} a={a} onCap={() => void setCap(a)} onSee={() => nav(a.categoryIds.length === 1 ? `/transactions?cat=${a.categoryIds[0]}` : '/transactions')} canCap={a.categoryIds.length === 1} />)}
        </div>
        <KeywordPanel keywords={keywords} onChange={(k) => void setKeywords(k)} unclassified={r.unclassified} />
      </div>
      {toast && <Toast message={toast} onDone={() => setToast('')} />}
    </div>
  );
}

function AreaCard({ a, onCap, onSee, canCap }: { a: AreaResult; onCap: () => void; onSee: () => void; canCap: boolean }) {
  const L = LEVEL[a.level];
  const max = Math.max(1, ...a.months.map((m) => m.amount), a.target);
  return (
    <Glass strong pad={14} className={`ws-card lvl-${a.level}`}>
      <div className="ws-card-head">
        <Pill tone={L.tone}>{L.label}</Pill>
        <b className="ws-name">{a.label}</b>
        <span className="small faint">{NATURE_LABEL[a.nature]}</span>
        <span className="ws-dots" role="img" title={`Score ${a.score.toFixed(1)} (${a.points} points × ${NATURE_LABEL[a.nature].toLowerCase()} weight)`} aria-label={`Score ${a.score.toFixed(1)}`}>{Array.from({ length: 5 }, (_, i) => <i key={i} className={i < Math.round(a.score) ? 'on' : ''} />)}</span>
        <span className="ws-amt"><b className="money">{crc(a.recent)}</b><span className="small faint">/month lately</span></span>
      </div>
      <div className="ws-body">
        <div className="ws-spark" role="img" aria-label={`Monthly: ${a.months.map((m) => `${MS[Number(m.month.slice(5)) - 1]} ${crc(m.amount)}`).join(', ')}`}>
          {a.target > 0 && <span className="ws-target" style={{ bottom: `${(a.target / max) * 100}%` }} title={`Target ${crc(a.target)}`} />}
          {a.months.map((m) => (
            <span key={m.month} className={`ws-bar ${m.projected ? 'proj' : ''} ${a.target > 0 && m.amount > a.target ? 'over' : ''}`} title={`${MS[Number(m.month.slice(5)) - 1]}: ${crc(m.amount)}${m.projected ? ' (projected)' : ''} · ${m.count} buys`}>
              <span style={{ height: `${(m.amount / max) * 100}%` }} /><em>{MS[Number(m.month.slice(5)) - 1]}</em>
            </span>
          ))}
        </div>
        <div className="ws-why">
          {a.reasons.length === 0 ? <p className="small muted" style={{ margin: 0 }}>Nothing unusual: {crc(a.recent)}/month vs {a.targetFrom === 'budget' ? 'a budget of' : 'your usual'} {crc(a.target)}.</p> : (
            <ul>{a.reasons.map((x) => <li key={x.rule}><span className="ws-pts">+{x.points}</span>{x.text}</li>)}</ul>
          )}
          {a.top.length > 0 && <p className="small" style={{ margin: 0 }}><span className="faint">What exactly: </span>{a.top.slice(0, 4).map((t, i) => <span key={t.name}>{i ? ' · ' : ''}{t.name} <span className="faint">{crc(t.amount)}/mo</span></span>)}</p>}
        </div>
      </div>
      {(a.excess > 0 || a.level !== 'ok') && (
        <div className="ws-do">
          {a.excess > 0 && <span className="small">{a.target < 100_000 ? 'Cutting it out' : `Back to ${crc(a.target)}/month`} saves <b className="money" style={{ color: 'var(--income)' }}>{crc(a.excess)}/month</b> ({crc(a.saveYear)} a year).{a.accumulated > 0 && <span className="faint"> Over target so far: {crc(a.accumulated)}.</span>}</span>}
          <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
            <button className="btn btn-sm" onClick={onSee}>See the buys</button>
            {canCap && a.excess > 0 && <button className="btn btn-sm btn-primary" onClick={onCap}>Set {crc(a.target > 0 ? a.target : a.recent * 0.8)} as budget</button>}
          </span>
        </div>
      )}
    </Glass>
  );
}

function KeywordPanel({ keywords, onChange, unclassified }: { keywords: { keyword: string; areaId: string }[]; onChange: (k: { keyword: string; areaId: string }[]) => void; unclassified: { name: string; amount: number; count: number }[] }) {
  const [kw, setKw] = useState('');
  const [area, setArea] = useState(AREAS[0]!.id);
  const [open, setOpen] = useState<string | null>(null);
  const add = (k: string, a: string) => { const n = normalize(k); if (!n) return; onChange([...keywords.filter((x) => normalize(x.keyword) !== n), { keyword: k.trim(), areaId: a }]); };
  return (
    <Glass strong pad={14} className="ws-kw">
      <h2 className="card-h" style={{ margin: 0 }}>Keywords <InfoTip text="How purchases are sorted into areas: the description is matched against these words (your words first, then the built-in list; the longest match wins). No match: the category decides. Add a word to send a shop or item to the right area." /></h2>
      <form className="ws-kw-add" onSubmit={(e) => { e.preventDefault(); add(kw, area); setKw(''); }}>
        <input className="input" aria-label="Word or shop name" placeholder="Word or shop, e.g. Lulu" value={kw} onChange={(e) => setKw(e.target.value)} />
        <select className="input" aria-label="Area" value={area} onChange={(e) => setArea(e.target.value)}>{AREAS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select>
        <button className="btn btn-primary btn-sm" disabled={!kw.trim()}><Plus size={14} /> Add</button>
      </form>
      <div className="scroll-box fill" tabIndex={0} aria-label="Keyword lists" style={{ display: 'grid', gap: 10, alignContent: 'start' }}>
        {keywords.length > 0 && (
          <div>
            <div className="label">Your words</div>
            <div className="ws-tags">{keywords.map((k) => <span key={k.keyword} className="ws-tag mine">{k.keyword} → {AREAS.find((a) => a.id === k.areaId)?.label ?? k.areaId}<button type="button" aria-label={`Remove ${k.keyword}`} onClick={() => onChange(keywords.filter((x) => x !== k))}><X size={12} /></button></span>)}</div>
          </div>
        )}
        {unclassified.length > 0 && (
          <div>
            <div className="label">Not matched by any word <span className="faint">(sorted by its category)</span></div>
            {unclassified.slice(0, 8).map((u) => (
              <div key={u.name} className="ws-un">
                <span style={{ flex: 1, minWidth: 0 }}>{u.name} <span className="small faint">{crc(u.amount)}/mo</span></span>
                <select className="input" aria-label={`Area for ${u.name}`} defaultValue="" onChange={(e) => { if (e.target.value) add(u.name, e.target.value); }}>
                  <option value="">Send to…</option>{AREAS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                </select>
              </div>
            ))}
          </div>
        )}
        <div>
          <div className="label">Built-in list</div>
          {AREAS.map((a) => (
            <div key={a.id} className="ws-area">
              <button type="button" className="ws-area-btn" aria-expanded={open === a.id} onClick={() => setOpen(open === a.id ? null : a.id)}>{a.label} <span className="faint small">{NATURE_LABEL[a.nature]} · {a.keywords.length} words</span></button>
              {open === a.id && <div className="ws-tags">{a.keywords.map((k) => <span key={k} className="ws-tag">{k}</span>)}</div>}
            </div>
          ))}
        </div>
      </div>
    </Glass>
  );
}
