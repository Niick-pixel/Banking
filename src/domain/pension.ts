/**
 * Wealth → Pension & FCL (Costa Rica). Pure date and money math; the page only renders.
 *
 * Usual rates under the Ley de Protección al Trabajador (Ley 7983), checked against SUPEN:
 * - FCL (Fondo de Capitalización Laboral): the employer puts 1.5 % of gross salary in each month. It can be taken
 *   out every 5 years of continuous work with the same employer, or when the job ends.
 * - ROP (Régimen Obligatorio de Pensiones): 4.25 % of gross salary in total (about 1 % from you, the rest from
 *   the employer), paid out at retirement.
 * Everything here is an estimate: the operator's statement is the real number.
 */
import { daysBetween, type ISODate } from '../lib/dates';

export const FCL_RATE = 0.015;
export const ROP_RATE = 0.0425;
/** Years of continuous work with one employer between FCL withdrawals. */
export const FCL_YEARS = 5;

export interface PensionPref {
  /** Gross monthly salary, céntimos. 0 = not set. */
  salary: number;
  /** When you started with your current employer. '' = not set. */
  startDate: ISODate | '';
  /** Pension operator (BCR Pensión, Popular Pensiones, Vida Plena, BN Vital, CCSS OPC…). */
  operator: string;
  /** Date of the statement the balances come from. '' = today. */
  statementDate: ISODate | '';
  /** Balances on that statement, céntimos. */
  fcl: number;
  rop: number;
  voluntary: number;
  /** What goes into the voluntary pension each month, céntimos. */
  voluntaryMonthly: number;
  /** Assumed yearly return, before inflation, in %. */
  returnPct: number;
  /** Assumed yearly inflation, in %, to show the retirement numbers in today's money. */
  inflationPct: number;
  /** Year you were born. 0 = not set. */
  birthYear: number;
  retireAge: number;
}

export const PENSION_DEFAULT: PensionPref = {
  salary: 0, startDate: '', operator: '', statementDate: '', fcl: 0, rop: 0, voluntary: 0, voluntaryMonthly: 0,
  returnPct: 5, inflationPct: 3, birthYear: 0, retireAge: 65,
};

/** Whole months from a to b (0 when b is before a). A month counts once its day-of-month is reached. */
export function monthsBetween(a: ISODate, b: ISODate): number {
  if (b <= a) return 0;
  const [ay, am, ad] = a.split('-').map(Number) as [number, number, number];
  const [by, bm, bd] = b.split('-').map(Number) as [number, number, number];
  let n = (by - ay) * 12 + (bm - am);
  if (bd < ad) n -= 1;
  return Math.max(0, n);
}

/** The same day n years later; 29 February becomes 28 February in a year that has none. */
export function addYears(iso: ISODate, n: number): ISODate {
  const y = Number(iso.slice(0, 4)) + n;
  let md = iso.slice(5);
  if (md === '02-29' && !(y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0))) md = '02-28';
  return `${String(y).padStart(4, '0')}-${md}`;
}

export interface Growth { value: number; contributed: number; growth: number }

/** A balance growing for `months` months at a yearly rate, with `monthly` added at the end of each month. */
export function grow(balance: number, monthly: number, yearlyPct: number, months: number): Growth {
  const r = Math.pow(1 + yearlyPct / 100, 1 / 12) - 1;
  let v = balance;
  for (let i = 0; i < months; i++) v = v * (1 + r) + monthly;
  const contributed = monthly * Math.max(0, months);
  const value = Math.round(v);
  return { value, contributed: Math.round(contributed), growth: value - balance - Math.round(contributed) };
}

/** The yearly return after inflation, in %: (1 + r) / (1 + i) − 1. */
export const realPct = (returnPct: number, inflationPct: number) => ((1 + returnPct / 100) / (1 + inflationPct / 100) - 1) * 100;

export interface FclWindow {
  /** The next 5-year anniversary on or after today. */
  date: ISODate;
  /** Years with the employer on that date (5, 10, 15…). */
  years: number;
  days: number;
  /** True on the anniversary itself. */
  today: boolean;
  /** The anniversary before it ('' when none yet). */
  previous: ISODate | '';
}

/** The next time the FCL can be taken out while you keep the job: every 5 years from the start date. */
export function nextFclWindow(startDate: ISODate, today: ISODate): FclWindow | null {
  if (!startDate) return null;
  let k = 1;
  while (addYears(startDate, FCL_YEARS * k) < today) k++;
  const date = addYears(startDate, FCL_YEARS * k);
  return { date, years: FCL_YEARS * k, days: daysBetween(today, date), today: date === today, previous: k > 1 ? addYears(startDate, FCL_YEARS * (k - 1)) : '' };
}

/** "1 year, 3 months" / "23 days" for a countdown. */
export function countdownText(today: ISODate, date: ISODate): string {
  const days = daysBetween(today, date);
  if (days <= 0) return 'today';
  if (days < 62) return `${days} day${days === 1 ? '' : 's'}`;
  const m = monthsBetween(today, date);
  const y = Math.floor(m / 12), mm = m % 12;
  return [y ? `${y} year${y === 1 ? '' : 's'}` : '', mm ? `${mm} month${mm === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ') || `${days} days`;
}

export interface PensionSummary {
  /** Months between the statement and today. */
  sinceStatement: number;
  fclMonthly: number;
  ropMonthly: number;
  fcl: Growth;
  rop: Growth;
  voluntary: Growth;
  next: FclWindow | null;
  /** FCL expected at the next window (nominal colones). */
  fclAtNext: number;
  /** Retirement, when the birth year is known. */
  retire: null | { year: number; months: number; rop: number; voluntary: number; real: number };
  /** Years with the employer today. */
  yearsWithEmployer: number;
}

export function pensionSummary(p: PensionPref, today: ISODate): PensionSummary {
  const from = p.statementDate && p.statementDate <= today ? p.statementDate : today;
  const since = monthsBetween(from, today);
  const fclMonthly = Math.round(p.salary * FCL_RATE);
  const ropMonthly = Math.round(p.salary * ROP_RATE);
  const fcl = grow(p.fcl, fclMonthly, p.returnPct, since);
  const rop = grow(p.rop, ropMonthly, p.returnPct, since);
  const voluntary = grow(p.voluntary, p.voluntaryMonthly, p.returnPct, since);
  const next = p.startDate ? nextFclWindow(p.startDate, today) : null;
  const fclAtNext = next ? grow(fcl.value, fclMonthly, p.returnPct, monthsBetween(today, next.date)).value : fcl.value;
  let retire: PensionSummary['retire'] = null;
  if (p.birthYear > 1900) {
    const year = p.birthYear + p.retireAge;
    const months = Math.max(0, (year - Number(today.slice(0, 4))) * 12 - (Number(today.slice(5, 7)) - 1));
    const real = realPct(p.returnPct, p.inflationPct);
    // Salary assumed to rise with prices, so in today's money the monthly amounts stay the same.
    retire = {
      year, months, real,
      rop: grow(rop.value, ropMonthly, real, months).value,
      voluntary: grow(voluntary.value, p.voluntaryMonthly, real, months).value,
    };
  }
  const yearsWithEmployer = p.startDate && p.startDate <= today ? Math.floor(monthsBetween(p.startDate, today) / 12) : 0;
  return { sinceStatement: since, fclMonthly, ropMonthly, fcl, rop, voluntary, next, fclAtNext, retire, yearsWithEmployer };
}
