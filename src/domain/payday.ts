/**
 * The quincena payday routine: on each payday (the 15th and the last day of the month, the same
 * quincena schedule the Coach and the calendar use) a short checklist shows for a few days:
 * the salary, the bills before the next payday, savings, the balance check-in and a look at the budget.
 * Ticks are remembered per payday, so the next quincena starts fresh.
 */
import { addDays, lastDayOfMonth, toISO, type ISODate } from '../lib/dates';
import type { Category, Transaction } from './schemas';

/** Days the routine stays up, counting payday itself (15th → 15–18). */
export const ROUTINE_DAYS = 4;

/** The payday on or before `today`: the 15th, or the last day of this or the previous month. */
export function lastPayday(today: ISODate): ISODate {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)), d = Number(today.slice(8, 10));
  const end = lastDayOfMonth(y, m);
  if (today === end) return end;
  if (d >= 15) return toISO(y, m, 15);
  return m === 1 ? lastDayOfMonth(y - 1, 12) : lastDayOfMonth(y, m - 1);
}

/** The payday after `payday` (15th → last day; last day → the 15th of next month). */
export function nextPayday(payday: ISODate): ISODate {
  const y = Number(payday.slice(0, 4)), m = Number(payday.slice(5, 7)), d = Number(payday.slice(8, 10));
  if (d < 15) return toISO(y, m, 15);
  if (d === 15) return lastDayOfMonth(y, m);
  return m === 12 ? toISO(y + 1, 1, 15) : toISO(y, m + 1, 15);
}

/** The payday whose routine is showing today, or null outside the few days after a payday. */
export function routinePayday(today: ISODate, days = ROUTINE_DAYS): ISODate | null {
  const p = lastPayday(today);
  return today <= addDays(p, days - 1) ? p : null;
}

export type StepId = 'salary' | 'bills' | 'savings' | 'checkin' | 'budget';
export const STEP_IDS: StepId[] = ['salary', 'bills', 'savings', 'checkin', 'budget'];

export interface DueItem { date: ISODate; title: string; amount?: number; paid: boolean }
export interface RoutineStep {
  id: StepId; title: string; detail: string;
  /** Where to do it: a page, or "quickadd:income" for the Add dialog. */
  to: string;
  /** Ticked by you, or done already by what the app can see (the salary is logged, every balance checked). */
  done: boolean; auto: boolean;
  items?: DueItem[];
}

export interface RoutineInput {
  payday: ISODate;
  /** Bills (and card / debt payments) and savings in the calendar from payday to the day before the next one. */
  bills: DueItem[]; savings: DueItem[];
  salaryLogged: boolean;
  /** Accounts still to check in this quincena. */
  checkInDue: number;
  ticks: StepId[];
  fmt: (amount: number) => string;
}

const sum = (xs: DueItem[]) => xs.reduce((s, x) => s + (x.amount ?? 0), 0);

export function buildRoutine(inp: RoutineInput): RoutineStep[] {
  const { fmt, ticks } = inp;
  const until = addDays(nextPayday(inp.payday), -1);
  const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  const openBills = inp.bills.filter((b) => !b.paid);
  const openSavings = inp.savings.filter((b) => !b.paid);
  const step = (id: StepId, title: string, detail: string, to: string, auto = false, items?: DueItem[]): RoutineStep =>
    ({ id, title, detail, to, auto: auto && !ticks.includes(id), done: auto || ticks.includes(id), items });
  return [
    step('salary', 'Log or confirm your salary', inp.salaryLogged ? 'Your salary is in.' : 'Add the deposit when it reaches your account, so everything after it adds up.', 'quickadd:income', inp.salaryLogged),
    step('bills', 'Pay the bills due before the next quincena',
      inp.bills.length === 0 ? `Nothing scheduled through ${ddmm(until)}.` : openBills.length === 0 ? `All ${inp.bills.length} paid through ${ddmm(until)}.` : `${openBills.length} to pay through ${ddmm(until)}: ${fmt(sum(openBills))}.`,
      '/calendar', inp.bills.length > 0 && openBills.length === 0, inp.bills),
    step('savings', 'Move your savings',
      inp.savings.length === 0 ? 'No automatic savings set up. Plan some in Savings & goals.' : openSavings.length === 0 ? `Done: ${fmt(sum(inp.savings))} this quincena.` : `${fmt(sum(openSavings))} planned this quincena.`,
      '/goals', inp.savings.length > 0 && openSavings.length === 0, inp.savings),
    step('checkin', 'Balance check-in', inp.checkInDue === 0 ? 'Every balance is checked this quincena.' : `Type what your bank shows for ${inp.checkInDue} account${inp.checkInDue === 1 ? '' : 's'}.`, '/check-in', inp.checkInDue === 0),
    step('budget', 'Glance at the budget', 'See what is left in each category until the next payday.', '/tracker'),
  ];
}

export const routineDone = (steps: RoutineStep[]) => steps.filter((s) => s.done).length;

/**
 * Is the salary for this payday in? An income in a salary category (or described as one), from two days
 * before payday (banks sometimes pay early) up to today.
 */
export function salaryLogged(transactions: Transaction[], categories: Category[], payday: ISODate, today: ISODate): boolean {
  const re = /salar|quincena|sueldo|payroll|planilla|pay\b/i;
  const salaryCats = new Set(categories.filter((c) => c.group === 'Income' && re.test(c.name)).map((c) => c.id));
  const from = addDays(payday, -2);
  return transactions.some((t) => t.kind === 'income' && t.date >= from && t.date <= today && !t.tags.includes('refund')
    && ((t.categoryId && salaryCats.has(t.categoryId)) || re.test(t.description)));
}

/** Toggle one tick for one payday; keeps only the last few paydays so the record stays small. */
export function toggleTick(all: Record<string, StepId[]>, payday: ISODate, id: StepId, keep = 6): Record<string, StepId[]> {
  const cur = all[payday] ?? [];
  const next = { ...all, [payday]: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] };
  return Object.fromEntries(Object.entries(next).sort(([a], [b]) => b.localeCompare(a)).slice(0, keep));
}
