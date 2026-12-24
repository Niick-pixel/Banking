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
import { weakSpots, normalize, type AreaResult, type CustomArea } from '../domain/weakspots';
import { cardStack, type CardStack } from '../domain/cardstack';
import { commitmentForMonth } from '../domain/installments';
import { AREAS, NATURE_LABEL } from '../domain/spendAreas';
import { formatMoney } from '../lib/money';
import { todayISO } from '../lib/dates';
import { GlassBtn } from '../design/liquid';

const crc = (n: number) => formatMoney(Math.round(n), 'CRC', { decimals: 0 });
const MS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LEVEL = { weak: { label: 'Weak spot', tone: 'expense' as const }, watch: { label: 'Watch', tone: 'debt' as const }, ok: { label: 'OK', tone: 'neutral' as const } };

export default function WeakSpots() {
  const l = useLedger();
  const nav = useNavigate();
  const [keywords, setKeywords] = usePref('spendKeywords');
  const [customAreas, setCustomAreas] = usePref('spendAreas');
  const [months, setMonths] = usePersisted<number>('weak.months', 6);
  const [showAll, setShowAll] = useState(false);
  const [toast, setToast] = useState('');
  const today = todayISO();
  const r = useMemo(() => weakSpots({ transactions: l.transactions, categories: l.categories, budgets: l.budgets, today, flows: l.flows, keywords, customAreas, accountType: (id) => l.account.get(id)?.type }, { months }), [l, today, keywords, customAreas, months]);
  const cards = useMemo(() => {
    const owedNow = l.accounts.filter((a) => a.type === 'credit_card' && !a.archived).reduce((s0, a) => s0 + Math.max(0, -(l.balances.get(a.id)?.total ?? 0)), 0);
    const [y, m] = today.split('-').map(Number) as [number, number];
    const cuotasNext3 = [1, 2, 3].reduce((s0, k) => { const i = y * 12 + m - 1 + k; return s0 + commitmentForMonth(l.installments, Math.floor(i / 12), (i % 12) + 1); }, 0);
    return cardStack({ transactions: l.transactions, accounts: l.accounts, today, months, flows: l.flows, owedNow, cuotasNext3 });
  }, [l, today, months]);
  const hasCards = l.accounts.some((a) => a.type === 'credit_card' && !a.archived);
  const flagged = r.areas.filter((a) => a.level !== 'ok');
  const calm = r.areas.filter((a) => a.level === 'ok');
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
        <div className="scroll-box ws-list" tabIndex={0} aria-label="Your cards and spending areas, weakest first">
          {hasCards && <CardsPanel c={cards} />}
          <UnneededPanel u={r.unneeded} />
          <div className="ws-list-head">
            <span className="small muted">{flagged.length ? `${flagged.filter((a) => a.level === 'weak').length} weak spots, ${flagged.filter((a) => a.level === 'watch').length} to watch` : 'No weak spots: nothing is clearly above your normal or your budgets.'}</span>
            <button className="btn btn-ghost btn-sm" onClick={() => setShowAll((x) => !x)}>{showAll ? 'Only flagged' : `All ${r.areas.length} areas`}</button>
          </div>
          {flagged.map((a) => <AreaCard key={a.areaId} a={a} onCap={() => void setCap(a)} onSee={() => nav(a.categoryIds.length === 1 ? `/transactions?cat=${a.categoryIds[0]}` : '/transactions')} canCap={a.categoryIds.length === 1} />)}
          {/* v0.61: the areas that are fine are rows inside ONE card, not a card each (about 30 cards made the page
              scroll slowly; CLAUDE.md "Many cards on one page cost scrolling"). */}
          {showAll && calm.length > 0 && (
            <Glass pad={14} className="ws-calm">
              <span className="small muted">In line with your usual ({calm.length})</span>
              {calm.map((a) => (
                <button key={a.areaId} type="button" className="fund-act-row" title={headline(a)} onClick={() => nav(a.categoryIds.length === 1 ? `/transactions?cat=${a.categoryIds[0]}` : '/transactions')}>
                  <span className="fund-act-what"><b>{a.label}</b></span>
                  <span className="money">{crc(a.recent)}<span className="faint"> /mo</span></span>
                </button>
              ))}
            </Glass>
          )}
        </div>
        <KeywordPanel keywords={keywords} onChange={(k) => void setKeywords(k)} unclassified={r.unclassified} customAreas={customAreas} onNewArea={(a) => void setCustomAreas([...customAreas, a])} />
      </div>
      {toast && <Toast message={toast} onDone={() => setToast('')} />}
    </div>
  );
}

/** One plain sentence: what, how much, compared with what. */
function headline(a: AreaResult): string {
  const first = a.months.find((m) => m.amount > 0 && !m.projected);
  const mon = first ? MS[Number(first.month.slice(5)) - 1] : '';
  if (a.normal < 100_000 && a.recent >= 100_000) return `${crc(a.recent)} a month, new since ${mon}.`;
  if (a.excess > 0) return `${crc(a.recent)} a month: ${crc(a.excess)} more than ${a.targetFrom === 'budget' ? 'its budget' : 'you used to spend'}.`;
  return `${crc(a.recent)} a month, in line with ${a.targetFrom === 'budget' ? 'its budget' : 'your usual'}.`;
}

function AreaCard({ a, onCap, onSee, canCap }: { a: AreaResult; onCap: () => void; onSee: () => void; canCap: boolean }) {
  const L = LEVEL[a.level];
  const max = Math.max(1, ...a.months.map((m) => m.amount), a.target);
  return (
    <Glass strong pad={14} className={`ws-card lvl-${a.level}`}>
      <div className="ws-card-head">
        <Pill tone={L.tone}>{L.label}</Pill>
        <b className="ws-name">{a.label}</b>
        {a.cardShare >= 0.5 && <span className="ws-chip" title="Share of this paid with a credit card">💳 {Math.round(a.cardShare * 100)}% on card</span>}
        <span className="ws-dots" role="img" title={`Score ${a.score.toFixed(1)} of 5 (${a.points} points × ${NATURE_LABEL[a.nature].toLowerCase()} weight)`} aria-label={`Score ${a.score.toFixed(1)} of 5`}>{Array.from({ length: 5 }, (_, i) => <i key={i} className={i < Math.round(a.score) ? 'on' : ''} />)}</span>
      </div>
      <p className="ws-headline">{headline(a)}</p>
      <div className="ws-body">
        <div className="ws-spark" role="img" aria-label={`Monthly: ${a.months.map((m) => `${MS[Number(m.month.slice(5)) - 1]} ${crc(m.amount)}`).join(', ')}`}>
          {a.target > 0 && <span className="ws-target" style={{ bottom: `${(a.target / max) * 100}%` }} title={`Target ${crc(a.target)}`} />}
          {a.months.map((m) => (
            <span key={m.month} className={`ws-bar ${m.projected ? 'proj' : ''} ${a.target > 0 && m.amount > a.target ? 'over' : ''}`} title={`${MS[Number(m.month.slice(5)) - 1]}: ${crc(m.amount)}${m.projected ? ' (this month, projected)' : ''} · ${m.count} buys`}>
              <span style={{ height: `${(m.amount / max) * 100}%` }} /><em>{MS[Number(m.month.slice(5)) - 1]}</em>
            </span>
          ))}
        </div>
        <div className="ws-why">
          {a.reasons.length > 0 && <ul>{a.reasons.filter((x) => x.rule !== 'excess' || a.normal >= 100_000).map((x) => <li key={x.rule}>{x.text}</li>)}</ul>}
          {a.top.length > 0 && <p className="small" style={{ margin: 0 }}><span className="faint">Mostly: </span>{a.top.slice(0, 4).map((t, i) => <span key={t.name}>{i ? ' · ' : ''}{t.name} <span className="faint">{crc(t.amount)}/mo</span></span>)}</p>}
        </div>
      </div>
      {(a.excess > 0 || a.level !== 'ok') && (
        <div className="ws-do">
          {a.excess > 0 && <span className="small"><b>Fix:</b> {a.target < 100_000 ? 'cutting it out' : `keeping it at ${crc(a.target)}/month`} frees <b className="money" style={{ color: 'var(--income)' }}>{crc(a.excess)}/month</b> ({crc(a.saveYear)} a year).</span>}
          <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
            <GlassBtn className="btn btn-sm" onClick={onSee}>See the buys</GlassBtn>
            {canCap && a.excess > 0 && <GlassBtn className="btn btn-sm btn-primary" onClick={onCap}>Set {crc(a.target > 0 ? a.target : a.recent * 0.8)} as budget</GlassBtn>}
          </span>
        </div>
      )}
    </Glass>
  );
}

/** Items you flagged "didn't need it" when breaking down a purchase (Add → Break it down into items). */
function UnneededPanel({ u }: { u: ReturnType<typeof weakSpots>['unneeded'] }) {
  const any = u.perMonth > 0 || u.thisMonth > 0;
  const max = Math.max(1, ...u.months.map((m) => m.amount), u.thisMonth);
  return (
    <Glass strong pad={14} className="ws-card" role="region" aria-label="Things you didn't need">
      <div className="ws-card-head"><b className="ws-name">🍬 Things you didn't need</b><InfoTip text="When you add a purchase, tap 'Break it down into items' and mark the extras (candies, snacks, impulse buys) as 'Didn't need it'. They're counted here and the Coach warns you when they add up." /></div>
      {!any ? <p className="small muted" style={{ margin: 0 }}>Nothing flagged yet. Next time you log a supermarket or store run, use <b>Break it down into items</b> in Add and mark what you didn't need.</p> : (<>
        <p className="ws-headline"><b className="money" style={{ color: 'var(--expense)' }}>{crc(u.thisMonth)}</b> this month{u.perMonth > 0 && <> · <b className="money">{crc(u.perMonth)}</b> a month lately = <b className="money">{crc(u.perMonth * 12)}</b> a year</>}.</p>
        <div className="ws-body">
          <div className="ws-spark" role="img" aria-label={`Didn't need, per month: ${u.months.map((m) => `${MS[Number(m.month.slice(5)) - 1]} ${crc(m.amount)}`).join(', ')}`}>
            {u.months.map((m) => <span key={m.month} className="ws-bar over" title={`${MS[Number(m.month.slice(5)) - 1]}: ${crc(m.amount)}`}><span style={{ height: `${(m.amount / max) * 100}%` }} /><em>{MS[Number(m.month.slice(5)) - 1]}</em></span>)}
            <span className="ws-bar over proj" title={`This month so far: ${crc(u.thisMonth)}`}><span style={{ height: `${(u.thisMonth / max) * 100}%` }} /><em>now</em></span>
          </div>
          <div className="ws-why">{u.top.length > 0 && <p className="small" style={{ margin: 0 }}><span className="faint">Most often: </span>{u.top.map((t, i) => <span key={t.name}>{i ? ' · ' : ''}{t.name} <span className="faint">{crc(t.amount)} ({t.count}×)</span></span>)}</p>}</div>
        </div>
      </>)}
    </Glass>
  );
}

/** How card purchases pile up month after month, against what your income can really pay. */
function CardsPanel({ c }: { c: CardStack }) {
  const max = Math.max(1, ...c.months.map((m) => Math.max(m.spent, m.paid)), c.realLimit);
  const over = c.avgSpent - c.realLimit;
  const parts: { k: 'small' | 'medium' | 'big' | 'cuotas'; label: string }[] = [{ k: 'small', label: 'Small (< ₡5,000)' }, { k: 'medium', label: 'Medium' }, { k: 'big', label: 'Big (₡25,000+)' }, { k: 'cuotas', label: 'Tasa Cero cuotas' }];
  return (
    <Glass strong pad={14} className="ws-cards" role="region" aria-label="Your credit cards">
      <div className="ws-card-head"><b className="ws-name">💳 Your credit cards</b><InfoTip text="Real limit = what's left of your income after what you pay by debit or cash and what you save. That's what you can actually pay to the cards each month, whatever the card's own limit is. Above it, the difference stays on the card and piles up." /></div>
      <p className="ws-headline">
        {c.realLimit > 0 ? (over > 0
          ? <>You put <b className="money">{crc(c.avgSpent)}</b> a month on cards, but your income can only pay about <b className="money">{crc(c.realLimit)}</b>. The extra <b className="money" style={{ color: 'var(--expense)' }}>{crc(over)}</b> stacks up every month.</>
          : <>You put <b className="money">{crc(c.avgSpent)}</b> a month on cards, within the <b className="money">{crc(c.realLimit)}</b> your income can pay.</>)
          : <>You put <b className="money">{crc(c.avgSpent)}</b> a month on cards and paid <b className="money">{crc(c.avgPaid)}</b> back.</>}
        {' '}{Math.round(c.cardShare * 100)}% of everything you spend goes on a card.
      </p>
      <div className="ws-stack" role="img" aria-label={`Card spending per month: ${c.months.map((m) => `${MS[Number(m.month.slice(5)) - 1]} ${crc(m.spent)}, paid ${crc(m.paid)}`).join('; ')}`}>
        {c.realLimit > 0 && <span className="ws-limit" style={{ bottom: `calc(36px + (100% - 36px) * ${c.realLimit / max})` }}><em>real limit {crc(c.realLimit)}</em></span>}
        {c.months.map((m) => (
          <span key={m.month} className={`ws-col ${m.projected ? 'proj' : ''}`} title={`${MS[Number(m.month.slice(5)) - 1]}${m.projected ? ' (so far)' : ''}: spent ${crc(m.spent)} in ${m.count} buys (${m.smallCount} small) · paid ${crc(m.paid)} · ${m.stacked > 0 ? `+${crc(m.stacked)} more debt` : `${crc(-m.stacked)} paid down`}`}>
            <span className="ws-col-bars">
              <span className="ws-col-spent" style={{ height: `${(m.spent / max) * 100}%` }}>
                {parts.map((p) => m[p.k] > 0 && <i key={p.k} className={`seg-${p.k}`} style={{ flexGrow: m[p.k] }} />)}
              </span>
              <span className="ws-col-paid" style={{ height: `${(m.paid / max) * 100}%` }} />
            </span>
            <b className={`small ${m.stacked > 0 ? 'neg' : m.stacked < 0 ? 'pos' : 'faint'}`}>{m.stacked === 0 ? '—' : `${m.stacked > 0 ? '+' : '−'}${short(Math.abs(m.stacked))}`}</b>
            <em>{MS[Number(m.month.slice(5)) - 1]}</em>
          </span>
        ))}
      </div>
      <div className="ws-legend small">
        {parts.map((p) => <span key={p.k}><i className={`seg-${p.k}`} />{p.label}</span>)}
        <span><i className="paid" />Paid to cards</span>
        <span className="faint">Number under each month: how much the card debt grew (+) or went down (−)</span>
      </div>
      <div className="ws-cards-stats small">
        <span>Owed now <b className="money">{crc(c.owedNow)}</b></span>
        <span>Tasa Cero, next 3 months <b className="money">{crc(c.cuotasNext3)}</b></span>
        <span>Small buys <b>{c.smallPerMonth > 0 && c.smallPerMonth < 1 ? 'under 1' : Math.round(c.smallPerMonth)}/month</b> = <b className="money">{crc(c.smallSumPerMonth)}</b></span>
      </div>
    </Glass>
  );
}
const short = (n: number) => (n >= 100_000_000 ? `${(n / 100_000_000).toFixed(1)}M` : n >= 100_000 ? `${Math.round(n / 100_000)}k` : crc(n));

function AreaSelect({ value, onChange, label, customAreas, onNewArea, placeholder }: { value: string; onChange: (id: string) => void; label: string; customAreas: CustomArea[]; onNewArea: (a: CustomArea) => void; placeholder?: string }) {
  const l = useLedger();
  const cats = l.categories.filter((c) => !c.archived && ['Fixed', 'Living', 'Discretionary'].includes(c.group)).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <select className="input" aria-label={label} value={value} onChange={(e) => {
      const v = e.target.value;
      if (v === '__new') {
        const name = prompt('Name for the new area (e.g. "Store supplies", "Girlfriend")')?.trim();
        if (!name) return;
        const id = `custom:${normalize(name).replace(/ /g, '-')}`;
        if (!customAreas.some((x) => x.id === id)) onNewArea({ id, label: name, nature: 'flexible' });
        onChange(id); return;
      }
      onChange(v);
    }}>
      {placeholder && <option value="">{placeholder}</option>}
      {customAreas.length > 0 && <optgroup label="Your areas">{customAreas.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</optgroup>}
      <optgroup label="Your categories">{cats.map((c) => <option key={c.id} value={`cat:${c.id}`}>{c.name}</option>)}</optgroup>
      <optgroup label="Types of purchase">{AREAS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</optgroup>
      <option value="__new">+ New area…</option>
    </select>
  );
}

function KeywordPanel({ keywords, onChange, unclassified, customAreas, onNewArea }: { keywords: { keyword: string; areaId: string }[]; onChange: (k: { keyword: string; areaId: string }[]) => void; unclassified: { name: string; amount: number; count: number }[]; customAreas: CustomArea[]; onNewArea: (a: CustomArea) => void }) {
  const l = useLedger();
  const [kw, setKw] = useState('');
  const [area, setArea] = useState(AREAS[0]!.id);
  const [open, setOpen] = useState<string | null>(null);
  const add = (k: string, a: string) => { const n = normalize(k); if (!n || !a) return; onChange([...keywords.filter((x) => normalize(x.keyword) !== n), { keyword: k.trim(), areaId: a }]); };
  const labelOf = (id: string) => AREAS.find((a) => a.id === id)?.label ?? customAreas.find((a) => a.id === id)?.label ?? (id.startsWith('cat:') ? l.category.get(id.slice(4))?.name : undefined) ?? id;
  return (
    <Glass strong pad={14} className="ws-kw">
      <h2 className="card-h" style={{ margin: 0 }}>Keywords <InfoTip text="How purchases are sorted: the description is matched against these words (yours first, then the built-in list; the longest match wins). No match: the category decides. Send a shop to one of your categories, a type of purchase, or an area you create." /></h2>
      <form className="ws-kw-add" onSubmit={(e) => { e.preventDefault(); add(kw, area); setKw(''); }}>
        <input className="input" aria-label="Word or shop name" placeholder="Word or shop, e.g. Lulu" value={kw} onChange={(e) => setKw(e.target.value)} />
        <AreaSelect label="Send to" value={area} onChange={setArea} customAreas={customAreas} onNewArea={onNewArea} />
        <GlassBtn className="btn btn-primary btn-sm" disabled={!kw.trim()}><Plus size={14} /> Add</GlassBtn>
      </form>
      <div className="scroll-box fill" tabIndex={0} aria-label="Keyword lists" style={{ display: 'grid', gap: 10, alignContent: 'start' }}>
        {unclassified.length > 0 && (
          <div>
            <div className="label">Not recognised yet <span className="faint">(sorted by their category for now)</span></div>
            {unclassified.slice(0, 10).map((u) => (
              <div key={u.name} className="ws-un">
                <span style={{ flex: 1, minWidth: 0 }}>{u.name} <span className="small faint">{crc(u.amount)}/mo</span></span>
                <AreaSelect label={`Send ${u.name} to`} value="" placeholder="Send to…" onChange={(v) => { if (v) add(u.name, v); }} customAreas={customAreas} onNewArea={onNewArea} />
              </div>
            ))}
          </div>
        )}
        {keywords.length > 0 && (
          <div>
            <div className="label">Your words</div>
            <div className="ws-tags">{keywords.map((k) => <span key={k.keyword} className="ws-tag mine">{k.keyword} → {labelOf(k.areaId)}<button type="button" aria-label={`Remove ${k.keyword}`} onClick={() => onChange(keywords.filter((x) => x !== k))}><X size={12} /></button></span>)}</div>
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
