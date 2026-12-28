/**
 * Your own rules (v0.43): "when a movement looks like this, do that". Triggers look at the description,
 * amount, account, type, weekday and category; actions set the category, add a tag, rename, add a note,
 * flag it as unneeded, split it, or mark it reviewed. Rules run in a fixed order (top to bottom), a rule
 * can stop the ones below it, and running the rules twice gives the same result as running them once.
 * Pure: no database here — the pages preview and then save through the repo.
 */
import type { Transaction } from './schemas';

export type TextOp = 'word' | 'contains' | 'starts' | 'ends' | 'is' | 'regex';
export type NumOp = 'gt' | 'lt' | 'between' | 'is';
export type Trigger =
  | { field: 'description'; op: TextOp; value: string }
  | { field: 'notes'; op: TextOp; value: string }
  | { field: 'amount'; op: NumOp; value: number; value2?: number }
  | { field: 'account'; value: string }
  | { field: 'kind'; value: Transaction['kind'] }
  | { field: 'weekday'; days: number[] }
  | { field: 'category'; value: string | '' }
  | { field: 'tag'; value: string };

export type Action =
  | { type: 'category'; categoryId: string }
  | { type: 'tag'; tag: string }
  | { type: 'rename'; description: string }
  | { type: 'note'; text: string }
  | { type: 'unneeded' }
  | { type: 'split'; lines: { categoryId: string; pct: number }[] }
  | { type: 'reviewed' }
  /** Household (v0.63): who it was for. */
  | { type: 'who'; who: 'mine' | 'hers' | 'shared' };

export interface UserRule {
  id: string;
  name: string;
  active: boolean;
  /** all = every trigger must match; any = at least one. */
  match: 'all' | 'any';
  triggers: Trigger[];
  actions: Action[];
  /** Don't run the rules below this one on a movement it matched. */
  stop: boolean;
  /** Run on movements brought in by a bank statement import. */
  onImport: boolean;
  createdAt: number;
}

export const TRIGGER_LABEL: Record<Trigger['field'], string> = {
  description: 'Description', notes: 'Notes', amount: 'Amount', account: 'Account', kind: 'Type', weekday: 'Weekday', category: 'Category', tag: 'Tag',
};
export const ACTION_LABEL: Record<Action['type'], string> = {
  category: 'Set category', tag: 'Add tag', rename: 'Rename', note: 'Add a note', unneeded: "Flag as didn't need it", split: 'Split by %', reviewed: 'Mark reviewed', who: 'Set who (Household)',
};
export const TEXT_OP_LABEL: Record<TextOp, string> = { word: 'has the word', contains: 'contains', starts: 'starts with', ends: 'ends with', is: 'is exactly', regex: 'matches pattern' };
export const NUM_OP_LABEL: Record<NumOp, string> = { gt: 'more than', lt: 'less than', between: 'between', is: 'exactly' };

/** Accent- and case-insensitive text, so "Café" matches "cafe". */
export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

const amountOf = (t: Transaction) => (t.kind === 'adjustment' ? Math.abs(t.signedAmount) : t.amount);
const accountsOf = (t: Transaction): string[] => [
  ...('from' in t ? [t.from.accountId] : []), ...('to' in t ? [t.to.accountId] : []), ...(t.kind === 'adjustment' ? [t.side.accountId] : []),
];
const categoriesOf = (t: Transaction): string[] => (t.kind === 'expense' && t.splits?.length ? t.splits.map((s) => s.categoryId) : 'categoryId' in t && t.categoryId ? [t.categoryId] : []);

export function textMatch(hay: string, op: TextOp, needle: string): boolean {
  if (op === 'regex') { try { return new RegExp(needle, 'i').test(hay); } catch { return false; } }
  const h = fold(hay), n = fold(needle);
  if (!n) return false;
  // Whole words only: "uber" finds "UBER *EATS" but not "SUPER".
  if (op === 'word') return new RegExp(`(^|[^a-z0-9])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(h);
  return op === 'contains' ? h.includes(n) : op === 'starts' ? h.startsWith(n) : op === 'ends' ? h.endsWith(n) : h === n;
}

/** A pattern that can't compile is reported here so the editor can say so before saving. */
export const badPattern = (s: string) => { try { new RegExp(s, 'i'); return null; } catch (e) { return e instanceof Error ? e.message : 'Invalid pattern'; } };

export function triggerMatches(t: Transaction, tr: Trigger): boolean {
  switch (tr.field) {
    case 'description': return textMatch(t.description, tr.op, tr.value);
    case 'notes': return textMatch(t.notes, tr.op, tr.value);
    case 'amount': {
      const a = amountOf(t);
      return tr.op === 'gt' ? a > tr.value : tr.op === 'lt' ? a < tr.value : tr.op === 'is' ? a === tr.value : a >= Math.min(tr.value, tr.value2 ?? tr.value) && a <= Math.max(tr.value, tr.value2 ?? tr.value);
    }
    case 'account': return accountsOf(t).includes(tr.value);
    case 'kind': return t.kind === tr.value;
    case 'weekday': return tr.days.includes(new Date(`${t.date}T00:00:00Z`).getUTCDay());
    case 'category': return tr.value === '' ? categoriesOf(t).length === 0 : categoriesOf(t).includes(tr.value);
    case 'tag': return t.tags.includes(tr.value);
  }
}

export function ruleMatches(t: Transaction, r: UserRule): boolean {
  if (!r.triggers.length) return false;
  return r.match === 'all' ? r.triggers.every((tr) => triggerMatches(t, tr)) : r.triggers.some((tr) => triggerMatches(t, tr));
}

/** Split an amount by percentages, exactly: rounding goes to the last line so the lines add up to the total. */
export function splitAmount(amount: number, pcts: number[]): number[] {
  const sum = pcts.reduce((s, p) => s + p, 0) || 1;
  const out = pcts.map((p) => Math.floor((amount * p) / sum));
  out[out.length - 1]! += amount - out.reduce((s, x) => s + x, 0);
  return out;
}

/** Apply one action. Every action is idempotent: applying it twice equals applying it once. */
export function applyAction(t: Transaction, a: Action): Transaction {
  switch (a.type) {
    case 'category':
      if (t.kind === 'expense') return { ...t, categoryId: a.categoryId, splits: undefined };
      if (t.kind === 'income' || t.kind === 'savings' || t.kind === 'debt_payment' || t.kind === 'transfer') return { ...t, categoryId: a.categoryId } as Transaction;
      return t;
    case 'tag': return a.tag && !t.tags.includes(a.tag) ? { ...t, tags: [...t.tags, a.tag] } : t;
    case 'rename': return a.description.trim() ? { ...t, description: a.description.trim() } : t;
    case 'note': return a.text.trim() && !t.notes.includes(a.text.trim()) ? { ...t, notes: t.notes ? `${t.notes} · ${a.text.trim()}` : a.text.trim() } : t;
    case 'unneeded': {
      if (t.kind !== 'expense') return t;
      if (t.splits?.length) return t.splits.every((s) => s.unneeded) ? t : { ...t, splits: t.splits.map((s) => ({ ...s, unneeded: true })) };
      return t.categoryId ? { ...t, categoryId: undefined, splits: [{ categoryId: t.categoryId, amount: t.amount, unneeded: true }] } : t;
    }
    case 'split': {
      if (t.kind !== 'expense' || !a.lines.length || a.lines.some((l) => !l.categoryId || l.pct <= 0)) return t;
      const amounts = splitAmount(t.amount, a.lines.map((l) => l.pct));
      const splits = a.lines.map((l, i) => ({ categoryId: l.categoryId, amount: amounts[i]! })).filter((s) => s.amount > 0);
      return splits.length === 1 ? { ...t, categoryId: splits[0]!.categoryId, splits: undefined } : { ...t, categoryId: undefined, splits };
    }
    case 'reviewed': return t.reviewed === false ? { ...t, reviewed: true } : t;
    case 'who': return t.who === a.who ? t : { ...t, who: a.who };
  }
}

export interface RuleResult { tx: Transaction; fired: string[]; changed: boolean }

/**
 * Run the active rules, top to bottom, on one movement. Each later rule sees what the earlier ones did.
 * `onlyImport` limits the run to rules that are set to run on imports.
 */
export function applyRules(t: Transaction, rules: UserRule[], opts: { onlyImport?: boolean } = {}): RuleResult {
  let cur = t;
  const fired: string[] = [];
  for (const r of rules) {
    if (!r.active || (opts.onlyImport && !r.onImport)) continue;
    if (!ruleMatches(cur, r)) continue;
    fired.push(r.id);
    for (const a of r.actions) cur = applyAction(cur, a);
    if (r.stop) break;
  }
  return { tx: cur, fired, changed: !sameTx(cur, t) };
}

const sameTx = (a: Transaction, b: Transaction) => JSON.stringify(strip(a)) === JSON.stringify(strip(b));
const strip = (t: Transaction) => { const { updatedAt: _u, ...rest } = t; return Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined).sort(([x], [y]) => x.localeCompare(y))); };

export interface Change { before: Transaction; after: Transaction; fired: string[] }

/** What running these rules over past movements would change (nothing is saved). */
export function previewRules(txs: Transaction[], rules: UserRule[], opts: { from?: string; to?: string } = {}): Change[] {
  const out: Change[] = [];
  for (const t of txs) {
    if (opts.from && t.date < opts.from) continue;
    if (opts.to && t.date > opts.to) continue;
    const r = applyRules(t, rules);
    if (r.changed) out.push({ before: t, after: r.tx, fired: r.fired });
  }
  return out;
}

/** A rule suggested from a movement you just recategorized: "description contains <merchant>" → that category. */
export function ruleFromExample(t: Transaction, categoryId: string, id: string, now: number): UserRule {
  const merchant = t.description.replace(/\d{3,}/g, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, 3).join(' ');
  return { id, name: `${merchant} → category`, active: true, match: 'all', triggers: [{ field: 'description', op: 'contains', value: merchant }, { field: 'kind', value: t.kind }], actions: [{ type: 'category', categoryId }], stop: false, onImport: true, createdAt: now };
}

/** One-line summary of a rule, for lists. */
export function describeRule(r: UserRule, names: { account: (id: string) => string; category: (id: string) => string }): string {
  const tr = r.triggers.map((x) => {
    switch (x.field) {
      case 'description': case 'notes': return `${TRIGGER_LABEL[x.field].toLowerCase()} ${TEXT_OP_LABEL[x.op]} “${x.value}”`;
      case 'amount': return `amount ${NUM_OP_LABEL[x.op]} ₡${(x.value / 100).toLocaleString('en-US')}${x.op === 'between' ? ` and ₡${((x.value2 ?? 0) / 100).toLocaleString('en-US')}` : ''}`;
      case 'account': return `account is ${names.account(x.value)}`;
      case 'kind': return `type is ${x.value.replace('_', ' ')}`;
      case 'weekday': return `on ${x.days.map((d) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]).join('/')}`;
      case 'category': return x.value ? `category is ${names.category(x.value)}` : 'has no category';
      case 'tag': return `tagged “${x.value}”`;
    }
  }).join(r.match === 'all' ? ' and ' : ' or ');
  const ac = r.actions.map((a) => {
    switch (a.type) {
      case 'category': return `category → ${names.category(a.categoryId)}`;
      case 'tag': return `tag “${a.tag}”`;
      case 'rename': return `rename to “${a.description}”`;
      case 'note': return `note “${a.text}”`;
      case 'unneeded': return "didn't need it";
      case 'split': return `split ${a.lines.map((l) => `${l.pct}% ${names.category(l.categoryId)}`).join(' / ')}`;
      case 'reviewed': return 'mark reviewed';
      case 'who': return `who → ${a.who === 'mine' ? 'you' : a.who === 'hers' ? 'partner' : 'shared'}`;
    }
  }).join(', ');
  return `When ${tr || '…'}: ${ac || '…'}${r.stop ? ' (then stop)' : ''}`;
}
