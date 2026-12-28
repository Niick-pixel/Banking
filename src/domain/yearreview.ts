/**
 * Year in review (v0.62): one year on a page, from the same bases as Home and Reports so every number agrees.
 *
 *   money in / living costs   the ledger's month flows (MonthFlow.income / .expenses), already in colones
 *   saved                     money in − living costs, and that as a share of money in
 *   categories                MonthFlow.livingByCategory (adds up to living costs, less what has no category)
 *   net worth and debts       balanceSheet() at the end of the year before and at the end of the window
 *   highlights                the report rows (entriesOf) for purchases and shops, the budget grid for streaks
 *
 * The window is the year cut to the months that have data and that have happened: the first year of data
 * starts at the first month, the current year stops at this month. Comparisons with the year before use the
 * same months, and only when that year has data for all of them. Amounts are colones in céntimos.
 */
import { priv } from '../lib/money';
import { emptyFlow, type MonthFlow } from './ledger';
import { balanceSheet, type BalanceSheet, type NetWorthInput } from './networth';
import { monthsBetween, shiftMk, type Entry, type MonthRange } from './reportQuery';
import { rankMonths, type MonthRank } from './review';
import type { BudgetRow } from './statements';
import type { Transaction } from './schemas';

export interface YearReviewInput {
  year: number;
  today: string;
  flows: Map<string, MonthFlow>;
  /** The report rows (entriesOf), for single purchases and shops. */
  entries: Entry[];
  /** All movements, to count how many were logged. */
  transactions: Pick<Transaction, 'date'>[];
  categoryName: (id: string) => string | undefined;
  /** Which living costs count as shopping for "biggest purchase" and "most frequent shop" (e.g. not rent). Default: all. */
  isPurchase?: (categoryId: string | undefined) => boolean;
  /** budgetGrid() over the window, spending categories only. Leave out when there are no budgets. */
  grid?: BudgetRow[];
  /** For net worth and debts. Leave out to skip them. */
  netWorth?: NetWorthInput;
}

export interface CategoryLine { id: string; name: string; total: number; share: number; prev?: number; change?: number }
export interface MonthBar { month: string; income: number; living: number; net: number; inWindow: boolean }
export interface DebtLine { key: string; name: string; start: number; end: number }
export interface Highlight { key: string; text: string }

export interface YearReview {
  year: number;
  window: MonthRange;
  /** Months in the window (1–12). */
  months: number;
  /** False when the window is the whole of January to December. */
  partial: boolean;
  empty: boolean;
  income: number;
  living: number;
  /** Money in − living costs. */
  saved: number;
  savingsRate: number;
  /** The same months of the year before, when it has data for all of them. */
  prev?: { income: number; living: number; saved: number };
  categories: CategoryLine[];
  /** Living costs with no category. */
  uncategorized: number;
  bars: MonthBar[];
  best?: MonthRank;
  worst?: MonthRank;
  netWorth?: { start: number; end: number; change: number; startLabel: string; endLabel: string };
  debts?: {
    start: number; end: number; lines: DebtLine[];
    /** Interest and fees (cards and loans): the cost of debt in the living costs. */
    interestAndFees: number;
    /** The loan-interest part of it. */
    loanInterest: number;
    principalPaid: number;
    paidOff: string[];
  };
  highlights: Highlight[];
}

const MS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthWord = (mk: string) => MS[Number(mk.slice(5)) - 1]!;
const monthYear = (mk: string) => `${monthWord(mk)} ${mk.slice(0, 4)}`;
const money = (n: number) => priv(`₡${Math.round(Math.abs(n) / 100).toLocaleString('en-US')}`);
const dayMonth = (d: string) => `${Number(d.slice(8, 10))} ${monthWord(d.slice(0, 7))}`;
const hasActivity = (f?: MonthFlow) => !!f && (f.income !== 0 || f.expenses !== 0);
const median = (xs: number[]) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); const i = s.length >> 1; return s.length % 2 ? s[i]! : (s[i - 1]! + s[i]!) / 2; };

/** The year the page opens on: this year, or last year in January (when this year has barely started). */
export function defaultReviewYear(today: string): number {
  const y = Number(today.slice(0, 4));
  return today.slice(5, 7) === '01' ? y - 1 : y;
}

/** The first month with money in or living costs, or undefined with no data. */
export function firstDataMonth(flows: Map<string, MonthFlow>): string | undefined {
  let first: string | undefined;
  for (const [mk, f] of flows) if (hasActivity(f) && (!first || mk < first)) first = mk;
  return first;
}

/** The years there is something to review, oldest first (always at least the current year). */
export function reviewYears(flows: Map<string, MonthFlow>, today: string): number[] {
  const now = Number(today.slice(0, 4));
  const first = firstDataMonth(flows);
  const from = first ? Math.min(Number(first.slice(0, 4)), now) : now;
  const out: number[] = [];
  for (let y = from; y <= now; y++) out.push(y);
  return out;
}

/** The months of `year` that have happened and come after the first data. Undefined when none. */
export function yearWindow(year: number, today: string, first: string | undefined): MonthRange | undefined {
  if (!first) return undefined;
  const from = first > `${year}-01` ? first : `${year}-01`;
  const now = today.slice(0, 7);
  const to = now < `${year}-12` ? now : `${year}-12`;
  return from <= to ? { from, to } : undefined;
}

/** Months in a row where every budgeted category stayed within its budget (months with no budget break a run). */
export function longestUnderBudget(grid: BudgetRow[], months: string[]): { length: number; from?: string; to?: string } {
  let best = { length: 0 } as { length: number; from?: string; to?: string };
  let run = 0, start = '';
  for (const mk of months) {
    const cells = grid.map((r) => r.cells.find((c) => c.month === mk)).filter((c) => c && c.budget > 0);
    const ok = cells.length > 0 && cells.every((c) => c!.actual <= c!.budget);
    if (ok) { if (!run) start = mk; run++; if (run > best.length) best = { length: run, from: start, to: mk }; }
    else run = 0;
  }
  return best;
}

function sheetAt(inp: NetWorthInput, mk: string, today: string): BalanceSheet | null {
  return balanceSheet(inp, Number(mk.slice(0, 4)), Number(mk.slice(5)), today);
}

export function yearReview(i: YearReviewInput): YearReview {
  const { year, today, flows } = i;
  const first = firstDataMonth(flows);
  const w = yearWindow(year, today, first);
  const blank: YearReview = {
    year, window: w ?? { from: `${year}-01`, to: `${year}-12` }, months: 0, partial: false, empty: true,
    income: 0, living: 0, saved: 0, savingsRate: 0, categories: [], uncategorized: 0, bars: [], highlights: [],
  };
  if (!w) return blank;
  const months = monthsBetween(w.from, w.to);
  const flowOf = (mk: string) => flows.get(mk) ?? emptyFlow(mk);
  const fs = months.map(flowOf);
  if (!fs.some(hasActivity)) return { ...blank, window: w, months: months.length };

  const sum = (list: MonthFlow[], k: 'income' | 'expenses' | 'interestPaid' | 'costOfDebt' | 'loanPaid') => list.reduce((s, f) => s + f[k], 0);
  const income = sum(fs, 'income'), living = sum(fs, 'expenses'), saved = income - living;

  // The same months of the year before, only when it has data for all of them (else the comparison misleads).
  const prevMonths = months.map((m) => shiftMk(m, -12));
  const prevOk = !!first && first <= prevMonths[0]!;
  const pfs = prevOk ? prevMonths.map(flowOf) : [];
  const prev = prevOk ? { income: sum(pfs, 'income'), living: sum(pfs, 'expenses'), saved: sum(pfs, 'income') - sum(pfs, 'expenses') } : undefined;

  // Where the money went: living costs by category, as on Home.
  const byCat = new Map<string, number>(), prevCat = new Map<string, number>();
  for (const f of fs) for (const [c, v] of f.livingByCategory) byCat.set(c, (byCat.get(c) ?? 0) + v);
  for (const f of pfs) for (const [c, v] of f.livingByCategory) prevCat.set(c, (prevCat.get(c) ?? 0) + v);
  const catTotal = [...byCat.values()].reduce((s, v) => s + v, 0);
  const allCats: CategoryLine[] = [...new Set([...byCat.keys(), ...prevCat.keys()])].map((id) => {
    const total = byCat.get(id) ?? 0;
    const p = prevOk ? prevCat.get(id) ?? 0 : undefined;
    return { id, name: i.categoryName(id) ?? 'Other', total, share: living > 0 ? total / living : 0, prev: p, change: p === undefined ? undefined : total - p };
  });
  const categories = allCats.filter((c) => c.total > 0).sort((a, b) => b.total - a.total);

  const bars: MonthBar[] = Array.from({ length: 12 }, (_, k) => {
    const mk = `${year}-${String(k + 1).padStart(2, '0')}`;
    const f = flowOf(mk), inWindow = mk >= w.from && mk <= w.to;
    return { month: mk, income: inWindow ? f.income : 0, living: inWindow ? f.expenses : 0, net: inWindow ? f.income - f.expenses : 0, inWindow };
  });
  const ranks = rankMonths(fs);

  const out: YearReview = {
    year, window: w, months: months.length, partial: w.from !== `${year}-01` || w.to !== `${year}-12`, empty: false,
    income, living, saved, savingsRate: income > 0 ? saved / income : 0, prev,
    categories, uncategorized: Math.max(0, living - catTotal), bars, best: ranks.best, worst: ranks.worst, highlights: [],
  };

  // Net worth and debts: the end of the year before (or, in the first year, the end of the first month) → the end of the window.
  if (i.netWorth) {
    const inp = i.netWorth;
    const startMk = `${year - 1}-12`;
    const s0 = sheetAt(inp, startMk, today);
    // No accounts yet at the start: the first month-end of the window with any (the start of tracking).
    let firstMk = w.from, start = s0;
    for (const mk of months) { if (start) break; start = sheetAt(inp, mk, today); firstMk = mk; }
    const startLabel = s0 ? `the start of ${year}` : `the end of ${monthYear(firstMk)}`;
    const end = sheetAt(inp, w.to, today);
    if (start && end) {
      out.netWorth = { start: start.netWorth, end: end.netWorth, change: end.netWorth - start.netWorth, startLabel, endLabel: w.to === today.slice(0, 7) ? 'today' : `the end of ${monthYear(w.to)}` };
      const conv = inp.toCRC ?? ((a: number, c: string) => (c === 'CRC' ? a : 0));
      const debtOf = new Map(inp.debts.map((d) => [d.id, d]));
      const crcDebt = (s: BalanceSheet, id: string) => { const d = s.debts.find((x) => x.debtId === id); return d ? conv(d.balance, debtOf.get(id)?.currency ?? 'CRC') : 0; };
      const ids = [...new Set([...start.debts, ...end.debts].map((d) => d.debtId))];
      const lines: DebtLine[] = ids.map((id) => ({ key: id, name: debtOf.get(id)?.creditor ?? 'Debt', start: crcDebt(start, id), end: crcDebt(end, id) }));
      if (start.creditCards > 0 || end.creditCards > 0) lines.push({ key: 'cards', name: 'Credit cards', start: Math.max(0, start.creditCards), end: Math.max(0, end.creditCards) });
      if (start.tasaCeroPending || end.tasaCeroPending) lines.push({ key: 'tasa0', name: 'Tasa cero still to pay', start: start.tasaCeroPending, end: end.tasaCeroPending });
      lines.sort((a, b) => Math.max(b.start, b.end) - Math.max(a.start, a.end));
      // Paid off: owed at the start, or taken on during the year, and nothing left at the end.
      const endIds = new Set(end.debts.map((d) => d.debtId));
      const paidOff = inp.debts
        .filter((d) => (start.debts.some((x) => x.debtId === d.id) || (d.startDate.slice(0, 7) >= w.from && d.startDate.slice(0, 7) <= w.to)) && !endIds.has(d.id))
        .map((d) => d.creditor);
      out.debts = {
        start: start.liabilities, end: end.liabilities, lines,
        interestAndFees: sum(fs, 'costOfDebt'), loanInterest: sum(fs, 'interestPaid'), principalPaid: sum(fs, 'loanPaid'), paidOff,
      };
    }
  }

  out.highlights = highlights(i, out, months, fs);
  return out;
}

function highlights(i: YearReviewInput, r: YearReview, months: string[], fs: MonthFlow[]): Highlight[] {
  const h: Highlight[] = [];
  const inWin = (e: Entry) => e.month >= r.window.from && e.month <= r.window.to;
  const buys = i.entries.filter((e) => e.kind === 'living' && !e.costOfDebt && inWin(e) && (i.isPurchase?.(e.categoryId) ?? true));

  // Biggest single purchase: one movement, all its category lines together.
  const perTx = new Map<string, { total: number; e: Entry }>();
  for (const e of buys) { const t = perTx.get(e.txId); if (t) t.total += e.amount; else perTx.set(e.txId, { total: e.amount, e }); }
  const biggest = [...perTx.values()].sort((a, b) => b.total - a.total)[0];
  if (biggest && biggest.total > 0) {
    const what = biggest.e.description.trim();
    const cat = biggest.e.categoryId ? i.categoryName(biggest.e.categoryId) : undefined;
    h.push({ key: 'biggest', text: `Your biggest single purchase was ${money(biggest.total)}${what ? ` for ${what}` : ''}${cat ? ` (${cat})` : ''}, on ${dayMonth(biggest.e.date)}.` });
  }

  // Most frequent shop: the place with the most movements.
  const places = new Map<string, { txs: Set<string>; total: number; name: string; date: string }>();
  for (const e of buys) {
    if (!e.place) continue;
    const p = places.get(e.place) ?? { txs: new Set(), total: 0, name: e.description.trim(), date: e.date };
    p.txs.add(e.txId); p.total += e.amount;
    if (e.date >= p.date) { p.date = e.date; p.name = e.description.trim() || p.name; }
    places.set(e.place, p);
  }
  const shop = [...places.values()].sort((a, b) => b.txs.size - a.txs.size || b.total - a.total)[0];
  if (shop && shop.txs.size >= 2) h.push({ key: 'shop', text: `You went to ${shop.name} most often: ${shop.txs.size} times, ${money(shop.total)} in all.` });

  // Categories that grew and shrank most, against the same months of the year before.
  if (r.prev) {
    const changes = categoryChanges(i, r);
    const grew = changes.at(-1);
    if (grew && grew.change > 0) h.push({ key: 'grew', text: `${grew.name} grew the most: ${money(grew.change)} more than the same months of ${r.year - 1}.` });
    const shrank = changes[0];
    if (shrank && shrank.change < 0) h.push({ key: 'shrank', text: `${shrank.name} shrank the most: ${money(shrank.change)} less than the same months of ${r.year - 1}.` });
  }

  // Longest streak with every budget held.
  if (i.grid && i.grid.length) {
    const s = longestUnderBudget(i.grid, months);
    if (s.length >= 2) h.push({ key: 'streak', text: `Your longest run with every budget held was ${s.length} months in a row (${monthWord(s.from!)} to ${monthWord(s.to!)}).` });
    else if (s.length === 1) h.push({ key: 'streak', text: `${monthWord(s.from!)} was the one month every budget held.` });
    else h.push({ key: 'streak', text: 'No month kept every budget. Next year, try one or two budgets you can really hold.' });
  }

  // Aguinaldo: December's money in well above a usual month.
  const ag = aguinaldo(months, fs);
  if (ag) {
    const parts = [ag.saved && `${money(ag.saved)} into savings`, ag.debt && `${money(ag.debt)} to debts`, ag.spent && `${money(ag.spent)} on extra spending`].filter(Boolean) as string[];
    const went = parts.length ? `${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]}` : '';
    h.push({ key: 'aguinaldo', text: `December brought ${money(ag.extra)} more than a usual month (your aguinaldo, it seems).${went ? ` Of that, ${went}` : ''}${ag.left > 0 ? `${went ? ';' : ''} ${money(ag.left)} is still free` : ''}${went || ag.left > 0 ? '.' : ''}` });
  }

  // Movements logged.
  const n = i.transactions.filter((t) => t.date.slice(0, 7) >= r.window.from && t.date.slice(0, 7) <= r.window.to).length;
  if (n > 0) {
    const weeks = Math.max(1, (r.months * 365) / 12 / 7);
    h.push({ key: 'logged', text: `You logged ${n.toLocaleString('en-US')} movement${n === 1 ? '' : 's'}${r.partial ? ` from ${monthWord(r.window.from)} to ${monthWord(r.window.to)}` : ` in ${r.year}`}, about ${Math.round(n / weeks)} a week.` });
  }
  return h;
}

/** Every category's change vs the same months of the year before, biggest fall first, biggest rise last. */
function categoryChanges(i: YearReviewInput, r: YearReview): { name: string; change: number }[] {
  const now = new Map<string, number>(), before = new Map<string, number>();
  for (const mk of monthsBetween(r.window.from, r.window.to)) {
    for (const [c, v] of i.flows.get(mk)?.livingByCategory ?? []) now.set(c, (now.get(c) ?? 0) + v);
    for (const [c, v] of i.flows.get(shiftMk(mk, -12))?.livingByCategory ?? []) before.set(c, (before.get(c) ?? 0) + v);
  }
  return [...new Set([...now.keys(), ...before.keys()])].map((id) => ({ name: i.categoryName(id) ?? 'Other', change: (now.get(id) ?? 0) - (before.get(id) ?? 0) })).sort((a, b) => a.change - b.change);
}

/**
 * December's extra money in (the aguinaldo): December income more than 1.4× the median of the other months
 * with income (at least 3 of them). Where it went, in order: savings, debts, spending above a usual month;
 * what's left is still free.
 */
export function aguinaldo(months: string[], fs: MonthFlow[]): { extra: number; saved: number; debt: number; spent: number; left: number } | undefined {
  const k = months.findIndex((m) => m.endsWith('-12'));
  if (k < 0) return undefined;
  const dec = fs[k]!;
  const others = fs.filter((_, j) => j !== k && fs[j]!.income > 0);
  if (others.length < 3) return undefined;
  const usualIn = median(others.map((f) => f.income));
  if (usualIn <= 0 || dec.income < usualIn * 1.4) return undefined;
  const usualLiving = median(others.map((f) => f.expenses));
  const extra = Math.round(dec.income - usualIn);
  let rest = extra;
  const take = (v: number) => { const t = Math.max(0, Math.min(rest, Math.round(v))); rest -= t; return t; };
  const saved = take(dec.saved);
  const debt = take(dec.loanPaid + dec.cardPaidOld);
  const spent = take(dec.expenses - usualLiving);
  return { extra, saved, debt, spent, left: rest };
}
