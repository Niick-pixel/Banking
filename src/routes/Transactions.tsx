import { personLabel, whoOf, type Person } from '../domain/household';
import { usePref } from '../app/prefs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useLedger } from '../app/data';
import { useQuickAdd } from '../app/QuickAdd';
import { Collapse, Money, Pill } from '../design/components';
import { Empty, PageHeader, Sheet, Toast } from '../ui/Sheet';
import { MoreOnScroll, useProgressive } from '../ui/Progressive';
import { TasaCeroStrip } from './TasaCeroStrip';
import { BillsToConfirm } from './BillsToConfirm';
import { BigBuysStrip } from './BigBuys';
import { BankInbox } from '../app/bankalerts';
import { formatDateCR, monthKey } from '../lib/dates';
import { deleteTransaction, lastAuditId, saveTransaction, undoAudit } from '../db/repo';
import type { Transaction } from '../domain/schemas';
import { formatMoney, type Minor } from '../lib/money';
import { StartFresh } from './Accounts';
import { usePersisted, usePersistedSet } from '../app/persist';
import { ChipGroup } from '../design/components/ChipGroup';
import { averageLiving } from '../domain/ledger';
import { classify, COLUMN, ruleContextOf, TYPE_LABEL, type MoveType } from '../domain/rules';
import { activityMonth, MOVE_ORDER } from '../domain/views';
import { GlassBtn } from '../design/liquid';

const MOVE_TITLE: Record<MoveType, string> = { ...TYPE_LABEL, card_payment: 'Card payments', loan: 'Loans', person: 'Her money', lent: 'Money I lent', saved: 'Savings', between: 'Between my accounts', stock: 'Stock to resell' };

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthLabel = (mk: string) => `${MONTH_NAMES[Number(mk.slice(5)) - 1]} ${mk.slice(0, 4)}`;

/** A whole date the user finished typing (a year from 2000 on), not a half-typed one. */
const fullDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && Number(d.slice(0, 4)) >= 2000 && !Number.isNaN(Date.parse(d));

const KIND_LABEL: Record<Transaction['kind'], string> = {
  income: 'Income', expense: 'Expense', transfer: 'Transfer', savings: 'Savings', debt_payment: 'Debt payment', debt_draw: 'Money received (owed back)', adjustment: 'Adjustment',
};

export default function Transactions() {
  const [household] = usePref('household');
  const l = useLedger();
  const qa = useQuickAdd();
  // Filters can arrive in the URL from a chart click: ?month=2026-11&group=Living, ?date=2026-11-03, ?kind=income
  const [params, setParams] = useSearchParams();
  const pMonth = params.get('month') ?? '', pDate = params.get('date') ?? '', pGroup = params.get('group') ?? '', pUncat = params.get('uncat') === '1';
  // From any number in the app: ?col=living|income|moves (a column of the rule book) or ?type=card_payment|person|saved…
  const pCol = params.get('col') ?? '', pType = params.get('type') ?? '', pOld = params.get('old') === '1';
  // Household: ?who=mine|hers|shared (from Plan → Household).
  const pWho = (params.get('who') ?? '') as '' | Person;
  // ?ids=a,b,c: exactly these movements (from the check-in's gap finder), whatever other filters are saved.
  const pIds = useMemo(() => (params.get('ids') ? new Set(params.get('ids')!.split(',')) : null), [params]);
  const [q, setQ] = usePersisted('tx.q', '');
  // ?q= from Reports (a shop) fills the search box.
  const pQ = params.get('q');
  useEffect(() => { if (pQ !== null) setQ(pQ); }, [pQ]); // eslint-disable-line react-hooks/exhaustive-deps
  // Multi-select chip filters (remembered); a ?kind= from a chart click overrides them.
  const [kindsSaved, setKinds] = usePersisted<string[]>('tx.kinds', []);
  const kinds = params.get('kind') ? [params.get('kind')!] : kindsSaved;
  const setKind = (k: string) => setKinds(k ? [k] : []);
  const [accs, setAccs] = usePersisted<string[]>('tx.accs', []);
  const [groups, setGroups] = usePersisted<string[]>('tx.groups', []);
  const [catSaved, setCat] = usePersisted('tx.cat', '');
  const pCat = params.get('cat');
  const cat = pCat ?? catSaved;
  /** Filters that came in the URL are removed from it too, or they could never be taken off. */
  const dropParams = (...keys: string[]) => {
    if (!keys.some((k) => params.has(k))) return;
    setParams((p0) => { const n = new URLSearchParams(p0); for (const k of keys) n.delete(k); return n; }, { replace: true });
  };
  const [collapsed, toggleMonth] = usePersistedSet('tx.collapsed');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Two columns always, unless switched to one list in Settings → Appearance.
  const [view] = usePersisted<'columns' | 'list'>('pref.activityView', 'columns');
  const rctx = useMemo(() => ruleContextOf(l.flowCtx), [l.flowCtx]);
  const toBase = (t: Transaction) => { const a = t.kind === 'adjustment' ? t.signedAmount : t.amount; return l.flowCtx.toBase?.(a, t) ?? a; };
  const [toast, setToast] = useState<{ msg: string; undo?: () => void } | null>(null);
  const [pick, setPick] = useState<'cat' | 'acc' | null>(null);
  // The bulk date is applied with Enter or Apply, never while typing (typing 2026 digit by digit set year 0002).
  const [bulkDay, setBulkDay] = useState('');

  const rctx0 = useMemo(() => ruleContextOf(l.flowCtx), [l.flowCtx]);
  const filtered = useMemo(() => l.transactions.filter((t) => {
    if (pIds) return pIds.has(t.id);
    if (pCol || pType) { const ty = classify(t, rctx0); if (pCol && COLUMN[ty] !== pCol) return false; if (pType && ty !== pType) return false; }
    if (pWho && whoOf(t as never, l.account) !== pWho) return false;
    if (pOld && !((l.cards.byTx.get(t.id)?.old ?? 0) > 0 || (t.kind === 'expense' && classify(t, rctx0) === 'card_payment') || (t.kind === 'debt_payment' && classify(t, rctx0) === 'loan'))) return false;
    if (kinds.length && !kinds.includes(t.kind)) return false;
    if (pDate && t.date !== pDate) return false;
    if (pUncat && !(t.kind === 'expense' && !t.categoryId && !t.splits?.length)) return false;
    if (pMonth && !t.date.startsWith(pMonth)) return false;
    if (pGroup && !('categoryId' in t && t.categoryId && l.category.get(t.categoryId)?.group === pGroup)) return false;
    if (accs.length && !accs.some((acc) => ('from' in t && t.from.accountId === acc) || ('to' in t && t.to.accountId === acc) || (t.kind === 'adjustment' && t.side.accountId === acc))) return false;
    if (groups.length && !('categoryId' in t && t.categoryId && groups.includes(l.category.get(t.categoryId)?.group ?? ''))) return false;
    if (cat && !('categoryId' in t && t.categoryId === cat) && !(t.kind === 'expense' && t.splits?.some((s) => s.categoryId === cat))) return false;
    if (q) {
      const s = q.toLowerCase();
      const c = 'categoryId' in t && t.categoryId ? l.category.get(t.categoryId)?.name ?? '' : '';
      if (!`${t.description} ${t.notes} ${c} ${t.tags.join(' ')}`.toLowerCase().includes(s)) return false;
    }
    return true;
  }), [l, q, kinds, accs, groups, cat, pDate, pMonth, pGroup, pUncat, pCol, pType, pOld, pWho, pIds, rctx0]);

  const months = useMemo(() => {
    const m = new Map<string, Transaction[]>();
    for (const t of filtered) { const k = monthKey(t.date); const a = m.get(k); if (a) a.push(t); else m.set(k, [t]); }
    return [...m.entries()];
  }, [filtered]);
  // Draw a few months at a time (more come in as you scroll): ten years of rows at once froze the page.
  // Counted in rows, not months: a busy month is 100+ rows, and six of them (the old first batch) froze a page switch for
  // most of a second on an ordinary PC. About 150 rows first, then about 150 more each time you near the end.
  const perBatch = useMemo(() => { const avg = months.length ? filtered.length / months.length : 1; return Math.max(1, Math.min(6, Math.round(150 / Math.max(1, avg)))); }, [months.length, filtered.length]);
  const filterKey = JSON.stringify([q, kinds, accs, groups, cat, pDate, pMonth, pGroup, pUncat, pCol, pType, pOld, pWho, perBatch]);
  const prog = useProgressive(months.length, { first: perBatch, step: perBatch, reset: filterKey });
  // A new search or filter starts at the top: left scrolled to the end, the "more" marker stayed in view and the
  // whole history was drawn, one batch after another.
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => { listRef.current?.scrollTo({ top: 0 }); }, [filterKey]);

  if (l.ready && !l.accounts.length) {
    return (
      <>
        <PageHeader title="Transactions" />
        <Empty title="No data yet">
          <p className="muted" style={{ margin: 0 }}>Import your workbook to start with your full history, or start fresh.</p>
          <div style={{ display: 'flex', gap: 10 }}><Link className="btn btn-primary" to="/import">Import workbook</Link><StartFresh /></div>
        </Empty>
      </>
    );
  }

  const toggleSel = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  async function del(t: Transaction) {
    await deleteTransaction(t.id);
    const id = await lastAuditId();
    setToast({ msg: 'Movement deleted', undo: () => id && void undoAudit(id) });
  }
  async function bulkRecategorize(categoryId: string) {
    const target = l.category.get(categoryId);
    if (!target) return;
    let n = 0;
    for (const id of selected) {
      const t = l.transactions.find((x) => x.id === id);
      if (!t || t.kind === 'transfer' || t.kind === 'adjustment' || t.kind === 'debt_draw') continue;
      await saveTransaction(t.kind === 'expense' ? { ...t, categoryId, splits: undefined } : { ...t, categoryId });
      n++;
    }
    setSelected(new Set());
    setToast({ msg: `${n} movement(s) moved to ${target.name}` });
  }

  const selectedTx = l.transactions.filter((t) => selected.has(t.id));
  const selectedTotal = selectedTx.reduce((s, t) => s + (t.kind === 'income' ? t.amount : t.kind === 'adjustment' ? t.signedAmount : t.kind === 'expense' || t.kind === 'debt_payment' ? -t.amount : 0), 0);
  async function bulkAccount(accountId: string) {
    let n = 0;
    for (const t of selectedTx) {
      // Moves the spending side: where an expense or payment came from, where income landed.
      if (t.kind === 'expense' || t.kind === 'debt_payment') await saveTransaction({ ...t, from: { accountId } });
      else if (t.kind === 'income') await saveTransaction({ ...t, to: { accountId } });
      else continue;
      n++;
    }
    setSelected(new Set());
    setToast({ msg: `${n} movement(s) moved to ${l.account.get(accountId)?.name}` });
  }
  async function bulkDate(date: string) {
    if (!fullDate(date)) return;
    for (const t of selectedTx) await saveTransaction({ ...t, date, dateEstimated: false });
    setSelected(new Set());
    setBulkDay('');
    setToast({ msg: `${selectedTx.length} movement(s) now dated ${formatDateCR(date)}` });
  }
  async function bulkDelete() {
    if (!window.confirm(`Delete ${selectedTx.length} movement(s)? You can undo it right after.`)) return;
    const ids: number[] = [];
    for (const t of selectedTx) { await deleteTransaction(t.id); const id = await lastAuditId(); if (id) ids.push(id); }
    setSelected(new Set());
    setToast({ msg: `${selectedTx.length} movement(s) deleted`, undo: () => void (async () => { for (const id of ids.reverse()) await undoAudit(id); })() });
  }

  const placeName = (s: { accountId: string; potId?: string }) => `${l.account.get(s.accountId)?.name ?? '?'}${s.potId ? ` · ${l.pot.get(s.potId)?.name ?? ''}` : ''}`;

  /** `part`: in a category group, a purchase split over several categories shows only this group's part. */
  const row = (t: Transaction, old?: number, part?: { amount: number; categoryId: string }) => {
                    const c = part ? l.category.get(part.categoryId) : 'categoryId' in t && t.categoryId ? l.category.get(t.categoryId) : undefined;
                    const split = t.kind === 'expense' && !!t.splits?.length;
                    const amt = part ? part.amount : t.kind === 'adjustment' ? t.signedAmount : t.amount;
                    const tone = t.kind === 'income' ? 'income' : t.kind === 'savings' ? 'savings' : t.kind === 'transfer' ? 'neutral' : t.kind === 'debt_payment' ? 'debt' : 'expense';
                    const where = t.kind === 'transfer' || t.kind === 'savings' ? `${placeName(t.from)} → ${placeName(t.to)}`
                      : t.kind === 'income' || t.kind === 'debt_draw' ? placeName(t.to) : t.kind === 'adjustment' ? placeName(t.side) : placeName(t.from);
                    const desc = t.description || c?.name || KIND_LABEL[t.kind];
                    const meta = [formatDateCR(t.date) + (t.dateEstimated ? ' (est.)' : ''), c?.name ?? (split ? 'Split purchase' : KIND_LABEL[t.kind]), where,
                      ...(t.kind === 'debt_payment' ? [l.debts.find((d) => d.id === t.debtId)?.creditor ?? ''] : [])].filter(Boolean).join(' · ');
                    return (
                      <li key={t.id} className="tx-row">
                        <input type="checkbox" aria-label={`Select ${t.description || c?.name}`} checked={selected.has(t.id)} onChange={() => toggleSel(t.id)} />
                        <button className="tx-main" onClick={() => qa.open(t)}>
                          <span className="tx-desc" title={desc}>{desc}</span>
                          <span className="tx-meta small muted" title={meta}>
                            {formatDateCR(t.date)}{t.dateEstimated && <span title="No date in the workbook: placed on the last day of the month"> · est.</span>}
                            {' · '}{c?.name ?? (split ? 'Split purchase' : KIND_LABEL[t.kind])}{' · '}{where}
                            {part && t.kind === 'expense' && part.amount !== t.amount && <> · <b>part of {formatMoney(t.amount, t.currency, { decimals: 0 })}</b></>}
                            {t.kind === 'debt_payment' && <> · {l.debts.find((d) => d.id === t.debtId)?.creditor}</>}
                            {t.fx && <> · <span title={`${t.fx.source === 'BCCR' ? 'BCCR' : t.fx.source === 'market' ? 'Market' : 'Your'} rate of ${formatDateCR(t.fx.rateDate)}`}>{formatMoney(t.fx.amount as Minor, 'USD')} @ ₡{(t.fx.rate / 100).toFixed(2)}</span></>}
                          </span>
                        </button>
                        {t.tags.includes('tasa-cero') && <Pill tone="debt">Tasa 0</Pill>}
                        {t.tags.includes('refund') && <Pill tone="income">Refund</Pill>}
                        {old ? <Pill tone="debt" >old debt {formatMoney(old, 'CRC', { decimals: 0 })}</Pill> : null}
                        {t.tags.includes('migrated-summary') && <Pill>summary</Pill>}
                        <span className="tx-amt"><Money amount={amt} tone={tone} signed={t.kind === 'income'} /></span>
                        <button className="btn btn-ghost btn-sm" aria-label="Delete" onClick={() => void del(t)}>✕</button>
                      </li>
                    );
  };

  return (
    <div className="fit">
      <PageHeader title="Transactions" sub={`${filtered.length} of ${l.transactions.length} movements`}>
        <GlassBtn className="btn btn-primary" onClick={() => qa.open()}>+ Add <kbd className="small" style={{ opacity: .7 }}>N</kbd></GlassBtn>
      </PageHeader>
      <BillsToConfirm />
      <BankInbox />
      <TasaCeroStrip />
      <BigBuysStrip />

      {(pDate || pMonth || pGroup || pUncat || pCol || pType || pOld || pCat || pQ || pWho || pIds) && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
          <span className="small muted">Showing:</span>
          {pDate && <span className="chip" aria-pressed>Day {formatDateCR(pDate)}</span>}
          {pMonth && <span className="chip" aria-pressed>{pMonth.split('-').reverse().join('/')}</span>}
          {pGroup && <span className="chip" aria-pressed>{pGroup}</span>}
          {pUncat && <span className="chip" aria-pressed>No category</span>}
          {pCol && <span className="chip" aria-pressed>{({ living: 'Living costs', income: 'Money in', moves: 'Money moves', none: 'Corrections' } as Record<string, string>)[pCol] ?? pCol}</span>}
          {pType && <span className="chip" aria-pressed>{MOVE_TITLE[pType as MoveType] ?? pType}</span>}
          {pOld && <span className="chip" aria-pressed>Old debt paid</span>}
          {pIds && <span className="chip" aria-pressed>{pIds.size} from the check-in</span>}
          {pWho && <span className="chip" aria-pressed>{personLabel(pWho, household)}</span>}
          {pCat && <span className="chip" aria-pressed>{l.category.get(pCat)?.name ?? 'Category'}</span>}
          {pQ && <span className="chip" aria-pressed>“{pQ}”</span>}
          <button className="btn btn-sm btn-ghost" onClick={() => { if (pQ !== null) setQ(''); setParams({}, { replace: true }); setKind(''); setCat(''); }}>Clear ✕</button>
        </div>
      )}

      <div className="glass tx-filters" style={{ padding: 12, display: 'grid', gap: 10, flex: 'none' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(200px, 1fr) auto', gap: 10, alignItems: 'center' }}>
          <input className="input" type="search" placeholder="Search description, notes, category…" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
          {cat ? <GlassBtn type="button" className="btn btn-sm" onClick={() => { setCat(''); dropParams('cat'); }} aria-label={`Showing only ${l.category.get(cat)?.name}; remove this filter`}>Category: {l.category.get(cat)?.name} ✕</GlassBtn>
            : <span className="small faint">Search also matches category names</span>}
          <button className="btn btn-ghost btn-sm" disabled={!q && !kinds.length && !accs.length && !groups.length && !cat} onClick={() => { setQ(''); setKinds([]); setAccs([]); setGroups([]); setCat(''); dropParams('cat', 'kind', 'q'); }}>Clear filters</button>
        </div>
        <div className="tx-chip-row">
          <ChipGroup<Transaction['kind']> multi size="sm" label="Kind" note="any" value={kinds as Transaction['kind'][]} onChange={(v) => { setKinds(v); dropParams('kind'); }}
            options={(Object.entries(KIND_LABEL) as [Transaction['kind'], string][]).map(([k, v]) => ({ value: k, label: v }))} />
          <ChipGroup<string> multi size="sm" label="Spending group" note="any" value={groups} onChange={setGroups}
            options={['Income', 'Fixed', 'Living', 'Discretionary', 'Debt Service', 'Savings'].map((g) => ({ value: g, label: g }))} />
          <ChipGroup<string> multi size="sm" label="Accounts" note="any" value={accs} onChange={setAccs}
            options={l.accounts.filter((a) => !a.archived).map((a) => ({ value: a.id, label: a.name.replace(/\s*\(.*\)$/, '') }))} />
        </div>
      </div>

      {selected.size > 0 && (
        <div className="glass glass-strong" style={{ padding: 8, display: 'flex', gap: 8, alignItems: 'center', flex: 'none', flexWrap: 'wrap' }}>
          <b>{selected.size} selected</b>
          <span className="small muted">net <Money amount={selectedTotal} tone="auto" /></span>
          <GlassBtn className="btn btn-sm" onClick={() => setPick('cat')}>Category…</GlassBtn>
          <GlassBtn className="btn btn-sm" onClick={() => setPick('acc')}>Account…</GlassBtn>
          <label className="small" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>Date <input type="date" className="input" style={{ height: 38, width: 160 }} aria-label="Set the date of the selected movements" value={bulkDay} onChange={(e) => setBulkDay(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void bulkDate(bulkDay); } }} /></label>
          <GlassBtn className="btn btn-sm" disabled={!fullDate(bulkDay)} onClick={() => void bulkDate(bulkDay)}>Apply date</GlassBtn>
          <GlassBtn className="btn btn-sm" style={{ color: 'var(--expense)' }} onClick={() => void bulkDelete()}>Delete</GlassBtn>
          <button className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setSelected(new Set())}>Clear selection</button>
        </div>
      )}

      <div ref={listRef} className="scroll-box fill stack" tabIndex={0} aria-label="Movements by month">
        {months.slice(0, prog.shown).map(([mk, txs]) => {
          const f = l.flows.get(mk);
          const open = !collapsed.has(mk);
          return (
            <section key={mk} className="glass" style={{ padding: 0, overflow: 'hidden' }}>
              <div className="month-head-row">
              <input type="checkbox" className="month-check" aria-label={`Select all of ${monthLabel(mk)}`} checked={txs.length > 0 && txs.every((t) => selected.has(t.id))}
                onChange={(e) => setSelected((s0) => { const n = new Set(s0); for (const t of txs) { if (e.target.checked) n.add(t.id); else n.delete(t.id); } return n; })} />
              <button className="month-head" aria-expanded={open} onClick={() => toggleMonth(mk)}>
                <span className="chev" aria-hidden style={{ display: 'inline-block', transform: open ? 'rotate(90deg)' : 'none', transition: 'transform calc(.3s * var(--motion, 1)) cubic-bezier(.2,.8,.2,1)' }}>▸</span>
                <span style={{ fontWeight: 700, fontSize: 17 }}>{monthLabel(mk)}</span>
                <span className="n">n {txs.length}</span>

              </button>
                {f && (() => {
                  const avg = averageLiving(l.flows, mk);
                  const herChange = f.peopleReceived - f.peoplePaid;
                  return (
                    <span className="month-totals">
                      <Link to={`/transactions?month=${mk}&col=income`}>Income <Money amount={f.income} tone="income" /></Link>
                      <Link to={`/transactions?month=${mk}&col=living`} title={avg ? `Your average of the 3 months before: ${formatMoney(avg, 'CRC')}` : undefined}>Living costs <Money amount={f.expenses} tone="expense" />{avg > 0 && <span className={`vs ${f.expenses > avg ? 'up' : 'down'}`}> {f.expenses > avg ? '▲' : '▼'}{Math.abs(Math.round(((f.expenses - avg) / avg) * 100))}% vs avg</span>}</Link>
                      {f.oldDebtPaid > 0 && <Link to={`/transactions?month=${mk}&old=1`}>Old debt paid <Money amount={f.oldDebtPaid} tone="debt" /></Link>}
                      {f.saved !== 0 && <Link to={`/transactions?month=${mk}&type=saved`}>Saved <Money amount={f.saved} tone="savings" /></Link>}
                      {herChange !== 0 && <Link to={`/transactions?month=${mk}&type=person`}>Owed to her {herChange > 0 ? '+' : '−'}<Money amount={Math.abs(herChange)} tone="debt" /></Link>}
                      <span>Free <Money amount={f.freeCash} tone="auto" /></span>
                    </span>
                  );
                })()}
              </div>
              <Collapse open={open}>{view === 'list' ? (
                <ul className="tx-list">{txs.map((t) => row(t))}</ul>
              ) : (() => {
                const am = activityMonth(txs, rctx, l.cards.byTx, toBase);
                const moveGroups = MOVE_ORDER.map((type) => ({ type, rows: am.moves.filter((m) => m.type === type) })).filter((g) => g.rows.length);
                return (
                  <div className="act-cols">
                    <div className="act-col" aria-label="Living costs">
                      <div className="act-col-head"><b>Living costs</b><span className="small faint">what you spent: purchases, bills, card interest</span><Money amount={am.livingTotal} tone="expense" /></div>
                      {am.living.length === 0 && <p className="small muted act-empty">No spending.</p>}
                      {am.living.map((g) => (
                        <div key={g.categoryId} className="act-group">
                          <div className="act-group-head"><span>{l.category.get(g.categoryId)?.name ?? 'No category'}</span><span className="small faint">n {g.txs.length}</span><Money amount={g.total} /></div>
                          <ul className="tx-list">{g.txs.map((t) => row(t, undefined, g.parts.has(t.id) ? { amount: g.parts.get(t.id)!, categoryId: g.categoryId } : undefined))}</ul>
                        </div>
                      ))}
                    </div>
                    <div className="act-col" aria-label="Income and money moves">
                      {am.income.length > 0 && (
                        <div className="act-group">
                          <div className="act-col-head"><b>Money in</b><Money amount={am.income.reduce((x, m) => x + m.amount, 0)} tone="income" /></div>
                          <ul className="tx-list">{am.income.map((m) => row(m.tx))}</ul>
                        </div>
                      )}
                      <div className="act-col-head"><b>Money moves</b><span className="small faint">not spending: debt paid, her money, savings, transfers</span></div>
                      {moveGroups.length === 0 && <p className="small muted act-empty">No money moves.</p>}
                      {moveGroups.map((g) => {
                        const old = g.rows.reduce((x, m) => x + (m.old ?? 0), 0);
                        return (
                          <div key={g.type} className="act-group">
                            <div className="act-group-head"><span>{MOVE_TITLE[g.type]}</span>{g.type === 'card_payment' && old > 0 && <span className="small" style={{ color: 'var(--debt)' }}>{formatMoney(old, 'CRC')} paid old debt</span>}<Money amount={g.rows.reduce((x, m) => x + m.amount, 0)} /></div>
                            <ul className="tx-list">{g.rows.map((m) => row(m.tx, m.old))}</ul>
                          </div>
                        );
                      })}
                      {am.corrections.length > 0 && (
                        <div className="act-group">
                          <div className="act-group-head"><span>Corrections</span><span className="small faint">balance fixes, not counted</span></div>
                          <ul className="tx-list">{am.corrections.map((t) => row(t))}</ul>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}</Collapse>
            </section>
          );
        })}
        <MoreOnScroll left={prog.left} more={prog.more} step={perBatch} noun={['month', 'months']} />
      </div>
      <Sheet open={!!pick} onClose={() => setPick(null)} title={pick === 'cat' ? `Category for ${selected.size} movement(s)` : `Account for ${selected.size} movement(s)`} caption="Tap one to apply">
        {pick === 'cat' && <div style={{ display: 'grid', gap: 10, maxHeight: '60vh' }} className="scroll-box">
          {['Income', 'Fixed', 'Living', 'Discretionary', 'Debt Service', 'Savings'].map((g) => {
            const cs = l.categories.filter((c) => c.group === g && !c.archived);
            return cs.length ? <ChipGroup<string> key={g} size="sm" label={g} value={null} onChange={(v) => { if (v) { setPick(null); void bulkRecategorize(v); } }} options={cs.map((c) => ({ value: c.id, label: c.name }))} /> : null;
          })}
        </div>}
        {pick === 'acc' && <ChipGroup<string> label="Account" info="Expenses and payments change where they came from; income changes where it landed. Transfers and savings are left as they are." value={null}
          onChange={(v) => { if (v) { setPick(null); void bulkAccount(v); } }} options={l.accounts.filter((a) => !a.archived).map((a) => ({ value: a.id, label: a.name }))} />}
      </Sheet>
      {toast && <Toast message={toast.msg} action={toast.undo ? 'Undo' : undefined} onAction={toast.undo} onDone={() => setToast(null)} />}
    </div>
  );
}
