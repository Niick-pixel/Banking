/**
 * The reports engine (v0.39). Every report is one query over the same rows, so they all agree with
 * each other and with Home and Budget:
 *
 *   entriesOf()   the journal's income and living-cost postings as flat rows (one per category line),
 *                 built with exactly the rules monthlyFlows uses: income rows sum to MonthFlow.income,
 *                 living rows sum to MonthFlow.expenses. Card payments, savings, loans, people and stock
 *                 are not rows: they're money moving, not money earned or consumed.
 *   runQuery()    filter → split (category, group, place, account, month, weekday, tag) → measure
 *                 (living, income, net) over a month range, with a per-month breakdown for trends.
 *   resolveRange  "live" ranges (this month, last 6 months, year to date…) that move with today,
 *                 or a fixed from/to.
 *   cashFlowSankey  where the money came from and where it went, balanced to the colón.
 *
 * Amounts are colones in céntimos, like everywhere else.
 */
import type { Transaction } from './schemas';
import { postingsOf } from './journal';
import { classify, ruleContextOf } from './rules';
import { emptyFlow, type FlowContext, type MonthFlow } from './ledger';
import { placeKey } from './reportData';

export type EntryKind = 'income' | 'living';

export interface Entry {
  txId: string;
  date: string;
  month: string;
  kind: EntryKind;
  /** Positive = earned (income) or consumed (living). A refund is a negative living row. */
  amount: number;
  categoryId?: string;
  accountId: string;
  description: string;
  /** Grouping key for places ("WALMART escazu" and "Walmart" match). Empty when there's no description. */
  place: string;
  tags: string[];
  /** Interest or fees (the rule book's cost of debt). */
  costOfDebt: boolean;
  /** Imported month total with no real day: left out of day and weekday views. */
  estimated: boolean;
}

/** One row per income or living-cost posting, converted to colones. Mirrors monthlyFlows exactly. */
export function entriesOf(txs: Transaction[], ctx: FlowContext): Entry[] {
  const rctx = ruleContextOf(ctx);
  const out: Entry[] = [];
  for (const tx of txs) {
    const conv = (amt: number) => (ctx.toBase ? ctx.toBase(amt, tx) : tx.currency === 'CRC' ? amt : undefined);
    if (conv(1) === undefined && tx.currency !== 'CRC') continue;
    const type = classify(tx, rctx);
    if (type === 'card_payment') continue; // paying a card (even logged as an expense) is never living cost
    const side = tx.kind === 'income' || tx.kind === 'debt_draw' ? tx.to : tx.kind === 'adjustment' ? tx.side : tx.from;
    for (const p of postingsOf(tx, ctx)) {
      if (p.currency !== tx.currency) continue;
      if (p.book !== 'income' && p.book !== 'expense') continue;
      const a = conv(p.amount) ?? 0;
      const categoryId = p.key.startsWith('cat:') ? p.key.slice(4) : undefined;
      out.push({
        txId: tx.id, date: tx.date, month: tx.date.slice(0, 7),
        kind: p.book === 'income' ? 'income' : 'living',
        amount: p.book === 'income' ? -a : a,
        categoryId: categoryId && categoryId !== 'uncategorized' ? categoryId : undefined,
        accountId: side.accountId, description: tx.description ?? '', place: placeKey(tx.description ?? ''),
        tags: tx.tags, costOfDebt: type === 'cost_of_debt' || tx.kind === 'debt_payment', estimated: !!tx.dateEstimated,
      });
    }
  }
  return out;
}

// ── Month ranges ────────────────────────────────────────────────────────────

export const shiftMk = (mk: string, n: number) => {
  const [y, m] = mk.split('-').map(Number) as [number, number];
  const i = y * 12 + m - 1 + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
};

export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from; m <= to && out.length < 600; m = shiftMk(m, 1)) out.push(m);
  return out;
}

export type RangePreset = 'this-month' | 'last-month' | 'last-3' | 'last-6' | 'last-12' | 'ytd' | 'last-year' | 'all' | 'custom';
export interface MonthRange { from: string; to: string }

export const RANGE_LABEL: Record<RangePreset, string> = {
  'this-month': 'This month', 'last-month': 'Last month', 'last-3': 'Last 3 months', 'last-6': 'Last 6 months',
  'last-12': 'Last 12 months', ytd: 'Year to date', 'last-year': 'Last year', all: 'All time', custom: 'Custom',
};

/**
 * A live range moves with today ("last 6 months" includes this month). `first` is your first month with
 * data, for "all time"; `custom` uses the fixed range given.
 */
export function resolveRange(preset: RangePreset, today: string, first?: string, custom?: MonthRange): MonthRange {
  const now = today.slice(0, 7), y = now.slice(0, 4);
  switch (preset) {
    case 'this-month': return { from: now, to: now };
    case 'last-month': return { from: shiftMk(now, -1), to: shiftMk(now, -1) };
    case 'last-3': return { from: shiftMk(now, -2), to: now };
    case 'last-6': return { from: shiftMk(now, -5), to: now };
    case 'last-12': return { from: shiftMk(now, -11), to: now };
    case 'ytd': return { from: `${y}-01`, to: now };
    case 'last-year': return { from: `${Number(y) - 1}-01`, to: `${Number(y) - 1}-12` };
    case 'all': return { from: first && first < now ? first : now, to: now };
    case 'custom': return custom && custom.from <= custom.to ? custom : { from: now, to: now };
  }
}

/** The same-length range just before `r` (for "vs previous period"). */
export function previousRange(r: MonthRange): MonthRange {
  const n = monthsBetween(r.from, r.to).length;
  return { from: shiftMk(r.from, -n), to: shiftMk(r.from, -1) };
}

// ── Queries ─────────────────────────────────────────────────────────────────

export type Split = 'none' | 'category' | 'group' | 'place' | 'account' | 'month' | 'weekday' | 'tag';
export type Measure = 'living' | 'income' | 'net';

export interface Query {
  range: MonthRange;
  measure: Measure;
  split: Split;
  filter?: (e: Entry) => boolean;
}

export interface Labels {
  category: (id: string) => { name: string; group?: string } | undefined;
  account: (id: string) => { name: string } | undefined;
}

export interface QueryRow { key: string; label: string; total: number; count: number; byMonth: Map<string, number> }
export interface QueryResult { rows: QueryRow[]; months: string[]; total: number; count: number }

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** Where a row goes for a split. Returns [key, label]; null leaves it out (a weekday of an undated row). */
export function splitKey(e: Entry, split: Split, labels: Labels): [string, string] | null {
  switch (split) {
    case 'none': return ['all', 'Total'];
    case 'category': return e.categoryId ? [e.categoryId, labels.category(e.categoryId)?.name ?? 'Deleted category'] : ['-', 'No category'];
    case 'group': { const g = e.categoryId ? labels.category(e.categoryId)?.group : undefined; return g ? [g, g] : ['-', 'No group']; }
    case 'place': return e.place ? [e.place, e.description.trim()] : ['-', 'No description'];
    case 'account': return [e.accountId, labels.account(e.accountId)?.name ?? 'Account'];
    case 'month': return [e.month, e.month];
    case 'weekday': {
      if (e.estimated) return null;
      const d = new Date(`${e.date}T12:00:00Z`).getUTCDay();
      const i = (d + 6) % 7;
      return [String(i), WEEKDAYS[i]!];
    }
    case 'tag': { const t = e.tags.find((x) => !['refund', 'card-charge', 'settled', 'lending'].includes(x)); return t ? [t, t] : ['-', 'No tag']; }
  }
}

const signed = (e: Entry, m: Measure) => (m === 'net' ? (e.kind === 'income' ? e.amount : -e.amount) : e.kind === m ? e.amount : 0);

export function runQuery(entries: Entry[], q: Query, labels: Labels): QueryResult {
  const months = monthsBetween(q.range.from, q.range.to);
  const rows = new Map<string, QueryRow>();
  let total = 0, count = 0;
  for (const e of entries) {
    if (e.month < q.range.from || e.month > q.range.to) continue;
    if (q.measure !== 'net' && e.kind !== q.measure) continue;
    if (q.filter && !q.filter(e)) continue;
    const k = splitKey(e, q.split, labels);
    if (!k) continue;
    const v = signed(e, q.measure);
    let r = rows.get(k[0]);
    if (!r) rows.set(k[0], (r = { key: k[0], label: k[1], total: 0, count: 0, byMonth: new Map() }));
    r.total += v; r.count++;
    r.byMonth.set(e.month, (r.byMonth.get(e.month) ?? 0) + v);
    total += v; count++;
  }
  const sorted = [...rows.values()].filter((r) => r.total !== 0 || r.count > 0);
  if (q.split === 'month') sorted.sort((a, b) => a.key.localeCompare(b.key));
  else if (q.split === 'weekday') sorted.sort((a, b) => Number(a.key) - Number(b.key));
  else sorted.sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
  return { rows: sorted, months, total, count };
}

/** Rows past the first `n` folded into one "Everything else" row (for charts with a few colours). */
export function topN(rows: QueryRow[], n: number, label = 'Everything else'): QueryRow[] {
  if (rows.length <= n + 1) return rows;
  const rest: QueryRow = { key: '__rest', label, total: 0, count: 0, byMonth: new Map() };
  for (const r of rows.slice(n)) {
    rest.total += r.total; rest.count += r.count;
    for (const [m, v] of r.byMonth) rest.byMonth.set(m, (rest.byMonth.get(m) ?? 0) + v);
  }
  return [...rows.slice(0, n), rest];
}

// ── Month flows over a range ────────────────────────────────────────────────

/** All MonthFlow fields added up over the range (byCategory and livingByCategory merged). */
export function sumFlows(flows: Map<string, MonthFlow>, r: MonthRange): MonthFlow {
  const t = emptyFlow(`${r.from}..${r.to}`);
  for (const mk of monthsBetween(r.from, r.to)) {
    const f = flows.get(mk);
    if (!f) continue;
    const acc = t as unknown as Record<string, number>, add = f as unknown as Record<string, number>;
    for (const k of Object.keys(acc)) if (typeof acc[k] === 'number') acc[k] = acc[k]! + (add[k] ?? 0);
    for (const [c, v] of f.byCategory) t.byCategory.set(c, (t.byCategory.get(c) ?? 0) + v);
    for (const [c, v] of f.livingByCategory ?? []) t.livingByCategory.set(c, (t.livingByCategory.get(c) ?? 0) + v);
  }
  return t;
}

// ── Cash flow Sankey ────────────────────────────────────────────────────────

export interface FlowItem { key: string; label: string; value: number; tone: 'income' | 'living' | 'saved' | 'debt' | 'free' | 'other' }
export interface CashFlow { ins: FlowItem[]; outs: FlowItem[]; total: number; income: number; living: number; saved: number; free: number; savingsRate: number }

/**
 * Where the money came from (left) and where it went (right). Built from the same identity as free cash:
 *   income + borrowed = living + saved + invested + debt paid + lent + left over.
 * Anything negative changes side (a month you took from savings shows "From savings" on the left), so the
 * two sides always add up to the same total.
 */
export function cashFlowSankey(f: MonthFlow, entries: Entry[], r: MonthRange, labels: Labels): CashFlow {
  const ins: FlowItem[] = [], outs: FlowItem[] = [];
  const add = (side: 'in' | 'out', item: FlowItem, flipLabel: string) => {
    if (!item.value) return;
    const pos = item.value > 0;
    const target = (side === 'in') === pos ? ins : outs;
    target.push(pos ? item : { ...item, label: flipLabel, value: -item.value });
  };
  const inc = runQuery(entries, { range: r, measure: 'income', split: 'category' }, labels);
  for (const row of inc.rows) add('in', { key: `in:${row.key}`, label: row.label === 'No category' ? 'Other income' : row.label, value: row.total, tone: 'income' }, `${row.label} (returned)`);
  const borrowed = f.loanDrawn + f.peopleReceived;
  add('in', { key: 'borrowed', label: 'Borrowed', value: borrowed, tone: 'debt' }, 'Borrowed (returned)');
  const liv = runQuery(entries, { range: r, measure: 'living', split: 'group' }, labels);
  for (const row of liv.rows) add('out', { key: `grp:${row.key}`, label: row.label, value: row.total, tone: 'living' }, `${row.label} refunds`);
  add('out', { key: 'saved', label: 'Saved', value: f.saved, tone: 'saved' }, 'From savings');
  add('out', { key: 'stock', label: 'Bought to resell', value: f.invested, tone: 'other' }, 'Stock sold');
  add('out', { key: 'debt', label: 'Debt paid', value: f.loanPaid + f.cardPaidPreApp, tone: 'debt' }, 'Debt (credited)');
  add('out', { key: 'lent', label: 'Lent out', value: f.lentNet, tone: 'other' }, 'Paid back to me');
  add('out', { key: 'free', label: 'Left over', value: f.freeCash, tone: 'free' }, 'From your balance');
  const total = ins.reduce((s, x) => s + x.value, 0);
  return { ins, outs, total, income: f.income, living: f.expenses, saved: f.saved, free: f.freeCash, savingsRate: f.income > 0 ? f.saved / f.income : 0 };
}

// ── Steadiness, heatmap ─────────────────────────────────────────────────────

const median = (xs: number[]) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); const h = s.length >> 1; return s.length % 2 ? s[h]! : (s[h - 1]! + s[h]!) / 2; };

/**
 * How steady a series is: median absolute deviation ÷ median (0 = the same every month).
 * Under 10% steady, under 30% varies, above that irregular.
 */
export function steadiness(values: number[]): { median: number; spread: number; label: 'Steady' | 'Varies' | 'Irregular' | '—' } {
  const v = values.filter((x) => x > 0);
  if (v.length < 2) return { median: median(v), spread: 0, label: '—' };
  const m = median(v);
  const mad = median(v.map((x) => Math.abs(x - m)));
  const spread = m ? mad / m : 0;
  return { median: m, spread, label: spread < 0.1 ? 'Steady' : spread < 0.3 ? 'Varies' : 'Irregular' };
}

export interface HeatDay { date: string; amount: number; level: 0 | 1 | 2 | 3 | 4 }

/** Living costs per real day in [from, to] (ISO dates), with a 0–4 level by quartile of the spending days. */
export function spendingByDay(entries: Entry[], from: string, to: string): { days: HeatDay[]; noSpend: number; max: number } {
  const byDay = new Map<string, number>();
  for (const e of entries) if (e.kind === 'living' && !e.estimated && e.date >= from && e.date <= to) byDay.set(e.date, (byDay.get(e.date) ?? 0) + e.amount);
  const pos = [...byDay.values()].filter((v) => v > 0).sort((a, b) => a - b);
  const q = (p: number) => pos[Math.min(pos.length - 1, Math.floor(p * pos.length))] ?? 0;
  const [q1, q2, q3] = [q(0.25), q(0.5), q(0.75)];
  const days: HeatDay[] = [];
  let noSpend = 0;
  for (let d = new Date(`${from}T00:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    const iso = d.toISOString().slice(0, 10);
    const amount = byDay.get(iso) ?? 0;
    if (amount <= 0) noSpend++;
    days.push({ date: iso, amount, level: amount <= 0 ? 0 : amount <= q1 ? 1 : amount <= q2 ? 2 : amount <= q3 ? 3 : 4 });
  }
  return { days, noSpend, max: pos.at(-1) ?? 0 };
}

/** Rows to CSV (RFC 4180 quoting). First row is the header. */
export function toCsv(rows: (string | number)[][]): string {
  const cell = (v: string | number) => { const s = String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return rows.map((r) => r.map(cell).join(',')).join('\n');
}

/** Céntimos → colones with 2 decimals, for CSV. */
export const csvMoney = (n: number) => (n / 100).toFixed(2);
