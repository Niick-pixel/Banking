/**
 * Shared pieces for the data-quality pages (v0.43): one movement row, its signed amount, and a
 * category picker, so To review, Find & edit, Rules, Reconcile and Import all read the same.
 */
import type { ReactNode } from 'react';
import type { Ledger } from '../../app/data';
import type { Category, Transaction } from '../../domain/schemas';
import { formatMoney } from '../../lib/money';

const MS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dShort = (iso: string) => `${Number(iso.slice(8, 10))} ${MS[Number(iso.slice(5, 7)) - 1]}${iso.slice(0, 4) !== new Date().toISOString().slice(0, 4) ? ` ${iso.slice(2, 4)}` : ''}`;

/** + for money in, − for money out, nothing for moves between your own places. */
export function signOf(t: Transaction): 1 | -1 | 0 {
  if (t.kind === 'income' || t.kind === 'debt_draw') return 1;
  if (t.kind === 'expense' || t.kind === 'debt_payment') return -1;
  if (t.kind === 'adjustment') return t.signedAmount > 0 ? 1 : -1;
  return 0;
}
export const amountOf = (t: Transaction) => (t.kind === 'adjustment' ? Math.abs(t.signedAmount) : t.amount);

export function Amount({ t, value }: { t?: Transaction; value?: number }) {
  const v = value ?? (t ? signOf(t) * amountOf(t) : 0);
  const s = t && value === undefined ? signOf(t) : Math.sign(v);
  const money = formatMoney(Math.abs(v || (t ? amountOf(t) : 0)), t?.currency ?? 'CRC', { decimals: 0 });
  return <span className="money dq-amt" style={{ color: s > 0 ? 'var(--income)' : s < 0 ? 'var(--text)' : 'var(--text-3)' }}>{s > 0 ? '+' : s < 0 ? '−' : ''}{money}</span>;
}

export function catLabel(l: Pick<Ledger, 'category'>, t: Transaction): string {
  if (t.kind === 'expense' && t.splits?.length) return t.splits.length === 1 ? `${l.category.get(t.splits[0]!.categoryId)?.name ?? '—'}${t.splits[0]!.unneeded ? ' · didn’t need' : ''}` : `Split · ${t.splits.length} lines`;
  return 'categoryId' in t && t.categoryId ? l.category.get(t.categoryId)?.name ?? '—' : t.kind === 'transfer' ? 'Between accounts' : t.kind === 'adjustment' ? 'Correction' : 'No category';
}

export function accLabel(l: Pick<Ledger, 'account'>, t: Transaction): string {
  const n = (id: string) => l.account.get(id)?.name ?? '?';
  if ('from' in t && 'to' in t) return `${n(t.from.accountId)} → ${n(t.to.accountId)}`;
  if ('from' in t) return n(t.from.accountId);
  if ('to' in t) return n(t.to.accountId);
  return n(t.side.accountId);
}

/** One movement on one line: date, description, category · account, amount, then any controls. */
export function TxLine({ l, t, lead, children, sub, amount }: { l: Pick<Ledger, 'category' | 'account'>; t: Transaction; lead?: ReactNode; children?: ReactNode; sub?: ReactNode; amount?: ReactNode }) {
  return (
    <div className="dq-line">
      {lead}
      <span className="dq-date small faint">{dShort(t.date)}</span>
      <span className="dq-main"><b className="dq-desc">{t.description || '—'}</b><span className="small faint dq-meta">{catLabel(l, t)} · {accLabel(l, t)}{sub ? <> · {sub}</> : null}</span></span>
      {amount ?? <Amount t={t} />}
      {children && <span className="dq-ctl">{children}</span>}
    </div>
  );
}

/** Categories grouped the way Budget shows them. */
export function CategorySelect({ categories, value, onChange, id, label, placeholder = 'Category…', groups }: { categories: Category[]; value: string; onChange: (v: string) => void; id?: string; label: string; placeholder?: string; groups?: Category['group'][] }) {
  const live = categories.filter((c) => !c.archived && (!groups || groups.includes(c.group)));
  const by = new Map<string, Category[]>();
  for (const c of live) by.set(c.group, [...(by.get(c.group) ?? []), c]);
  return (
    <select id={id} aria-label={label} className="input" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder}</option>
      {[...by].map(([g, cs]) => <optgroup key={g} label={g}>{cs.sort((a, b) => a.name.localeCompare(b.name)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>)}
    </select>
  );
}

/** Which categories make sense for a movement type. */
export const groupsFor = (k: Transaction['kind']): Category['group'][] | undefined =>
  k === 'expense' ? ['Fixed', 'Living', 'Discretionary', 'Debt Service'] : k === 'income' ? ['Income'] : k === 'savings' ? ['Savings'] : k === 'debt_payment' ? ['Debt Service'] : undefined;
