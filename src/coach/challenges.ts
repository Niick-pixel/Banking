/**
 * Challenges (v0.42): short, measurable experiments, counted from your movements — no self-reporting.
 * "No delivery for 14 days", "Groceries under ₡X a week", "5 no-spend days this month", "No buys
 * under ₡3 000 for 2 weeks", "Weekends under ₡X". Each has a deterministic tracker with a streak and
 * a verdict; when one is won, what you didn't spend (vs your own usual) goes to "Money not wasted".
 */
import type { Category, Transaction } from '../domain/schemas';
import { spendOf } from './context';

export type ChallengeKind = 'no_category' | 'weekly_cap' | 'no_spend_days' | 'small_buys' | 'weekend_cap';
export interface Challenge {
  id: string; kind: ChallengeKind; title: string;
  start: string;          // ISO date, inclusive
  days: number;           // length
  categoryId?: string;    // no_category, weekly_cap
  amount?: number;        // céntimos: weekly cap, weekend cap, small-buy limit
  target?: number;        // no_spend_days: how many
  status: 'active' | 'won' | 'lost' | 'quit';
  endedAt?: string;
  /** Usual spending over the same length, frozen when it started (for "Money not wasted"). */
  baseline?: number;
  credited?: number;
}

export const KIND_LABEL: Record<ChallengeKind, string> = {
  no_category: 'Skip a category', weekly_cap: 'Weekly limit', no_spend_days: 'No-spend days', small_buys: 'No small buys', weekend_cap: 'Weekend limit',
};

const addDays = (d: string, n: number) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const diff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay(); // 0 Sun … 6 Sat
const LIVING = ['Living', 'Discretionary'];

export const endOf = (c: Challenge) => addDays(c.start, c.days - 1);

export interface ChallengeProgress {
  status: Challenge['status'];
  /** Days elapsed (inclusive of today, capped at the length). */
  elapsed: number;
  daysLeft: number;
  /** 0–1 toward the goal. */
  progress: number;
  /** Current run of good days (no slip). */
  streak: number;
  /** Spending that counts against it so far. */
  spent: number;
  onPace: boolean;
  /** One line: where it stands. */
  line: string;
  /** Spent vs the frozen baseline, when won. */
  saved: number;
}

/** Spending per day that this challenge watches (CRC céntimos), from start to min(today, end). */
function watched(c: Challenge, txs: Transaction[], cats: Map<string, Category>, upTo: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of txs) {
    if (t.date < c.start || t.date > upTo) continue;
    const s = spendOf(t);
    if (!s || t.kind !== 'expense') continue;
    const group = s.categoryId ? cats.get(s.categoryId)?.group : undefined;
    let counts = false;
    if (c.kind === 'no_category' || c.kind === 'weekly_cap') counts = s.categoryId === c.categoryId;
    else if (c.kind === 'no_spend_days') counts = LIVING.includes(group ?? '');
    else if (c.kind === 'small_buys') counts = LIVING.includes(group ?? '') && s.amount < (c.amount ?? 3_000_00);
    else if (c.kind === 'weekend_cap') counts = LIVING.includes(group ?? '') && [0, 6].includes(weekday(t.date));
    if (counts) out.set(t.date, (out.get(t.date) ?? 0) + s.amount);
  }
  return out;
}

/** Usual spending over `days` for what this challenge watches: median of the 3 windows of that length before it starts. */
export function baselineFor(c: Omit<Challenge, 'baseline' | 'status'>, txs: Transaction[], cats: Map<string, Category>): number {
  const totals = [1, 2, 3].map((k) => {
    const from = addDays(c.start, -c.days * k), to = addDays(c.start, -c.days * (k - 1) - 1);
    let sum = 0;
    for (const [d, v] of watched({ ...c, start: from, status: 'active' }, txs, cats, to)) if (d <= to) sum += v;
    return sum;
  }).sort((a, b) => a - b);
  return totals[1]!;
}

export function progressOf(c: Challenge, txs: Transaction[], cats: Map<string, Category>, today: string): ChallengeProgress {
  const end = endOf(c);
  const upTo = today < end ? today : end;
  const elapsed = Math.max(0, Math.min(c.days, diff(c.start, upTo) + 1));
  const daysLeft = Math.max(0, diff(upTo, end) + (today <= end ? 0 : 0));
  const byDay = watched(c, txs, cats, upTo);
  const spent = [...byDay.values()].reduce((s, v) => s + v, 0);
  const days = Array.from({ length: elapsed }, (_, i) => addDays(c.start, i));
  let streak = 0;
  for (let i = days.length - 1; i >= 0; i--) { if ((byDay.get(days[i]!) ?? 0) > 0) break; streak++; }
  const over = today > end;
  let status: Challenge['status'] = c.status === 'quit' ? 'quit' : 'active';
  let progress = 0, onPace = true, line = '';

  if (c.kind === 'no_category' || c.kind === 'small_buys') {
    const slipped = spent > 0;
    progress = slipped ? 0 : elapsed / c.days;
    onPace = !slipped;
    if (slipped) status = 'lost'; else if (over) status = 'won';
    line = slipped ? `Slipped on ${[...byDay.keys()].sort()[0]}` : `${elapsed} of ${c.days} days clean`;
  } else if (c.kind === 'no_spend_days') {
    const clean = days.filter((d) => !(byDay.get(d) ?? 0)).length;
    const target = c.target ?? 5;
    progress = Math.min(1, clean / target);
    onPace = clean + Math.max(0, c.days - elapsed) >= target && clean >= Math.floor((target * elapsed) / c.days);
    if (clean >= target) status = 'won'; else if (over || clean + (c.days - elapsed) < target) status = 'lost';
    line = `${clean} of ${target} no-spend days`;
  } else {
    // weekly_cap / weekend_cap: each 7-day block (or each weekend) must stay under the amount.
    const cap = c.amount ?? 0;
    const weeks = Math.ceil(c.days / 7);
    const blocks = Array.from({ length: weeks }, (_, w) => days.slice(w * 7, w * 7 + 7).reduce((s, d) => s + (byDay.get(d) ?? 0), 0));
    const doneWeeks = Math.floor(elapsed / 7);
    const broke = blocks.findIndex((b) => b > cap);
    const curWeek = blocks[Math.min(blocks.length - 1, Math.floor(Math.max(0, elapsed - 1) / 7))] ?? 0;
    progress = broke >= 0 ? 0 : Math.min(1, elapsed / c.days);
    onPace = broke < 0 && curWeek <= (cap * ((elapsed - 1) % 7 + 1)) / 7 + 1;
    if (broke >= 0) status = 'lost'; else if (over) status = 'won';
    line = broke >= 0 ? `Week ${broke + 1} went over (${Math.round(blocks[broke]! / 100).toLocaleString('en-US')} of ${Math.round(cap / 100).toLocaleString('en-US')})` : `${doneWeeks} of ${weeks} weeks under; this week ₡${Math.round(curWeek / 100).toLocaleString('en-US')} of ₡${Math.round(cap / 100).toLocaleString('en-US')}`;
  }
  if (c.status === 'won' || c.status === 'lost') status = c.status;
  const saved = status === 'won' ? Math.max(0, (c.baseline ?? 0) - spent) : 0;
  return { status, elapsed, daysLeft: over ? 0 : daysLeft, progress, streak, spent, onPace, line, saved };
}

/** Starter ideas, picked from your own data: the categories where these would bite. */
export interface ChallengeIdea { kind: ChallengeKind; title: string; days: number; categoryId?: string; amount?: number; target?: number; why: string }

export function ideas(txs: Transaction[], cats: Category[], today: string): ChallengeIdea[] {
  const from = addDays(today, -90);
  const by = new Map<string, number>();
  let small = 0, smallN = 0;
  for (const t of txs) {
    if (t.date < from || t.date > today || t.kind !== 'expense') continue;
    const s = spendOf(t);
    if (!s?.categoryId) continue;
    const c = cats.find((x) => x.id === s.categoryId);
    if (!c || !LIVING.includes(c.group)) continue;
    by.set(c.id, (by.get(c.id) ?? 0) + s.amount);
    if (s.amount < 3_000_00) { small += s.amount; smallN++; }
  }
  const top = [...by].sort((a, b) => b[1] - a[1]);
  const disc = top.find(([id]) => cats.find((c) => c.id === id)?.group === 'Discretionary');
  const living = top.find(([id]) => cats.find((c) => c.id === id)?.group === 'Living');
  const out: ChallengeIdea[] = [];
  const name = (id: string) => cats.find((c) => c.id === id)?.name ?? '';
  if (disc) out.push({ kind: 'no_category', title: `No ${name(disc[0])} for 14 days`, days: 14, categoryId: disc[0], why: `${name(disc[0])} cost ₡${Math.round(disc[1] / 300).toLocaleString('en-US')} a month lately.` });
  if (living) { const weekly = Math.round((living[1] / 13) * 0.85 / 100_00) * 100_00; out.push({ kind: 'weekly_cap', title: `${name(living[0])} under ₡${Math.round(weekly / 100).toLocaleString('en-US')} a week`, days: 28, categoryId: living[0], amount: weekly, why: 'About 15 % under your usual week.' }); }
  out.push({ kind: 'no_spend_days', title: '5 no-spend days in the next 30', days: 30, target: 5, why: 'Days with no everyday spending at all.' });
  if (smallN >= 10) out.push({ kind: 'small_buys', title: 'No buys under ₡3 000 for 14 days', days: 14, amount: 3_000_00, why: `${smallN} small buys in 90 days added up to ₡${Math.round(small / 100).toLocaleString('en-US')}.` });
  return out;
}
