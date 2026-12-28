/**
 * Rules (v0.43): "when a movement looks like this, do that". Rules run top to bottom on statement
 * imports and bank alerts, and on past movements when you ask — always with a preview first.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useLedger } from '../../app/data';
import { usePref } from '../../app/prefs';
import { Glass, Pill, Segmented } from '../../design/components';
import { InfoTip } from '../../design/components/InfoTip';
import { PageHeader, Sheet, Toast } from '../../ui/Sheet';
import { newId, saveTransactions } from '../../db/repo';
import { ACTION_LABEL, badPattern, describeRule, NUM_OP_LABEL, previewRules, TEXT_OP_LABEL, TRIGGER_LABEL, type Action, type NumOp, type TextOp, type Trigger, type UserRule } from '../../domain/userRules';
import type { Transaction } from '../../domain/schemas';
import { parseAmountInput } from '../../lib/money';
import { Empty, Stat } from '../reports/kit';
import { CategorySelect, catLabel, TxLine } from './kit';

const KINDS: Transaction['kind'][] = ['expense', 'income', 'transfer', 'savings', 'debt_payment', 'debt_draw', 'adjustment'];
const KIND_NAME: Record<Transaction['kind'], string> = { expense: 'Spent', income: 'Got paid', transfer: 'Between accounts', savings: 'Saved', debt_payment: 'Debt payment', debt_draw: 'Borrowed', adjustment: 'Correction' };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const blank = (): UserRule => ({ id: newId(), name: '', active: true, match: 'all', triggers: [{ field: 'description', op: 'word', value: '' }], actions: [{ type: 'category', categoryId: '' }], stop: false, onImport: true, createdAt: Date.now() });
const newTrigger = (f: Trigger['field']): Trigger => f === 'description' || f === 'notes' ? { field: f, op: 'word', value: '' } : f === 'amount' ? { field: 'amount', op: 'gt', value: 0 } : f === 'weekday' ? { field: 'weekday', days: [0, 6] } : f === 'kind' ? { field: 'kind', value: 'expense' } : { field: f, value: '' } as Trigger;
const newAction = (t: Action['type']): Action => t === 'category' ? { type: t, categoryId: '' } : t === 'tag' ? { type: t, tag: '' } : t === 'rename' ? { type: t, description: '' } : t === 'note' ? { type: t, text: '' } : t === 'split' ? { type: t, lines: [{ categoryId: '', pct: 50 }, { categoryId: '', pct: 50 }] } : t === 'who' ? { type: t, who: 'shared' } : { type: t } as Action;

export default function Rules() {
  const l = useLedger();
  const [rules, setRules] = usePref('userRules');
  const [edit, setEdit] = useState<UserRule | null>(null);
  const [preview, setPreview] = useState<{ rules: UserRule[]; title: string } | null>(null);
  const [toast, setToast] = useState('');
  const names = { account: (id: string) => l.account.get(id)?.name ?? '?', category: (id: string) => l.category.get(id)?.name ?? '?' };
  const hits = useMemo(() => new Map(rules.map((r) => [r.id, previewRules(l.transactions, [{ ...r, active: true }]).length])), [rules, l.transactions]);

  const save = async (r: UserRule) => { await setRules(rules.some((x) => x.id === r.id) ? rules.map((x) => (x.id === r.id ? r : x)) : [...rules, r]); setEdit(null); };
  const move = (i: number, d: -1 | 1) => { const next = [...rules]; const [x] = next.splice(i, 1); next.splice(i + d, 0, x!); void setRules(next); };

  return (
    <div className="fit">
      <PageHeader title="Rules" sub="When a movement looks like this, do that. Rules run top to bottom on imports and bank alerts, and on past movements when you ask.">
        <Link className="btn btn-sm" to="/review-queue">← To review</Link>
        <button className="btn btn-sm" onClick={() => setPreview({ rules, title: 'Run every rule on past movements' })} disabled={!rules.some((r) => r.active)}>Run on past…</button>
        <button className="btn btn-sm btn-primary" onClick={() => setEdit(blank())}><Plus size={14} /> New rule</button>
      </PageHeader>
      <div className="scroll-box fill" tabIndex={0} aria-label="Rules">
        <div className="rq-page dq-page">
          <Glass strong pad={16} className="rep-card">
            <div className="rq-stats">
              <Stat label="Rules" value={rules.length} note={`${rules.filter((r) => r.active).length} on`} />
              <Stat label="Run on imports" value={rules.filter((r) => r.active && r.onImport).length} note="Statements and bank alerts" />
              <Stat label="Would change now" value={previewRules(l.transactions, rules).length} note="Past movements" />
              <Stat label="Stop rules" value={rules.filter((r) => r.stop).length} note="Halt the rules below" />
            </div>
          </Glass>
          <Glass strong pad={16} className="rep-card">
            <div className="rep-head"><h2 className="card-h">Your rules, in order <InfoTip text="A movement goes through the rules from top to bottom. Each rule sees what the ones above it changed. A rule set to stop keeps the rules below it from running on that movement." /></h2></div>
            {!rules.length ? <Empty>No rules yet. Make one here, or tap “Make a rule” after fixing a category in To review.</Empty> : (
              <ol className="dq-rules">
                {rules.map((r, i) => (
                  <li key={r.id} className={r.active ? '' : 'off'}>
                    <span className="dq-num">{i + 1}</span>
                    <div className="dq-rule-main">
                      <div className="dq-rule-top"><b>{r.name || 'Untitled rule'}</b>{!r.active && <Pill tone="neutral">off</Pill>}{r.stop && <Pill tone="debt">stop</Pill>}{r.onImport && <Pill tone="savings">on import</Pill>}</div>
                      <div className="small faint">{describeRule(r, names)}</div>
                      <div className="small">{hits.get(r.id) ? <button className="btn-link" onClick={() => setPreview({ rules: [{ ...r, active: true }], title: `Run “${r.name || 'this rule'}” on past movements` })}>Would change {hits.get(r.id)} past movement{hits.get(r.id) === 1 ? '' : 's'} →</button> : <span className="faint">Nothing in the past to change</span>}</div>
                    </div>
                    <span className="dq-rule-ctl">
                      <label className="dq-switch"><input type="checkbox" checked={r.active} onChange={(e) => void setRules(rules.map((x) => (x.id === r.id ? { ...x, active: e.target.checked } : x)))} aria-label={`${r.name} on`} /></label>
                      <button className="icon-btn" disabled={i === 0} aria-label="Move up" onClick={() => move(i, -1)}><ArrowUp size={15} /></button>
                      <button className="icon-btn" disabled={i === rules.length - 1} aria-label="Move down" onClick={() => move(i, 1)}><ArrowDown size={15} /></button>
                      <button className="icon-btn" aria-label={`Edit ${r.name}`} onClick={() => setEdit(r)}><Pencil size={15} /></button>
                      <button className="icon-btn" aria-label={`Delete ${r.name}`} onClick={() => { if (confirm(`Delete the rule “${r.name}”? Movements it already changed stay as they are.`)) void setRules(rules.filter((x) => x.id !== r.id)); }}><Trash2 size={15} /></button>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </Glass>
        </div>
      </div>
      {edit && <Editor rule={edit} onClose={() => setEdit(null)} onSave={save} />}
      {preview && <Preview rules={preview.rules} title={preview.title} onClose={() => setPreview(null)} onDone={(n) => { setPreview(null); setToast(`${n} movement${n === 1 ? '' : 's'} updated.`); }} />}
      {toast && <Toast message={toast} onDone={() => setToast('')} />}
    </div>
  );
}

/** The split lines' percentages added up (they must make 100). */
const splitSum = (lines: { pct: number }[]) => Math.round(lines.reduce((s, x) => s + x.pct, 0) * 100) / 100;

function Editor({ rule, onClose, onSave }: { rule: UserRule; onClose: () => void; onSave: (r: UserRule) => void }) {
  const l = useLedger();
  const [r, setR] = useState<UserRule>(rule);
  const set = (p: Partial<UserRule>) => setR({ ...r, ...p });
  const setT = (i: number, t: Trigger) => set({ triggers: r.triggers.map((x, j) => (j === i ? t : x)) });
  const setA = (i: number, a: Action) => set({ actions: r.actions.map((x, j) => (j === i ? a : x)) });
  const sample = useMemo(() => previewRules(l.transactions, [{ ...r, active: true }]), [r, l.transactions]);
  const problems = [
    ...r.triggers.flatMap((t) => (t.field === 'description' || t.field === 'notes') ? (!t.value.trim() ? ['A text trigger is empty'] : t.op === 'regex' && badPattern(t.value) ? [`Pattern: ${badPattern(t.value)}`] : []) : t.field === 'account' && !t.value ? ['Choose an account'] : t.field === 'weekday' && !t.days.length ? ['Pick at least one day'] : []),
    ...r.actions.flatMap((a) => a.type === 'category' && !a.categoryId ? ['Choose a category'] : a.type === 'tag' && !a.tag.trim() ? ['The tag is empty'] : a.type === 'rename' && !a.description.trim() ? ['The new name is empty'] : a.type === 'split' && a.lines.some((x) => !x.categoryId || x.pct <= 0) ? ['Each split line needs a category and a %'] : a.type === 'split' && splitSum(a.lines) !== 100 ? [`The split adds up to ${splitSum(a.lines)}%, not 100%`] : []),
    ...(!r.triggers.length ? ['Add at least one trigger'] : []), ...(!r.actions.length ? ['Add at least one action'] : []),
  ];
  const accounts = l.accounts.filter((a) => !a.archived);

  return (
    <Sheet open onClose={onClose} title={rule.name ? 'Edit rule' : 'New rule'} wide footer={<>
      <span className="small faint" style={{ marginRight: 'auto' }}>{problems[0] ?? `Matches ${sample.length} past movement${sample.length === 1 ? '' : 's'} it would change.`}</span>
      <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" disabled={!!problems.length} onClick={() => onSave({ ...r, name: r.name.trim() || describeRule(r, { account: (id) => l.account.get(id)?.name ?? '?', category: (id) => l.category.get(id)?.name ?? '?' }).slice(5, 60) })}>Save rule</button>
    </>}>
      <div className="dq-editor">
        <div className="field"><label className="field-label" htmlFor="ru-name">Name</label><input id="ru-name" className="input" value={r.name} placeholder="e.g. Delivery apps" onChange={(e) => set({ name: e.target.value })} /></div>

        <div className="dq-block">
          <div className="dq-block-head"><b>When</b><Segmented label="Match" value={r.match} onChange={(v) => set({ match: v })} options={[{ value: 'all', label: 'all of these' }, { value: 'any', label: 'any of these' }]} /></div>
          {r.triggers.map((t, i) => (
            <div key={i} className="dq-cond">
              <select className="input" aria-label="Trigger" value={t.field} onChange={(e) => setT(i, newTrigger(e.target.value as Trigger['field']))}>
                {(Object.keys(TRIGGER_LABEL) as Trigger['field'][]).map((f) => <option key={f} value={f}>{TRIGGER_LABEL[f]}</option>)}
              </select>
              {(t.field === 'description' || t.field === 'notes') && <>
                <select className="input" aria-label="How" value={t.op} onChange={(e) => setT(i, { ...t, op: e.target.value as TextOp })}>{(Object.keys(TEXT_OP_LABEL) as TextOp[]).map((o) => <option key={o} value={o}>{TEXT_OP_LABEL[o]}</option>)}</select>
                <input className="input" aria-label="Text" value={t.value} placeholder={t.op === 'regex' ? 'uber|didi' : 'uber'} onChange={(e) => setT(i, { ...t, value: e.target.value })} />
              </>}
              {t.field === 'amount' && <>
                <select className="input" aria-label="How" value={t.op} onChange={(e) => setT(i, { ...t, op: e.target.value as NumOp })}>{(Object.keys(NUM_OP_LABEL) as NumOp[]).map((o) => <option key={o} value={o}>{NUM_OP_LABEL[o]}</option>)}</select>
                <input className="input" aria-label="Amount" inputMode="decimal" placeholder="₡" defaultValue={t.value ? t.value / 100 : ''} onChange={(e) => setT(i, { ...t, value: parseAmountInput(e.target.value, 'CRC') ?? 0 })} />
                {t.op === 'between' && <input className="input" aria-label="And" inputMode="decimal" placeholder="and ₡" defaultValue={t.value2 ? t.value2 / 100 : ''} onChange={(e) => setT(i, { ...t, value2: parseAmountInput(e.target.value, 'CRC') ?? 0 })} />}
              </>}
              {t.field === 'account' && <select className="input" aria-label="Account" value={t.value} onChange={(e) => setT(i, { ...t, value: e.target.value })}><option value="">Account…</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
              {t.field === 'kind' && <select className="input" aria-label="Type" value={t.value} onChange={(e) => setT(i, { ...t, value: e.target.value as Transaction['kind'] })}>{KINDS.map((k) => <option key={k} value={k}>{KIND_NAME[k]}</option>)}</select>}
              {t.field === 'category' && <CategorySelect categories={l.categories} label="Category" placeholder="Has no category" value={t.value} onChange={(v) => setT(i, { ...t, value: v })} />}
              {t.field === 'tag' && <input className="input" aria-label="Tag" value={t.value} onChange={(e) => setT(i, { ...t, value: e.target.value.trim() })} />}
              {t.field === 'weekday' && <span className="dq-days">{DAYS.map((d, k) => <button key={d} type="button" className={`rq-step ${t.days.includes(k) ? 'on' : ''}`} onClick={() => setT(i, { ...t, days: t.days.includes(k) ? t.days.filter((x) => x !== k) : [...t.days, k].sort() })}>{d}</button>)}</span>}
              <button className="icon-btn" aria-label="Remove trigger" onClick={() => set({ triggers: r.triggers.filter((_, j) => j !== i) })}><X size={15} /></button>
            </div>
          ))}
          <button className="btn btn-ghost btn-sm" onClick={() => set({ triggers: [...r.triggers, newTrigger('amount')] })}><Plus size={14} /> Add a trigger</button>
        </div>

        <div className="dq-block">
          <div className="dq-block-head"><b>Then</b></div>
          {r.actions.map((a, i) => (
            <div key={i} className="dq-cond">
              <select className="input" aria-label="Action" value={a.type} onChange={(e) => setA(i, newAction(e.target.value as Action['type']))}>
                {(Object.keys(ACTION_LABEL) as Action['type'][]).map((t) => <option key={t} value={t}>{ACTION_LABEL[t]}</option>)}
              </select>
              {a.type === 'category' && <CategorySelect categories={l.categories} label="Category" value={a.categoryId} onChange={(v) => setA(i, { ...a, categoryId: v })} />}
              {a.type === 'tag' && <input className="input" aria-label="Tag" value={a.tag} placeholder="delivery" onChange={(e) => setA(i, { ...a, tag: e.target.value.trim() })} />}
              {a.type === 'rename' && <input className="input" aria-label="New name" value={a.description} placeholder="Uber Eats" onChange={(e) => setA(i, { ...a, description: e.target.value })} />}
              {a.type === 'note' && <input className="input" aria-label="Note" value={a.text} onChange={(e) => setA(i, { ...a, text: e.target.value })} />}
              {a.type === 'split' && <span className="dq-split">
                {a.lines.map((ln, k) => <span key={k} className="dq-split-line">
                  <input className="input" aria-label="Percent" type="number" min={1} max={100} value={ln.pct} onChange={(e) => setA(i, { ...a, lines: a.lines.map((x, j) => (j === k ? { ...x, pct: Number(e.target.value) || 0 } : x)) })} /><span className="faint">%</span>
                  <CategorySelect categories={l.categories} groups={['Fixed', 'Living', 'Discretionary']} label="Split category" value={ln.categoryId} onChange={(v) => setA(i, { ...a, lines: a.lines.map((x, j) => (j === k ? { ...x, categoryId: v } : x)) })} />
                </span>)}
                <button className="btn btn-ghost btn-sm" onClick={() => setA(i, { ...a, lines: [...a.lines, { categoryId: '', pct: 10 }] })}><Plus size={13} /> Line</button>
                {splitSum(a.lines) !== 100 && <span role="alert" className="small" style={{ color: 'var(--expense)' }}>Adds up to {splitSum(a.lines)}%; make the lines add up to 100%.</span>}
              </span>}
              {a.type === 'who' && <select className="input" aria-label="Who" value={a.who} onChange={(e) => setA(i, { ...a, who: e.target.value as 'mine' | 'hers' | 'shared' })}><option value="mine">You</option><option value="hers">Partner</option><option value="shared">Shared</option></select>}
              {(a.type === 'unneeded' || a.type === 'reviewed') && <span className="small faint">{a.type === 'unneeded' ? 'Counts in Weak spots as something you didn’t need.' : 'Takes it off To review.'}</span>}
              <button className="icon-btn" aria-label="Remove action" onClick={() => set({ actions: r.actions.filter((_, j) => j !== i) })}><X size={15} /></button>
            </div>
          ))}
          <button className="btn btn-ghost btn-sm" onClick={() => set({ actions: [...r.actions, newAction('tag')] })}><Plus size={14} /> Add an action</button>
        </div>

        <div className="dq-opts">
          <label><input type="checkbox" checked={r.onImport} onChange={(e) => set({ onImport: e.target.checked })} /> Run on statement imports and bank alerts</label>
          <label><input type="checkbox" checked={r.stop} onChange={(e) => set({ stop: e.target.checked })} /> Stop: don't run the rules below on what this matches</label>
          <label><input type="checkbox" checked={r.active} onChange={(e) => set({ active: e.target.checked })} /> On</label>
        </div>

        <div className="dq-block">
          <div className="dq-block-head"><b>Past movements it would change</b><span className="small faint">{sample.length}</span></div>
          {!sample.length ? <p className="small faint" style={{ margin: 0 }}>None right now.</p> : <div className="dq-list compact">{sample.slice(0, 6).map((c) => <TxLine key={c.before.id} l={l} t={c.after} sub={<span className="faint">was {catLabel(l, c.before)}</span>} />)}</div>}
        </div>
      </div>
    </Sheet>
  );
}

function Preview({ rules, title, onClose, onDone }: { rules: UserRule[]; title: string; onClose: () => void; onDone: (n: number) => void }) {
  const l = useLedger();
  const changes = useMemo(() => previewRules(l.transactions, rules), [l.transactions, rules]);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [limit, setLimit] = useState(60);
  const chosen = changes.filter((c) => !skip.has(c.before.id));
  const what = (c: (typeof changes)[number]) => {
    const parts: string[] = [];
    if (catLabel(l, c.before) !== catLabel(l, c.after)) parts.push(`${catLabel(l, c.before)} → ${catLabel(l, c.after)}`);
    if (c.before.description !== c.after.description) parts.push(`renamed from “${c.before.description}”`);
    const added = c.after.tags.filter((t) => !c.before.tags.includes(t));
    if (added.length) parts.push(`+ ${added.join(', ')}`);
    if (c.before.notes !== c.after.notes) parts.push('note added');
    if (c.before.reviewed === false && c.after.reviewed) parts.push('reviewed');
    if (c.before.who !== c.after.who) parts.push(`who → ${c.after.who}`);
    return parts.join(' · ') || 'updated';
  };
  return (
    <Sheet open onClose={onClose} title={title} wide caption={`${changes.length} movement${changes.length === 1 ? '' : 's'} would change. Untick any to leave them as they are. Every change can be undone one by one.`} footer={<>
      <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" disabled={!chosen.length || busy} onClick={async () => { setBusy(true); const n = await saveTransactions(chosen.map((c) => c.after)); onDone(n); }}>Apply to {chosen.length}</button>
    </>}>
      {!changes.length ? <Empty>Nothing to change: your past movements already follow these rules.</Empty> : (
        <div className="dq-list">
          {changes.slice(0, limit).map((c) => (
            <TxLine key={c.before.id} l={l} t={c.after} sub={<span>{what(c)}</span>}
              lead={<input type="checkbox" aria-label={`Change ${c.before.description}`} checked={!skip.has(c.before.id)} onChange={(e) => { const s = new Set(skip); if (e.target.checked) s.delete(c.before.id); else s.add(c.before.id); setSkip(s); }} />} />
          ))}
          {changes.length > limit && <button className="btn btn-ghost btn-sm" onClick={() => setLimit(limit + 200)}>Show more ({changes.length - limit})</button>}
        </div>
      )}
    </Sheet>
  );
}
