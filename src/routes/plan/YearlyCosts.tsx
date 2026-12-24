/**
 * Plan → Yearly costs: what comes once or a few times a year (marchamo, RTV, insurance, school, yearly
 * subscriptions, property tax, domains). Found in your history and in yearly recurring items, plus your own.
 * A 12-month strip of when each falls due, the total per year, and the 1/12 plan: what to set aside each
 * month, what should be saved by now for each cost, what its fund holds, and what's due soon and not covered.
 * Math in domain/yearlycosts.ts; your list lives in the `yearlyCosts` preference.
 */
import { useMemo, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { useLedger } from '../../app/data';
import { usePref } from '../../app/prefs';
import { Glass, Pill } from '../../design/components';
import { InfoTip } from '../../design/components/InfoTip';
import { GlassBtn } from '../../design/liquid';
import { PageHeader, Sheet, Toast } from '../../ui/Sheet';
import { newId } from '../../db/repo';
import { detectFromHistory, detectFromRecurring, mergeCosts, MONTHS_SHORT, monthsText, perYear, yearPlan, type DueRow, type YearlyCost } from '../../domain/yearlycosts';
import { formatMoney, parseAmountInput } from '../../lib/money';
import { formatDateCR, todayISO } from '../../lib/dates';
import { Stat } from '../reports/kit';
import './plan-extra.css';

const crc = (n: number) => formatMoney(Math.round(n), 'CRC', { decimals: 0 });
const KEEP_TYPES = new Set(['savings', 'goal_savings', 'checking', 'cash']);
const SOURCE_LABEL: Record<YearlyCost['source'], string> = { mine: 'Yours', history: 'Found in history', recurring: 'Recurring item' };

export default function YearlyCosts() {
  const l = useLedger();
  const today = todayISO();
  const [pref, setPref] = usePref('yearlyCosts');
  const [edit, setEdit] = useState<YearlyCost | 'new' | null>(null);
  const [toast, setToast] = useState<{ msg: string; undo?: () => void } | null>(null);

  const found = useMemo(() => [...detectFromRecurring(l.recurring), ...detectFromHistory(l.transactions, l.categories, today)], [l.recurring, l.transactions, l.categories, today]);
  const costs = useMemo(() => mergeCosts(pref, found), [pref, found]);
  const fundBalance = (f: string) => { const [a, p] = f.split('|'); return p ? l.balances.get(a!)?.pots.get(p) ?? 0 : l.balances.get(a!)?.total ?? 0; };
  const plan = useMemo(() => yearPlan(costs, today, fundBalance), [costs, today, l.balances]); // eslint-disable-line react-hooks/exhaustive-deps
  const funds = useMemo(() => l.accounts.filter((a) => !a.archived && a.currency === 'CRC' && KEEP_TYPES.has(a.type)).flatMap((a) => [
    ...(a.type === 'savings' || a.type === 'goal_savings' ? [{ key: a.id, label: a.name }] : []),
    ...l.pots.filter((p) => p.accountId === a.id && !p.archived).map((p) => ({ key: `${a.id}|${p.id}`, label: `${a.name} · ${p.name}` })),
  ]), [l.accounts, l.pots]);
  const fundName = (f?: string) => funds.find((x) => x.key === f)?.label;
  const maxMonth = Math.max(1, ...plan.strip.map((s) => s.total));
  const linkedShould = plan.next.filter((r) => r.cost.fund).reduce((s, r) => s + r.shouldHave, 0);

  async function save(c: YearlyCost) {
    const before = pref;
    const prev = edit && edit !== 'new' ? edit : null;
    const hidden = prev && prev.source !== 'mine' ? [...new Set([...pref.hidden, prev.id])] : pref.hidden;
    const item: YearlyCost = { ...c, source: 'mine', id: c.id || newId(), lastPaid: undefined };
    await setPref({ items: [...pref.items.filter((x) => x.id !== item.id), item], hidden });
    setEdit(null);
    setToast({ msg: `Saved ${item.name}`, undo: () => void setPref(before) });
  }
  async function remove(c: YearlyCost) {
    const before = pref;
    await setPref(c.source === 'mine' ? { ...pref, items: pref.items.filter((x) => x.id !== c.id) } : { ...pref, hidden: [...new Set([...pref.hidden, c.id])] });
    setEdit(null);
    setToast({ msg: `Removed ${c.name}`, undo: () => void setPref(before) });
  }

  return (
    <div className="fit">
      <PageHeader title="Yearly costs" sub="Marchamo, RTV, insurance, school, yearly subscriptions: put a twelfth aside each month and none of them is a surprise.">
        <GlassBtn className="btn btn-primary" onClick={() => setEdit('new')}>+ Yearly cost</GlassBtn>
      </PageHeader>
      <div className="scroll-box fill" tabIndex={0} aria-label="Yearly costs">
        <div className="rq-page">
          <Glass strong pad={16} className="rep-card">
            <div className="rq-stats">
              <Stat label="Per year" value={crc(plan.total)} note={`${costs.length} cost${costs.length === 1 ? '' : 's'}`} />
              <Stat label="Set aside each month" value={crc(plan.monthly)} note="A twelfth of the year" tone="rgb(var(--win))" />
              <Stat label="Should be saved by now" value={crc(plan.shouldHave)} note={<>For the next payment of each <InfoTip text="With the 1/12 plan, each cost gets a twelfth of its yearly amount every month. A cost due in 3 months should have 9/12 of its amount set aside now; one due this month, all of it. Paid twice a year, each payment gets a sixth a month." /></>} />
              <Stat label="Funds hold" value={crc(plan.held)} note={linkedShould ? `${crc(Math.max(0, linkedShould - plan.held))} behind the plan` : 'Link a fund to a cost to track it'} tone={linkedShould > plan.held ? 'rgb(var(--amber))' : undefined} />
            </div>
          </Glass>

          <Glass strong pad={16} className="rep-card">
            <h2 className="card-h" style={{ margin: 0 }}>The next 12 months</h2>
            <div className="yc-strip" role="list" aria-label="When each cost falls due">
              {plan.strip.map((s) => (
                <div key={s.month} role="listitem" className={`yc-month ${s.total ? '' : 'empty'}`} aria-label={`${MONTHS_SHORT[Number(s.month.slice(5)) - 1]} ${s.month.slice(0, 4)}: ${s.total ? crc(s.total) : 'nothing due'}`}>
                  <span className="yc-mname">{MONTHS_SHORT[Number(s.month.slice(5)) - 1]}<span className="faint"> {s.month.slice(2, 4)}</span></span>
                  <span className="yc-bar" aria-hidden><i style={{ height: `${(s.total / maxMonth) * 100}%` }} /></span>
                  <b className="money small">{s.total ? crc(s.total) : '—'}</b>
                  <span className="yc-items">{s.items.map((it) => <span key={it.name + it.date} title={`${it.name}: ${crc(it.amount)} on ${formatDateCR(it.date)}`}>{it.name}</span>)}</span>
                </div>
              ))}
            </div>
          </Glass>

          <div className="yc-two">
            <Glass strong pad={16} className="rep-card">
              <div className="rep-head"><h2 className="card-h">Every cost, next due first</h2><span className="small faint">Saved by now vs what its fund holds</span></div>
              {!costs.length ? <p className="small muted" style={{ margin: 0 }}>Nothing found in your history yet. Add the marchamo, RTV, insurance or anything else you pay once a year.</p> : (
                <div className="yc-rows" role="table" aria-label="Yearly costs">
                  <div className="yc-row yc-headrow" role="row"><span role="columnheader">Cost</span><span role="columnheader">When</span><span role="columnheader" className="r">Each time</span><span role="columnheader" className="r">Saved by now</span><span role="columnheader" className="r">Fund holds</span><span role="columnheader" /></div>
                  {plan.next.map((r) => <CostRow key={r.cost.id} r={r} fund={fundName(r.cost.fund)} onEdit={() => setEdit(r.cost)} onRemove={() => void remove(r.cost)} />)}
                </div>
              )}
            </Glass>
            <Glass strong pad={16} className="rep-card yc-side">
              <h2 className="card-h" style={{ margin: 0 }}>Due in the next 60 days</h2>
              {!plan.warnings.length ? <p className="small muted" style={{ margin: 0 }}>{plan.next.some((r) => r.days <= 60) ? 'Everything due soon is covered by its fund.' : 'Nothing due in the next 60 days.'}</p> : (
                <ul className="rq-list">{plan.warnings.map((w) => (
                  <li key={w.cost.id} className="yc-warn"><span className="sw" aria-hidden /><span><b>{w.cost.name}</b> <span className="small faint">{formatDateCR(w.date)} · in {w.days} day{w.days === 1 ? '' : 's'}</span><br />
                    <span className="small">{w.noFund ? <>No fund linked: {crc(w.amount)} to find.</> : <>{crc(w.short)} short of {crc(w.amount)}.</>}</span></span>
                    <GlassBtn className="btn btn-sm btn-ghost" onClick={() => setEdit(w.cost)}>{w.noFund ? 'Link a fund' : 'Edit'}</GlassBtn></li>))}</ul>
              )}
              <details className="yc-how">
                <summary className="small">How this is worked out</summary>
                <ul className="small muted">
                  <li><b>Found in history:</b> the same description (or a category like Marchamo, Seguro, Matrícula) paid again 11 to 13 months later, at most 4 times a year. The amount is the usual one of the last payments.</li>
                  <li><b>Recurring items</b> with a yearly schedule are listed too.</li>
                  <li><b>A fund</b> linked to several costs pays the soonest one first.</li>
                  <li>Removing a found cost hides it; editing one makes it yours.</li>
                </ul>
              </details>
            </Glass>
          </div>
        </div>
      </div>
      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit === 'new' ? 'New yearly cost' : edit ? `Edit ${edit.name}` : ''}>
        {edit && <CostForm cost={edit === 'new' ? null : edit} funds={funds} onSave={(c) => void save(c)} onRemove={edit !== 'new' ? () => void remove(edit) : undefined} />}
      </Sheet>
      {toast && <Toast message={toast.msg} action={toast.undo ? 'Undo' : undefined} onAction={() => toast.undo?.()} onDone={() => setToast(null)} />}
    </div>
  );
}

function CostRow({ r, fund, onEdit, onRemove }: { r: DueRow; fund?: string; onEdit: () => void; onRemove: () => void }) {
  const c = r.cost;
  const ok = r.covered >= r.shouldHave;
  return (
    <div className="yc-row" role="row">
      <span role="cell" className="yc-name"><b>{c.name}</b><span className="small faint">{SOURCE_LABEL[c.source]}{c.months.length > 1 ? ` · ${c.months.length}× a year, ${crc(perYear(c))}` : ''}</span></span>
      <span role="cell" className="small"><span>{monthsText(c.months)}</span><br /><span className="faint">next {formatDateCR(r.date)}</span></span>
      <span role="cell" className="r money">{crc(c.amount)}</span>
      <span role="cell" className="r money">{crc(r.shouldHave)}</span>
      <span role="cell" className="r">{c.fund ? <><span className="money">{crc(r.covered)}</span><br /><span className="small faint" title={fund}>{ok ? <Pill tone="income">on track</Pill> : <Pill tone="debt">{crc(r.shouldHave - r.covered)} behind</Pill>}</span></> : <span className="small faint">no fund</span>}</span>
      <span role="cell" className="yc-act">
        <button className="icon-btn" aria-label={`Edit ${c.name}`} title="Edit" onClick={onEdit}><Pencil size={15} /></button>
        <button className="icon-btn" aria-label={`Remove ${c.name}`} title="Remove" onClick={onRemove}><Trash2 size={15} /></button>
      </span>
    </div>
  );
}

function CostForm({ cost, funds, onSave, onRemove }: { cost: YearlyCost | null; funds: { key: string; label: string }[]; onSave: (c: YearlyCost) => void; onRemove?: () => void }) {
  const [name, setName] = useState(cost?.name ?? '');
  const [raw, setRaw] = useState(cost ? String(Math.round(cost.amount / 100)) : '');
  const [months, setMonths] = useState<number[]>(cost?.months ?? []);
  const [day, setDay] = useState(String(cost?.day ?? 1));
  const [fund, setFund] = useState(cost?.fund ?? '');
  const [note, setNote] = useState(cost?.note ?? '');
  const [err, setErr] = useState('');
  const toggle = (m: number) => setMonths((ms) => (ms.includes(m) ? ms.filter((x) => x !== m) : [...ms, m].sort((a, b) => a - b)));
  function submit() {
    const amount = parseAmountInput(raw, 'CRC');
    const d = Number(day);
    if (!name.trim()) return setErr('Give it a name');
    if (!amount) return setErr('Enter what it costs each time');
    if (!months.length) return setErr('Pick the month (or months) it falls due');
    if (!Number.isInteger(d) || d < 1 || d > 31) return setErr('The day is 1 to 31');
    onSave({ id: cost?.source === 'mine' ? cost.id : '', name: name.trim(), amount, months, day: d, fund: fund || undefined, note: note.trim() || undefined, source: 'mine', categoryId: cost?.categoryId });
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); submit(); }} style={{ display: 'grid', gap: 12 }}>
      {cost && cost.source !== 'mine' && <p className="small muted" style={{ margin: 0 }}>{SOURCE_LABEL[cost.source]}{cost.lastPaid ? `, last paid ${formatDateCR(cost.lastPaid)}` : ''}. Saving it makes it yours: it stays even if the history changes.</p>}
      <div className="field"><label htmlFor="yc-n">What is it</label><input id="yc-n" data-autofocus className="input" placeholder="Marchamo, RTV, insurance…" value={name} onChange={(e) => setName(e.target.value)} /></div>
      <div className="grid2">
        <div className="field"><label htmlFor="yc-a">Each time</label><input id="yc-a" className="input input-amount" inputMode="decimal" placeholder="180k" value={raw} onChange={(e) => setRaw(e.target.value)} /></div>
        <div className="field"><label htmlFor="yc-d">Day of the month</label><input id="yc-d" className="input" inputMode="numeric" value={day} onChange={(e) => setDay(e.target.value)} /></div>
      </div>
      <fieldset className="yc-months"><legend className="small">Falls due in</legend>
        {MONTHS_SHORT.map((m, i) => <button key={m} type="button" className={`chip ${months.includes(i + 1) ? 'on' : ''}`} aria-pressed={months.includes(i + 1)} onClick={() => toggle(i + 1)}>{m}</button>)}
      </fieldset>
      <div className="field"><label htmlFor="yc-f">Its money is kept in <span className="faint" style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500 }}>(optional)</span> <InfoTip text="A fund (or savings account) where you put the monthly twelfth. The page then compares what it holds with what should be saved by now." /></label>
        <select id="yc-f" className="input" value={fund} onChange={(e) => setFund(e.target.value)}><option value="">No fund</option>{funds.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</select></div>
      <div className="field"><label htmlFor="yc-note">Note <span className="faint" style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500 }}>(optional)</span></label><input id="yc-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} /></div>
      {err && <p className="small" role="alert" style={{ color: 'var(--expense)', margin: 0 }}>{err}</p>}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        {onRemove && <GlassBtn type="button" className="btn btn-ghost" style={{ marginRight: 'auto' }} onClick={onRemove}>Remove</GlassBtn>}
        <GlassBtn type="submit" className="btn btn-primary">{cost ? 'Save' : 'Add'}</GlassBtn>
      </div>
    </form>
  );
}
