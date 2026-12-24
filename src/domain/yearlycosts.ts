/**
 * Yearly costs (Plan → Yearly costs): what comes once or a few times a year (marchamo, RTV, insurance,
 * school, a yearly subscription, property tax, a domain renewal). Found in the history (the same
 * description, or a category, paid again about twelve months later) and in recurring items with a yearly
 * schedule, plus the ones you add yourself. The "1/12 plan": put a twelfth of the year's total aside each
 * month, so every cost has its money ready when it falls due.
 *
 * Amounts are colones (integer céntimos). Pure; the page reads the ledger and the preference.
 */
import type { Category, RecurringRule, Transaction } from './schemas';
import { templateAmount } from './recurring';
import { daysInMonth, type ISODate } from '../lib/dates';

export interface YearlyCost {
  id: string;
  name: string;
  /** Each time it is paid. */
  amount: number;
  /** Months (1–12) it falls due in. */
  months: number[];
  /** Day of the month it falls due (1–31, clamped to the month's end). */
  day: number;
  /** The fund that holds its money: "accountId" or "accountId|potId". */
  fund?: string;
  note?: string;
  source: 'mine' | 'history' | 'recurring';
  categoryId?: string;
  /** History: the last time it was paid. */
  lastPaid?: ISODate;
}

/** What is stored in the preference: your own costs, and the found ones you removed (by id). */
export interface YearlyCostsPref { items: YearlyCost[]; hidden: string[] }

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[0-9#*/.,:;()_-]+/g, ' ').replace(/\s+/g, ' ').trim();
const dayNum = (d: ISODate) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;
function median(xs: number[]) { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2); }
const title = (s: string) => s.replace(/\s+/g, ' ').trim().replace(/^./, (c) => c.toUpperCase());

/** Words that mark a category as a yearly one, so its payments are grouped by category rather than description. */
export const YEARLY_WORDS = /marchamo|riteve|rtv|revision tecnica|insurance|seguro|matricula|school|tuition|colegio|escuela|impuesto|property tax|bienes inmuebles|territorial|domain|dominio|annual|anual|yearly|renewal|renovacion/i;

/**
 * Costs paid about once a year (or a few times, each about twelve months after the last): two payments
 * 330–400 days apart, at most 4 a year, with the latest one in the last 14 months.
 */
export function detectFromHistory(txs: Transaction[], categories: Category[], today: ISODate): YearlyCost[] {
  const cat = new Map(categories.map((c) => [c.id, c]));
  const groups = new Map<string, { label: string; categoryId?: string; rows: { date: ISODate; amount: number }[] }>();
  for (const t of txs) {
    if (t.kind !== 'expense' || t.currency !== 'CRC' || t.date > today || t.installmentPlanId || t.tags.includes('migrated-summary')) continue;
    const c = t.categoryId ? cat.get(t.categoryId) : undefined;
    const byCat = !!c && YEARLY_WORDS.test(norm(c.name));
    const key = byCat ? `cat:${c!.id}` : t.description ? `d:${norm(t.description)}` : '';
    if (!key || key === 'd:') continue;
    const g = groups.get(key) ?? { label: byCat ? c!.name : title(t.description), categoryId: t.categoryId, rows: [] };
    g.rows.push({ date: t.date, amount: t.amount });
    groups.set(key, g);
  }
  const out: YearlyCost[] = [];
  for (const [key, g] of groups) {
    if (g.rows.length < 2) continue;
    const rows = g.rows.sort((a, b) => a.date.localeCompare(b.date));
    const span = dayNum(rows.at(-1)!.date) - dayNum(rows[0]!.date);
    if (span < 300) continue;
    const perYear = rows.length / (span / 365.25 + 1);
    if (perYear > 4) continue;
    const yearly = rows.filter((r) => rows.some((o) => { const gap = Math.abs(dayNum(o.date) - dayNum(r.date)); return gap >= 330 && gap <= 400; }));
    if (!yearly.length) continue;
    const last = rows.at(-1)!;
    if (dayNum(today) - dayNum(last.date) > 425) continue; // stopped
    // The months of the last twelve months of payments (one cycle), each kept once.
    const cycle = rows.filter((r) => dayNum(last.date) - dayNum(r.date) < 335);
    const months = [...new Set(cycle.map((r) => Number(r.date.slice(5, 7))))].sort((a, b) => a - b);
    const recent = rows.slice(-Math.max(2, months.length));
    out.push({
      id: `h:${key}`, name: g.label, amount: median(recent.map((r) => r.amount)), months, day: Number(last.date.slice(8, 10)),
      source: 'history', categoryId: g.categoryId, lastPaid: last.date,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Active recurring items with a yearly schedule that take money out. */
export function detectFromRecurring(rules: RecurringRule[]): YearlyCost[] {
  return rules.filter((r) => r.active && !r.informational && r.schedule.type === 'yearly' && ['expense', 'debt_payment', 'transfer', 'savings'].includes(String((r.template as { kind?: string }).kind)))
    .flatMap((r) => {
      if (r.schedule.type !== 'yearly') return [];
      const amount = templateAmount(r);
      if (amount <= 0) return [];
      return [{ id: `r:${r.id}`, name: r.name, amount, months: [r.schedule.month], day: r.schedule.day, source: 'recurring' as const, categoryId: (r.template as { categoryId?: string }).categoryId }];
    });
}

/** Your own costs, then the found ones you didn't remove. A found cost that matches one of yours (same name) is left out. */
export function mergeCosts(pref: YearlyCostsPref, found: YearlyCost[]): YearlyCost[] {
  const hidden = new Set(pref.hidden);
  const mineNames = new Set(pref.items.map((x) => norm(x.name)));
  const seen = new Set<string>();
  const rest = found.filter((f) => {
    const n = norm(f.name);
    if (hidden.has(f.id) || mineNames.has(n) || seen.has(n)) return false;
    seen.add(n);
    return true;
  });
  return [...pref.items, ...rest];
}

export const perYear = (c: Pick<YearlyCost, 'amount' | 'months'>) => c.amount * c.months.length;

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(Math.min(d, daysInMonth(y, m))).padStart(2, '0')}`;

/** Every date the cost falls due from `from` (inclusive) for the next 12 months. */
export function dueDates(c: Pick<YearlyCost, 'months' | 'day'>, from: ISODate): ISODate[] {
  const y = Number(from.slice(0, 4));
  const end = iso(y + 1, Number(from.slice(5, 7)), Number(from.slice(8, 10)));
  const out: ISODate[] = [];
  for (const yy of [y, y + 1]) for (const m of c.months) { const d = iso(yy, m, c.day); if (d >= from && d < end) out.push(d); }
  return out.sort();
}

const daysTo = (from: ISODate, to: ISODate) => Math.round(dayNum(to) - dayNum(from));
/** Whole months from today until the date (0 = this month). */
const monthsTo = (from: ISODate, to: ISODate) => (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));

export interface DueRow {
  cost: YearlyCost;
  date: ISODate;
  amount: number;
  days: number;
  /** 1/12 plan: what should be put aside for this payment by now (a twelfth for each month since the last one). */
  shouldHave: number;
  /** What its fund holds for it (a fund shared by several costs pays the soonest first). */
  covered: number;
  /** Not linked to a fund at all. */
  noFund: boolean;
}

export interface YearPlan {
  total: number;
  monthly: number;
  /** The next payment of each cost, soonest first. */
  next: DueRow[];
  /** 12 months from this one: what falls due in each. */
  strip: { month: string; total: number; items: { name: string; amount: number; date: ISODate }[] }[];
  shouldHave: number;
  held: number;
  /** Due in the next `warnDays` days and not covered by its fund. */
  warnings: (DueRow & { short: number })[];
}

/**
 * The year at a glance and the 1/12 plan. `fundBalance` says what a fund holds now ("accountId" or
 * "accountId|potId"); its money goes to the costs linked to it, soonest payment first.
 */
export function yearPlan(costs: YearlyCost[], today: ISODate, fundBalance: (fund: string) => number, warnDays = 60): YearPlan {
  const total = costs.reduce((s, c) => s + perYear(c), 0);
  const next: DueRow[] = costs.flatMap((cost) => {
    const date = dueDates(cost, today)[0];
    if (!date) return [];
    const k = Math.max(0, Math.min(11, monthsTo(today, date)));
    // Paid every 12/n months: a payment n times a year has 12/n months to save up.
    const cycle = Math.max(1, Math.round(12 / Math.max(1, cost.months.length)));
    const before = Math.min(k, cycle - 1);
    return [{ cost, date, amount: cost.amount, days: daysTo(today, date), shouldHave: Math.round((cost.amount * (cycle - before)) / cycle), covered: 0, noFund: !cost.fund }];
  }).sort((a, b) => a.date.localeCompare(b.date) || a.cost.name.localeCompare(b.cost.name));
  const left = new Map<string, number>();
  for (const r of next) {
    if (!r.cost.fund) continue;
    const have = left.has(r.cost.fund) ? left.get(r.cost.fund)! : Math.max(0, fundBalance(r.cost.fund));
    r.covered = Math.min(have, r.amount);
    left.set(r.cost.fund, have - r.covered);
  }
  const held = [...left.keys()].reduce((s, f) => s + Math.max(0, fundBalance(f)), 0);
  const startMk = today.slice(0, 7);
  const strip = Array.from({ length: 12 }, (_, i) => {
    const y = Number(startMk.slice(0, 4)), m0 = Number(startMk.slice(5, 7)) - 1 + i;
    const month = `${y + Math.floor(m0 / 12)}-${String((m0 % 12) + 1).padStart(2, '0')}`;
    return { month, total: 0, items: [] as { name: string; amount: number; date: ISODate }[] };
  });
  const firstOfMonth = `${startMk}-01`;
  for (const c of costs) for (const d of dueDates(c, firstOfMonth)) {
    const cell = strip.find((s) => s.month === d.slice(0, 7));
    if (cell) { cell.total += c.amount; cell.items.push({ name: c.name, amount: c.amount, date: d }); }
  }
  for (const s of strip) s.items.sort((a, b) => a.date.localeCompare(b.date));
  return {
    total, monthly: Math.ceil(total / 12 / 100) * 100, next, strip,
    shouldHave: next.reduce((s, r) => s + r.shouldHave, 0), held,
    warnings: next.filter((r) => r.days <= warnDays && r.covered < r.amount).map((r) => ({ ...r, short: r.amount - r.covered })),
  };
}

/** Month names for the strip and the rows. */
export const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthsText = (ms: number[]) => (ms.length === 12 ? 'Every month' : ms.map((m) => MONTHS_SHORT[m - 1]).join(', '));
