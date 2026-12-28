/**
 * A card statement PDF, checked against the app (v0.63). The rows come from the PDF's own text
 * (src/domain/pdfstatement.ts); here they're shown in groups: worth a look, new, already in the app, and
 * what the app has that the statement doesn't. Nothing is saved until "Add": then one import batch,
 * with its Undo, through the same path as CSV and OFX.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileUp } from 'lucide-react';
import type { Ledger } from '../../app/data';
import { usePref } from '../../app/prefs';
import { Glass, Pill } from '../../design/components';
import { InfoTip } from '../../design/components/InfoTip';
import { commitStatement, newId, saveCategory } from '../../db/repo';
import { isOtherSpending, rowToTx } from '../../import/statement';
import { parseCardStatement, sortStatement, type SortedRow } from '../../domain/pdfstatement';
import type { Account, ImportBatch } from '../../domain/schemas';
import { formatMoney } from '../../lib/money';
import { Empty, Stat } from '../reports/kit';
import { CategorySelect, dShort, TxLine } from './kit';
import './pdfimport.css';

const money = (v: number, cur: 'CRC' | 'USD') => `${v > 0 ? '+' : '−'}${formatMoney(Math.abs(v), cur, { decimals: cur === 'USD' ? 2 : 0 })}`;

export default function PdfImport({ l, fileName, lines, acc, onSaved, onError }: { l: Ledger; fileName: string; lines: string[]; acc: Account; onSaved: (msg: string, batch: ImportBatch) => void; onError: (msg: string) => void }) {
  const [rules] = usePref('userRules');
  const [exclude, setExclude] = useState<Set<string>>(new Set());
  const [cats, setCats] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const st = useMemo(() => parseCardStatement(lines), [lines]);
  const rate = l.toCRC(100_00, 'USD') / 100_00;
  const sorted = useMemo(() => sortStatement(st, { account: acc, accounts: l.accounts, txs: l.transactions, rate }), [st, acc, l.accounts, l.transactions, rate]);
  // What each new row would become: the category your rules or your history give it.
  const preview = useMemo(() => new Map(sorted.rows.filter((r) => r.plan.status === 'new' && r.stmt.amount !== 0).map((r) => [r.row.ref, rowToTx(r.stmt, { acc: r.account, categories: l.categories, txs: l.transactions, rules, id: 'preview', now: 0 })])), [sorted, l.categories, l.transactions, rules]);

  const check = sorted.rows.filter((r) => r.group === 'check');
  const fresh = sorted.rows.filter((r) => r.group === 'new');
  const matched = sorted.rows.filter((r) => r.group === 'matched');
  const chosen = sorted.rows.filter((r) => r.plan.status === 'new' && !exclude.has(r.row.ref) && r.stmt.amount !== 0);
  const out = chosen.reduce((s, r) => s + l.toCRC(Math.max(0, -r.stmt.amount), r.account.currency as 'CRC' | 'USD'), 0);
  const many = sorted.accounts.length > 1;

  async function commit() {
    setBusy(true);
    try {
      const now = Date.now();
      let categories = l.categories;
      if (!categories.some(isOtherSpending)) {
        const other = { id: newId(), name: 'Other', group: 'Living' as const, discretionary: false, sortOrder: 0, archived: false, createdAt: now, updatedAt: now };
        await saveCategory(other); categories = [...categories, other];
      }
      const txs = chosen.map((r) => {
        const tx = rowToTx(r.stmt, { acc: r.account, categories, txs: l.transactions, rules, id: newId(), now });
        const pick = cats[r.row.ref];
        const conv = r.converted ? `${formatMoney(Math.abs(r.converted.amount), r.converted.from)} on the statement.` : '';
        return { ...tx, ...(pick && 'categoryId' in tx ? { categoryId: pick } : {}), ...(r.row.last4 ? { cardLast4: r.row.last4 } : {}), notes: [tx.notes, conv, `From ${fileName}`].filter(Boolean).join(' ') };
      });
      const bal = st.period?.to && st.balances[acc.currency as 'CRC' | 'USD'] ? { accountId: acc.id, date: st.period.to, amount: acc.type === 'credit_card' ? -st.balances[acc.currency as 'CRC' | 'USD']! : st.balances[acc.currency as 'CRC' | 'USD']! } : undefined;
      const batch = await commitStatement(fileName, txs as typeof txs, bal);
      onSaved(`${txs.length} movement${txs.length === 1 ? '' : 's'} added from the PDF. They wait in To review.`, batch);
    } catch (e) { onError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  const toggle = (ref: string, on: boolean) => { const s = new Set(exclude); if (on) s.delete(ref); else s.add(ref); setExclude(s); };

  const line = (r: SortedRow, pick = false) => {
    const tx = preview.get(r.row.ref);
    const off = r.plan.status !== 'new' || exclude.has(r.row.ref);
    const curShown = r.converted ? r.converted.from : r.account.currency;
    return (
      <div key={r.row.ref} className={`dq-line ${off && r.group !== 'matched' ? 'dim' : ''}`}>
        {r.plan.status === 'new' && r.stmt.amount !== 0 ? <input type="checkbox" aria-label={`Add ${r.row.description}`} checked={!exclude.has(r.row.ref)} onChange={(e) => toggle(r.row.ref, e.target.checked)} /> : <span className="dq-box" />}
        <span className="dq-date small faint">{dShort(r.row.date)}</span>
        <span className="dq-main"><b className="dq-desc">{r.row.description}</b>
          <span className="small faint dq-meta">
            {r.group === 'matched' && <Pill tone="savings">✓ {r.plan.status === 'same' ? 'Imported before' : 'Already logged'}</Pill>}
            {r.reasons.map((w) => <Pill key={w} tone="debt">{w}</Pill>)}
            {r.plan.status === 'skip' && <Pill tone="neutral">Left out</Pill>}
            <span>{[r.plan.status === 'skip' ? r.plan.why : r.group === 'matched' && r.plan.existing ? `${r.plan.status === 'same' ? 'Added' : 'Logged'} ${dShort(r.plan.existing.date)} as “${r.plan.existing.description}”` : '', many ? r.account.name : '', r.row.last4 && st.cards.length > 1 ? `••${r.row.last4}${r.holder ? ` (${r.holder})` : ''}` : ''].filter(Boolean).join(' · ')}</span>
          </span></span>
        {pick && tx && 'categoryId' in tx ? <span className="dq-ctl"><CategorySelect categories={l.categories} label={`Category for ${r.row.description}`} value={cats[r.row.ref] ?? tx.categoryId ?? ''} onChange={(v) => setCats({ ...cats, [r.row.ref]: v })} /></span> : <span />}
        <span className="money dq-amt" style={{ color: r.row.amount > 0 ? 'var(--income)' : undefined }}>{money(r.converted ? r.converted.amount : r.stmt.amount, curShown)}{r.converted && r.stmt.amount !== 0 && <span className="small faint pdf-conv">≈ {formatMoney(Math.abs(r.stmt.amount), r.account.currency, { decimals: 0 })}</span>}</span>
      </div>
    );
  };

  if (!st.rows.length) return (
    <Glass strong pad={16} className="rep-card">
      <Empty>No movements found in this PDF. If it's a scanned picture of a statement, there's no text to read: ask your bank for the digital statement, or export movements as CSV.</Empty>
    </Glass>
  );

  return <>
    <Glass strong pad={16} className="rep-card">
      <div className="rep-head dq-head"><h2 className="card-h">{st.bank ?? 'Card statement'}{st.period ? ` · ${st.period.from ? `${dShort(st.period.from)} – ` : 'to '}${dShort(st.period.to)}` : ''} <InfoTip text="Each line of the PDF is compared with what you logged on this card: same amount, within 3 days. Dollar lines go to the dollar side of the card if you have one, extension cards to their card. Lines worth a look: a place you've never used, another currency, a fee or interest, the same charge twice in a day, or far more than you usually spend there." /></h2>
        <span className="small faint">{st.rows.length} lines read{st.cards.length > 1 ? ` · ${st.cards.length} cards` : ''}</span></div>
      <div className="rq-stats">
        <Stat label="Worth a look" value={check.length} tone={check.length ? 'var(--debt)' : undefined} note="Unknown or unusual" />
        <Stat label="New" value={fresh.filter((r) => r.plan.status === 'new').length} note="Not in the app yet" />
        <Stat label="Already in the app" value={matched.length} tone="var(--savings)" note="Matched ✓" />
        <Stat label="Not on the statement" value={sorted.missing.length} note="In the app, these dates" />
      </div>
      {st.skipped.length > 0 && <p className="small faint" style={{ margin: 0 }}>{st.skipped.length} line{st.skipped.length === 1 ? '' : 's'} with a date couldn't be read: {st.skipped.slice(0, 2).map((s) => `“${s.text.slice(0, 50)}”`).join(', ')}{st.skipped.length > 2 ? '…' : ''}</p>}
    </Glass>

    {check.length > 0 && (
      <Glass strong pad={16} className="rep-card">
        <div className="rep-head"><h2 className="card-h">Worth a look <InfoTip text="These are on the statement but don't look like your usual spending. Check each one is yours. They're added with the rest unless you untick them; if one isn't yours, call your bank." /></h2></div>
        <div className="dq-list">{check.map((r) => line(r, true))}</div>
      </Glass>
    )}

    <Glass strong pad={16} className="rep-card">
      <div className="rep-head"><h2 className="card-h">New lines to add</h2></div>
      {!fresh.length ? <Empty>Nothing else new on this statement.</Empty> : <div className="dq-list">{fresh.map((r) => line(r, true))}</div>}
      <div className="dq-recon-act">
        <button className="btn btn-primary" disabled={!chosen.length || busy} onClick={() => void commit()}><FileUp size={15} /> Add {chosen.length} movement{chosen.length === 1 ? '' : 's'}</button>
        <span className="small faint">{chosen.length ? `${formatMoney(out, 'CRC', { decimals: 0 })} of charges. ` : ''}Nothing is saved until you press Add. They wait in <Link to="/review-queue">To review</Link>, and the import can be undone.</span>
      </div>
    </Glass>

    <div className="pdf-pair">
      <Glass strong pad={16} className="rep-card">
        <div className="rep-head"><h2 className="card-h">Already in the app ✓</h2></div>
        {!matched.length ? <Empty>None of these lines were logged yet.</Empty> : <div className="dq-list">{matched.map((r) => line(r))}</div>}
      </Glass>
      <Glass strong pad={16} className="rep-card">
        <div className="rep-head"><h2 className="card-h">In the app, not on the statement <InfoTip text={`Movements on ${sorted.accounts.map((a) => a.name).join(' and ')} from ${sorted.from ? dShort(sorted.from) : '…'} to ${sorted.to ? dShort(sorted.to) : '…'} that no line matched. Maybe a typo in the amount, a charge the bank posts later, or one logged on the wrong card.`} /></h2></div>
        {!sorted.missing.length ? <Empty>Everything you logged in these dates is on the statement.</Empty> : <div className="dq-list">{sorted.missing.map((t) => <TxLine key={t.id} l={l} t={t} />)}</div>}
      </Glass>
    </div>
  </>;
}
