/**
 * Tasa Cero: an interest-free purchase split into N monthly cuotas on a card.
 *
 * Split rule: every cuota is the same whole-colón amount (rounded down); the
 * LAST cuota absorbs the remainder so the cuotas always add up to the exact
 * purchase total, to the céntimo.
 */
import type { InstallmentPlan, Transaction } from './schemas';
import { daysInMonth, parseISO, toISO, type ISODate } from '../lib/dates';
import { formatMoney, MoneyError } from '../lib/money';

const COLON = 100; // céntimos per colón

export interface CuotaSplit { regular: number; last: number; months: number }

export function splitCuotas(total: number, months: number): CuotaSplit {
  if (!Number.isSafeInteger(total) || total <= 0) throw new MoneyError('Total must be a positive amount');
  if (!Number.isInteger(months) || months < 1) throw new MoneyError('Months must be ≥ 1');
  const regular = Math.floor(total / months / COLON) * COLON;
  const last = total - regular * (months - 1);
  return { regular, last, months };
}

export function cuotaAmount(split: CuotaSplit, n: number): number {
  return n === split.months ? split.last : split.regular;
}

/** Same day-of-month as the first charge, clamped to month end (31st → 28/29/30). */
export function cuotaDate(firstChargeDate: ISODate, n: number): ISODate {
  const { year, month, day } = parseISO(firstChargeDate);
  const idx = month - 1 + (n - 1);
  const y = year + Math.floor(idx / 12);
  const m = (idx % 12) + 1;
  return toISO(y, m, Math.min(day, daysInMonth(y, m)));
}

export interface ScheduleRow { n: number; date: ISODate; amount: number; remainingAfter: number }

export function schedule(total: number, months: number, firstChargeDate: ISODate): ScheduleRow[] {
  const split = splitCuotas(total, months);
  let remaining = total;
  return Array.from({ length: months }, (_, i) => {
    const n = i + 1;
    const amount = cuotaAmount(split, n);
    remaining -= amount;
    return { n, date: cuotaDate(firstChargeDate, n), amount, remainingAfter: remaining };
  });
}

/** Deterministic id → posting the same cuota twice is impossible (put() overwrites). */
export const cuotaTxId = (planId: string, n: number) => `cuota:${planId}:${n}`;

/** Cuotas due on or before `today` that must exist as transactions. */
export function dueCuotaTransactions(plan: InstallmentPlan, today: ISODate, now: number): Transaction[] {
  if (plan.status === 'cancelled') return [];
  return schedule(plan.total, plan.months, plan.firstChargeDate)
    .filter((r) => r.date <= today)
    .map((r) => ({
      id: cuotaTxId(plan.id, r.n),
      kind: 'expense' as const,
      date: r.date,
      dateEstimated: false,
      from: { accountId: plan.cardAccountId },
      amount: r.amount,
      currency: plan.currency,
      categoryId: plan.categoryId,
      description: `${plan.description} · cuota ${r.n}/${plan.months}`,
      tags: ['tasa-cero'],
      notes: '',
      installmentPlanId: plan.id,
      installmentNumber: r.n,
      createdAt: now,
      updatedAt: now,
    }));
}

export interface PlanProgress { billed: number; billedCount: number; pending: number; nextDate?: ISODate; nextAmount?: number; endDate: ISODate }

export function planProgress(plan: InstallmentPlan, today: ISODate): PlanProgress {
  const rows = schedule(plan.total, plan.months, plan.firstChargeDate);
  const billedRows = plan.status === 'cancelled' ? [] : rows.filter((r) => r.date <= today);
  const billed = billedRows.reduce((s, r) => s + r.amount, 0);
  const next = rows.find((r) => r.date > today);
  return {
    billed, billedCount: billedRows.length, pending: plan.status === 'cancelled' ? 0 : plan.total - billed,
    nextDate: next?.date, nextAmount: next?.amount, endDate: rows[rows.length - 1]!.date,
  };
}

/** Sum of cuotas billed in a given month across plans → "monthly Tasa Cero commitment". */
export function commitmentForMonth(plans: InstallmentPlan[], year: number, month: number): number {
  const prefix = `${year}-${String(month).padStart(2, '0')}`;
  let sum = 0;
  for (const p of plans) {
    if (p.status === 'cancelled') continue;
    for (const r of schedule(p.total, p.months, p.firstChargeDate)) if (r.date.startsWith(prefix)) sum += r.amount;
  }
  return sum;
}

// ── End dates: how the monthly Tasa Cero total steps down ──────────────────
export interface PlanEnding {
  planId: string; description: string;
  /** The month of the plan's last cuota (YYYY-MM) and its day. */
  month: string; date: ISODate;
  /** What that last cuota is; from the next month on, the monthly total is this much lower. */
  frees: number;
}
export interface TimelineMonth { month: string; total: number; ending: PlanEnding[] }
export interface StepDown {
  months: TimelineMonth[];
  /** Every plan whose last cuota falls inside the timeline, in date order. */
  endings: PlanEnding[];
  /** This month's total, and the total after the last ending in the timeline (from `thenMonth` on). */
  now: number; then: number; thenMonth?: string;
  /** True when no cuota is left after the timeline's last ending. */
  allFree: boolean;
}

const ym = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}`;
const addMonths = (key: string, n: number) => {
  const idx = Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7)) - 1 + n;
  return ym(Math.floor(idx / 12), (idx % 12) + 1);
};
const monthsBetween = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));

/**
 * Month by month from `start` (YYYY-MM), the total of every running plan's cuotas, with each plan's last payment
 * marked. The timeline runs at least `min` months, longer (up to `max`) when a plan ends later, so the last step
 * down is in view. Amounts go through `toCRC` (dollar plans count at today's rate); cancelled plans are left out.
 */
export function stepDownTimeline(plans: InstallmentPlan[], start: string, opts: { min?: number; max?: number; toCRC?: (amount: number, currency: string) => number } = {}): StepDown {
  const min = opts.min ?? 12, max = opts.max ?? 24;
  const conv = opts.toCRC ?? ((a: number) => a);
  const totals = new Map<string, number>();
  const endings: PlanEnding[] = [];
  let lastEnd = start;
  for (const p of plans) {
    if (p.status === 'cancelled') continue;
    const rows = schedule(p.total, p.months, p.firstChargeDate);
    const last = rows[rows.length - 1]!;
    const endMonth = last.date.slice(0, 7);
    if (endMonth < start) continue; // already finished
    for (const r of rows) {
      const k = r.date.slice(0, 7);
      if (k >= start) totals.set(k, (totals.get(k) ?? 0) + conv(r.amount, p.currency));
    }
    endings.push({ planId: p.id, description: p.description, month: endMonth, date: last.date, frees: conv(last.amount, p.currency) });
    if (endMonth > lastEnd) lastEnd = endMonth;
  }
  const length = Math.max(min, Math.min(max, monthsBetween(start, lastEnd) + 2));
  const months: TimelineMonth[] = Array.from({ length }, (_, i) => {
    const k = addMonths(start, i);
    return { month: k, total: totals.get(k) ?? 0, ending: [] };
  });
  const inView = endings.filter((e) => monthsBetween(start, e.month) < length).sort((a, b) => a.date.localeCompare(b.date) || a.description.localeCompare(b.description));
  for (const e of inView) months[monthsBetween(start, e.month)]!.ending.push(e);
  const now = months[0]?.total ?? 0;
  const lastIn = inView.at(-1);
  const thenMonth = lastIn ? addMonths(lastIn.month, 1) : undefined;
  const then = thenMonth ? totals.get(thenMonth) ?? 0 : now;
  const allFree = !!thenMonth && endings.every((e) => e.month < thenMonth);
  return { months, endings: inView, now, then, thenMonth, allFree };
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "March", or "March 2028" when it isn't `thisYear`. */
export const monthWords = (key: string, thisYear: string) => `${MONTH_NAMES[Number(key.slice(5, 7)) - 1]}${key.slice(0, 4) === thisYear ? '' : ` ${key.slice(0, 4)}`}`;

/** In plain words: where the monthly total ends up once the plans in view have ended. */
export function stepDownSentence(t: StepDown, thisYear: string): string {
  const crc0 = (n: number) => formatMoney(Math.round(n), 'CRC', { decimals: 0 });
  if (!t.thenMonth) return t.now ? `Your Tasa Cero cuotas stay at ${crc0(t.now)} a month for the next ${t.months.length} months.` : 'No Tasa Cero cuotas in the coming months.';
  const by = monthWords(t.thenMonth, thisYear);
  // Nothing charged this month yet (a new purchase's first cuota is next month): start from the first month that has one.
  const first = t.now ? undefined : t.months.find((m) => m.total > 0);
  const from = t.now || first?.total || 0;
  const pay = first ? `the ${crc0(from)} a month you'll pay from ${monthWords(first.month, thisYear)}` : `the ${crc0(from)} a month you pay now`;
  if (t.allFree) return `By ${by} you're free of Tasa Cero: ${pay} is yours again.`;
  return first ? `From ${monthWords(first.month, thisYear)} you'll pay ${crc0(from)} a month; by ${by} it drops to ${crc0(t.then)}.` : `By ${by} your Tasa Cero payments drop from ${crc0(t.now)} to ${crc0(t.then)} a month.`;
}
