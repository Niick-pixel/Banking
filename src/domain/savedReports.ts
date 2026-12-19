/**
 * Your own reports (v0.40): a report is a saved query (what to measure, how to split it, over which
 * period, with which filters) plus how to draw it. Dashboards are ordered lists of saved reports.
 * Both live in synced preferences, so they follow you between devices. Built-in reports make the first
 * dashboard useful before you build anything.
 */
import { resolveRange, runQuery, topN, type Entry, type Labels, type Measure, type MonthRange, type QueryResult, type RangePreset, type Split } from './reportQuery';

export type ChartKind = 'table' | 'bar' | 'line' | 'area' | 'donut';
export type FilterField = 'category' | 'group' | 'place' | 'account' | 'tag' | 'description' | 'amount';
export type FilterOp = 'is' | 'is_not' | 'contains' | 'gte' | 'lte';
export interface ReportFilter { field: FilterField; op: FilterOp; value: string }

export interface ReportSpec {
  id: string;
  name: string;
  measure: Measure;
  split: Split;
  /** total: one number per split row; time: each row month by month. */
  mode: 'total' | 'time';
  chart: ChartKind;
  range: { preset: RangePreset; custom?: MonthRange };
  filters: ReportFilter[];
  /** How many rows before the rest fold into "Everything else" (0 = all). */
  top: number;
  legend: boolean;
  labels: boolean;
}

export type CardSize = 's' | 'm' | 'l';
export interface DashboardCard { reportId: string; size: CardSize }
export interface Dashboard { id: string; name: string; cards: DashboardCard[] }

export const FIELD_LABEL: Record<FilterField, string> = { category: 'Category', group: 'Group', place: 'Place', account: 'Account', tag: 'Tag', description: 'Description', amount: 'Amount (₡)' };
export const OP_LABEL: Record<FilterOp, string> = { is: 'is', is_not: 'is not', contains: 'contains', gte: 'at least', lte: 'at most' };
export const OPS_FOR: Record<FilterField, FilterOp[]> = {
  category: ['is', 'is_not'], group: ['is', 'is_not'], account: ['is', 'is_not'], tag: ['is', 'is_not'],
  place: ['contains', 'is', 'is_not'], description: ['contains', 'is', 'is_not'], amount: ['gte', 'lte'],
};

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

/** One filter as a predicate. Amount filters are in colones (whole units) against each row's amount. */
export function filterPredicate(f: ReportFilter, labels: Labels): (e: Entry) => boolean {
  const v = norm(f.value);
  const test = (actual: string) => (f.op === 'is' ? norm(actual) === v : f.op === 'is_not' ? norm(actual) !== v : norm(actual).includes(v));
  switch (f.field) {
    case 'category': return (e) => (f.op === 'is' ? (e.categoryId ?? '') === f.value : (e.categoryId ?? '') !== f.value);
    case 'account': return (e) => (f.op === 'is' ? e.accountId === f.value : e.accountId !== f.value);
    case 'group': return (e) => test(e.categoryId ? labels.category(e.categoryId)?.group ?? '' : '');
    case 'tag': return (e) => (f.op === 'is' ? e.tags.includes(f.value) : !e.tags.includes(f.value));
    case 'place': return (e) => test(e.description);
    case 'description': return (e) => test(e.description);
    case 'amount': {
      const n = Math.round(Number(f.value.replace(/[^\d.-]/g, '')) * 100);
      if (!Number.isFinite(n)) return () => true;
      return (e) => (f.op === 'gte' ? Math.abs(e.amount) >= n : Math.abs(e.amount) <= n);
    }
  }
}

/** All filters must match (an empty value is ignored). */
export function filtersPredicate(fs: ReportFilter[], labels: Labels): ((e: Entry) => boolean) | undefined {
  const ps = fs.filter((f) => f.value.trim() !== '').map((f) => filterPredicate(f, labels));
  return ps.length ? (e) => ps.every((p) => p(e)) : undefined;
}

export interface SpecResult extends QueryResult { range: MonthRange }

/** Run a saved report against today's data. */
export function runSpec(entries: Entry[], spec: ReportSpec, labels: Labels, today: string, first?: string): SpecResult {
  const range = resolveRange(spec.range.preset, today, first, spec.range.custom);
  const r = runQuery(entries, { range, measure: spec.measure, split: spec.mode === 'time' && spec.split === 'month' ? 'none' : spec.split, filter: filtersPredicate(spec.filters, labels) }, labels);
  return { ...r, rows: spec.top > 0 ? topN(r.rows, spec.top) : r.rows, range };
}

export const newSpec = (id: string): ReportSpec => ({
  id, name: 'New report', measure: 'living', split: 'category', mode: 'total', chart: 'bar',
  range: { preset: 'last-6' }, filters: [], top: 8, legend: true, labels: false,
});

/** Built-in reports (ids start with "b:"); they can be copied and edited, not changed in place. */
export const BUILTIN_REPORTS: ReportSpec[] = [
  { ...newSpec('b:groups'), name: 'Living costs by group', split: 'group', chart: 'donut', range: { preset: 'this-month' } },
  { ...newSpec('b:trend'), name: 'Spending by group, month by month', split: 'group', mode: 'time', chart: 'bar', range: { preset: 'last-6' } },
  { ...newSpec('b:net'), name: 'Earned − spent per month', measure: 'net', split: 'month', mode: 'total', chart: 'line', range: { preset: 'last-12' }, legend: false },
  { ...newSpec('b:places'), name: 'Top places', split: 'place', chart: 'table', range: { preset: 'last-3' }, top: 10 },
  { ...newSpec('b:income'), name: 'Income by source', measure: 'income', split: 'category', chart: 'donut', range: { preset: 'ytd' } },
  { ...newSpec('b:weekday'), name: 'Spending by weekday', split: 'weekday', chart: 'bar', range: { preset: 'last-3' }, top: 0, legend: false },
];

export const DEFAULT_DASHBOARD: Dashboard = {
  id: 'd:main', name: 'My dashboard',
  cards: [{ reportId: 'b:groups', size: 's' }, { reportId: 'b:net', size: 'm' }, { reportId: 'b:trend', size: 'l' }, { reportId: 'b:places', size: 'm' }, { reportId: 'b:income', size: 's' }],
};

/** Move a card up/down in a dashboard (returns a new dashboard). */
export function moveCard(d: Dashboard, index: number, by: number): Dashboard {
  const to = index + by;
  if (to < 0 || to >= d.cards.length) return d;
  const cards = [...d.cards];
  const [c] = cards.splice(index, 1);
  cards.splice(to, 0, c!);
  return { ...d, cards };
}
