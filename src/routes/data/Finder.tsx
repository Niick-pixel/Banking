/**
 * Find & edit (v0.43): search every movement by text, account, category, type, dates, amount, tags and
 * flags; save a search by name; then change many at once — category, tag, reviewed, "didn't need it",
 * or delete. Every change is audited and can be undone.
 */
import { useMemo, useState } from 'react';
import { Bookmark, Trash2, X } from 'lucide-react';
import { useLedger } from '../../app/data';
import { usePref } from '../../app/prefs';
import { Glass } from '../../design/components';
import { ChipGroup } from '../../design/components/ChipGroup';
import { PageHeader, Toast } from '../../ui/Sheet';
import { deleteTransactions, newId, saveTransactions } from '../../db/repo';
import { EMPTY_FILTER, FLAG_LABEL, findTxs, isEmptyFilter, type Filter, type Flag } from '../../domain/finder';
import { applyAction, type Action } from '../../domain/userRules';
import type { Transaction } from '../../domain/schemas';
import { formatMoney, parseAmountInput } from '../../lib/money';
import { Empty, Stat } from '../reports/kit';
import { amountOf, CategorySelect, signOf, TxLine } from './kit';

const KINDS: { value: Transaction['kind']; label: string }[] = [
  { value: 'expense', label: 'Spent' }, { value: 'income', label: 'Got paid' }, { value: 'transfer', label: 'Between accounts' }, { value: 'savings', label: 'Saved' }, { value: 'debt_payment', label: 'Debt payment' }, { value: 'adjustment', label: 'Correction' },
];
const FLAGS = (Object.keys(FLAG_LABEL) as Flag[]).map((f) => ({ value: f, label: FLAG_LABEL[f] }));

export default function Finder() {
  const l = useLedger();
  const [saved, setSaved] = usePref('savedFilters');
  const [f, setF] = useState<Filter>(EMPTY_FILTER);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [limit, setLimit] = useState(100);
  const [name, setName] = useState('');
  const [bulkCat, setBulkCat] = useState('');
  const [bulkTag, setBulkTag] = useState('');
  const [toast, setToast] = useState('');
  const set = (p: Partial<Filter>) => { setF({ ...f, ...p }); setSel(new Set()); setLimit(100); };
  const catName = (id: string) => l.category.get(id)?.name ?? '';
  const res = useMemo(() => (isEmptyFilter(f) ? [] : findTxs(l.transactions, f, catName)), [l.transactions, f]); // eslint-disable-line react-hooks/exhaustive-deps
  const picked = res.filter((t) => sel.has(t.id));
  const net = res.reduce((s, t) => s + signOf(t) * l.toCRC(amountOf(t), t.currency), 0);
  const allOn = res.length > 0 && res.slice(0, limit).every((t) => sel.has(t.id));
  const tags = useMemo(() => [...new Set(l.transactions.flatMap((t) => t.tags))].sort(), [l.transactions]);

  async function bulk(a: Action, label: string) {
    const changed = picked.map((t) => applyAction(a.type === 'reviewed' ? { ...t, reviewed: t.reviewed ?? false } : t, a)).filter((t, i) => JSON.stringify(t) !== JSON.stringify(picked[i]));
    const n = await saveTransactions(a.type === 'reviewed' ? changed.map((t) => ({ ...t, reviewed: true })) : changed);
    setToast(`${label}: ${n} movement${n === 1 ? '' : 's'} changed.`);
  }
  async function remove() {
    if (!confirm(`Delete ${picked.length} movement${picked.length === 1 ? '' : 's'}? Balances and reports change right away.`)) return;
    const n = await deleteTransactions(picked.map((t) => t.id));
    setSel(new Set()); setToast(`${n} deleted.`);
  }

  return (
    <div className="fit">
      <PageHeader title="Find & edit" sub="Search every movement, save the search, and change many at once." />
      <div className="scroll-box fill" tabIndex={0} aria-label="Find and edit">
        <div className="rq-page dq-page">
          <Glass strong pad={16} className="rep-card">
            {saved.length > 0 && <div className="dq-saved">
              {saved.map((s) => <span key={s.id} className="dq-chip"><button className="rq-step" onClick={() => { set(s.filter); setName(s.name); }}><Bookmark size={12} /> {s.name}</button><button className="icon-btn" aria-label={`Remove ${s.name}`} onClick={() => void setSaved(saved.filter((x) => x.id !== s.id))}><X size={13} /></button></span>)}
            </div>}
            <div className="dq-filter">
              <div className="field dq-q"><label className="field-label" htmlFor="fd-q">Text</label><input id="fd-q" className="input" placeholder="Description, note, tag, category or amount" value={f.q} onChange={(e) => set({ q: e.target.value })} /></div>
              <div className="field"><label className="field-label" htmlFor="fd-from">From</label><input id="fd-from" className="input" type="date" value={f.from} onChange={(e) => set({ from: e.target.value })} /></div>
              <div className="field"><label className="field-label" htmlFor="fd-to">To</label><input id="fd-to" className="input" type="date" value={f.to} onChange={(e) => set({ to: e.target.value })} /></div>
              <div className="field"><label className="field-label" htmlFor="fd-min">At least ₡</label><input id="fd-min" className="input" inputMode="decimal" defaultValue={f.min ? f.min / 100 : ''} key={`min${f.min}`} onBlur={(e) => set({ min: parseAmountInput(e.target.value, 'CRC') })} /></div>
              <div className="field"><label className="field-label" htmlFor="fd-max">At most ₡</label><input id="fd-max" className="input" inputMode="decimal" defaultValue={f.max ? f.max / 100 : ''} key={`max${f.max}`} onBlur={(e) => set({ max: parseAmountInput(e.target.value, 'CRC') })} /></div>
              <div className="field"><label className="field-label" htmlFor="fd-acc">Account</label>
                <select id="fd-acc" className="input" value="" onChange={(e) => e.target.value && set({ accountIds: [...f.accountIds, e.target.value] })}><option value="">{f.accountIds.length ? `${f.accountIds.length} chosen — add…` : 'Any'}</option>{l.accounts.filter((a) => !f.accountIds.includes(a.id)).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
              <div className="field"><label className="field-label" htmlFor="fd-cat">Category</label>
                <CategorySelect id="fd-cat" categories={l.categories.filter((c) => !f.categoryIds.includes(c.id))} label="Category" placeholder={f.categoryIds.length ? `${f.categoryIds.length} chosen — add…` : 'Any'} value="" onChange={(v) => v && set({ categoryIds: [...f.categoryIds, v] })} /></div>
              <div className="field"><label className="field-label" htmlFor="fd-tag">Tag</label>
                <select id="fd-tag" className="input" value="" onChange={(e) => e.target.value && set({ tags: [...f.tags, e.target.value] })}><option value="">{f.tags.length ? 'Add another…' : 'Any'}</option>{tags.filter((t) => !f.tags.includes(t)).map((t) => <option key={t} value={t}>{t}</option>)}</select></div>
            </div>
            {(f.accountIds.length + f.categoryIds.length + f.tags.length > 0) && <div className="dq-saved">
              {f.accountIds.map((id) => <button key={id} className="rq-step on" onClick={() => set({ accountIds: f.accountIds.filter((x) => x !== id) })}>{l.account.get(id)?.name} <X size={12} /></button>)}
              {f.categoryIds.map((id) => <button key={id} className="rq-step on" onClick={() => set({ categoryIds: f.categoryIds.filter((x) => x !== id) })}>{catName(id)} <X size={12} /></button>)}
              {f.tags.map((t) => <button key={t} className="rq-step on" onClick={() => set({ tags: f.tags.filter((x) => x !== t) })}>#{t} <X size={12} /></button>)}
            </div>}
            <ChipGroup multi label="Type" size="sm" value={f.kinds} onChange={(v) => set({ kinds: v })} options={KINDS} />
            <ChipGroup multi label="Only" size="sm" value={f.flags} onChange={(v) => set({ flags: v })} options={FLAGS} />
            <div className="dq-recon-act">
              <input className="input dq-name" aria-label="Name for this search" placeholder="Name this search" value={name} onChange={(e) => setName(e.target.value)} />
              <button className="btn btn-sm" disabled={!name.trim() || isEmptyFilter(f)} onClick={() => { const n = name.trim(); void setSaved([...saved.filter((s) => s.name !== n), { id: newId(), name: n, filter: f }]); setToast(`Search “${n}” saved.`); }}><Bookmark size={14} /> Save search</button>
              {!isEmptyFilter(f) && <button className="btn btn-ghost btn-sm" onClick={() => { set(EMPTY_FILTER); setName(''); }}>Clear</button>}
            </div>
          </Glass>

          <Glass strong pad={16} className="rep-card">
            {isEmptyFilter(f) ? <Empty>Type something or pick a filter to see movements.</Empty> : <>
              <div className="rq-stats">
                <Stat label="Found" value={res.length} />
                <Stat label="Net" value={formatMoney(net, 'CRC', { decimals: 0 })} tone={net >= 0 ? 'rgb(var(--win))' : undefined} note="In minus out, in colones" />
                <Stat label="Selected" value={picked.length} />
                <Stat label="Selected total" value={formatMoney(picked.reduce((s, t) => s + l.toCRC(amountOf(t), t.currency), 0), 'CRC', { decimals: 0 })} />
              </div>
              {picked.length > 0 && <div className="dq-bulk" role="toolbar" aria-label="Change the selected movements">
                <span className="small"><b>{picked.length}</b> selected:</span>
                <CategorySelect categories={l.categories} label="Set category" placeholder="Set category…" value={bulkCat} onChange={(v) => { setBulkCat(''); if (v) void bulk({ type: 'category', categoryId: v }, `Category → ${catName(v)}`); }} />
                <span className="dq-tagin"><input className="input" aria-label="Tag to add" placeholder="Add tag" value={bulkTag} onChange={(e) => setBulkTag(e.target.value.trim())} /><button className="btn btn-sm" disabled={!bulkTag} onClick={() => { void bulk({ type: 'tag', tag: bulkTag }, `Tagged #${bulkTag}`); setBulkTag(''); }}>Add</button></span>
                <button className="btn btn-sm" onClick={() => void bulk({ type: 'reviewed' }, 'Reviewed')}>Mark reviewed</button>
                <button className="btn btn-sm" onClick={() => void bulk({ type: 'unneeded' }, "Didn't need it")}>Didn’t need it</button>
                <button className="btn btn-sm btn-ghost dq-danger" onClick={() => void remove()}><Trash2 size={14} /> Delete</button>
              </div>}
              {!res.length ? <Empty>Nothing matches.</Empty> : <div className="dq-list">
                <label className="dq-all small"><input type="checkbox" checked={allOn} onChange={() => { const s = new Set(sel); for (const t of res.slice(0, limit)) { if (allOn) s.delete(t.id); else s.add(t.id); } setSel(s); }} /> Select all {Math.min(limit, res.length)} shown</label>
                {res.slice(0, limit).map((t) => <TxLine key={t.id} l={l} t={t} sub={t.tags.length ? t.tags.map((g) => `#${g}`).join(' ') : undefined}
                  lead={<input type="checkbox" aria-label={`Select ${t.description}`} checked={sel.has(t.id)} onChange={() => { const s = new Set(sel); if (s.has(t.id)) s.delete(t.id); else s.add(t.id); setSel(s); }} />} />)}
                {res.length > limit && <button className="btn btn-ghost btn-sm" onClick={() => setLimit(limit + 200)}>Show more ({res.length - limit})</button>}
              </div>}
            </>}
          </Glass>
        </div>
      </div>
      {toast && <Toast message={toast} onDone={() => setToast('')} />}
    </div>
  );
}
