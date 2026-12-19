/**
 * Find & edit (v0.43): one filter over every movement — text, accounts, categories, types, dates,
 * amounts, tags and flags — that can be saved by name and used for bulk edits.
 */
import type { Transaction } from './schemas';
import { fold, triggerMatches } from './userRules';
import { reviewReason } from './dataquality';

export type Flag = 'to_review' | 'not_cleared' | 'no_category' | 'unneeded' | 'imported';
export const FLAG_LABEL: Record<Flag, string> = { to_review: 'To review', not_cleared: 'Not cleared', no_category: 'No category', unneeded: "Didn't need it", imported: 'Imported' };

export interface Filter {
  q: string;
  accountIds: string[];
  categoryIds: string[];
  kinds: Transaction['kind'][];
  from: string;
  to: string;
  /** Céntimos; null = no bound. */
  min: number | null;
  max: number | null;
  tags: string[];
  flags: Flag[];
}
export interface SavedFilter { id: string; name: string; filter: Filter }

export const EMPTY_FILTER: Filter = { q: '', accountIds: [], categoryIds: [], kinds: [], from: '', to: '', min: null, max: null, tags: [], flags: [] };
export const isEmptyFilter = (f: Filter) => JSON.stringify(f) === JSON.stringify(EMPTY_FILTER);

const amountOf = (t: Transaction) => (t.kind === 'adjustment' ? Math.abs(t.signedAmount) : t.amount);

export function matchesFilter(t: Transaction, f: Filter, catName: (id: string) => string = () => ''): boolean {
  if (f.from && t.date < f.from) return false;
  if (f.to && t.date > f.to) return false;
  if (f.kinds.length && !f.kinds.includes(t.kind)) return false;
  if (f.min !== null && amountOf(t) < f.min) return false;
  if (f.max !== null && amountOf(t) > f.max) return false;
  if (f.accountIds.length && !f.accountIds.some((id) => triggerMatches(t, { field: 'account', value: id }))) return false;
  if (f.categoryIds.length && !f.categoryIds.some((id) => triggerMatches(t, { field: 'category', value: id }))) return false;
  if (f.tags.length && !f.tags.every((g) => t.tags.includes(g))) return false;
  for (const fl of f.flags) {
    if (fl === 'to_review' && !reviewReason(t)) return false;
    if (fl === 'not_cleared' && t.cleared) return false;
    if (fl === 'no_category' && !triggerMatches(t, { field: 'category', value: '' })) return false;
    if (fl === 'unneeded' && !(t.kind === 'expense' && t.splits?.some((s) => s.unneeded))) return false;
    if (fl === 'imported' && !t.importRef && !t.importBatchId) return false;
  }
  if (f.q.trim()) {
    const words = fold(f.q).split(/\s+/).filter(Boolean);
    const cats = t.kind === 'expense' && t.splits?.length ? t.splits.map((s) => catName(s.categoryId)).join(' ') : 'categoryId' in t && t.categoryId ? catName(t.categoryId) : '';
    const hay = fold(`${t.description} ${t.notes} ${t.tags.join(' ')} ${cats} ${(amountOf(t) / 100).toFixed(0)}`);
    if (!words.every((w) => hay.includes(w))) return false;
  }
  return true;
}

export function findTxs(txs: Transaction[], f: Filter, catName?: (id: string) => string): Transaction[] {
  return txs.filter((t) => matchesFilter(t, f, catName)).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
}
