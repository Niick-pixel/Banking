import { COACH_DEFAULTS, EMPTY_STATE } from '../coach/prefs';
import type { CoachPrefs, CoachState } from '../coach/types';
import type { Dashboard, ReportSpec } from './savedReports';
import type { PlanKind, Target } from './planning';
import type { Challenge } from '../coach/challenges';
import type { CheckupRecord } from '../coach/checkup';
import type { UserRule } from './userRules';
import type { ImportPreset } from '../import/statement';
import type { SavedFilter } from './finder';
import type { YearlyCostsPref } from './yearlycosts';
import { HOUSEHOLD_DEFAULT, type HouseholdPref } from './household';
import type { StepId } from './payday';
import type { SubscriptionsPref } from './subscriptions';
import type { WhatIfPreset } from './whatif';
import { PENSION_DEFAULT, type PensionPref } from './pension';
import { WARRANTIES_DEFAULT, type WarrantiesPref } from './warranties';

/** Preference defaults. Everything here is user-editable; nothing is a fact about a bank. */
export interface Payroll {
  mySavingsPerQuincena: number;      // e.g. automatic transfer to savings
  associationPerQuincena: number;    // Asociación voluntary plan
  aporteObreroMonthly: number;       // employee cesantía contribution
  aportePatronalMonthly: number;     // employer contribution (informational)
}
export interface CalcRates {
  cdpAnnualRatePct: number; cdpVerifiedOn?: string;
  programmedAnnualRatePct: number; programmedVerifiedOn?: string;
  withholdingPct: number;            // tax withheld on interest
}
export const PREF_DEFAULTS = {
  efTargetMonths: 6,
  savingsRateTarget: 0.2,
  payroll: { mySavingsPerQuincena: 7_000_000, associationPerQuincena: 3_500_000, aporteObreroMonthly: 1_600_000, aportePatronalMonthly: 1_600_000 } as Payroll,
  calcRates: { cdpAnnualRatePct: 0, programmedAnnualRatePct: 0, withholdingPct: 15 } as CalcRates,
  notifyBills: false,
  /** Dashboard cards you've hidden (ids from DASH_CARDS). */
  dashHidden: [] as string[],
  /** Budget alert: warn when a category reaches this share of its budget. */
  budgetWarnPct: 0.8,
  fx: { source: 'auto', side: 'sell', bccrName: '', bccrEmail: '', bccrToken: '' } as FxPrefs,
  /** Money Coach settings (spec §10.10) and its memory (dismissed, snoozed, votes, wants list…). */
  coach: COACH_DEFAULTS as CoachPrefs,
  coachState: EMPTY_STATE as CoachState,
  /** Inventory: the margins that set each product's minimum and maximum price. */
  storeMargins: { min: 0.2, max: 0.55 } as { min: number; max: number },
  /** Weak spots: your own keywords (checked before the built-in list) → spending area. */
  spendKeywords: [] as { keyword: string; areaId: string }[],
  /** Weak spots: areas you made up yourself (send shops to them). */
  spendAreas: [] as { id: string; label: string; nature: 'essential' | 'flexible' | 'treat' }[],
  /** Data health checks you dismissed: "id|title", so a check comes back when its numbers change. */
  healthDismissed: [] as string[],
  /** Reports you built (Reports → My reports). */
  savedReports: [] as ReportSpec[],
  /** Dashboards of saved reports. Empty = the built-in dashboard. */
  dashboards: [] as Dashboard[],
  /** Monthly / year review progress, by "2026-11" or "Y2026": the step you're on, when you finished, your commitment. */
  reviews: {} as Record<string, ReviewProgress>,
  /** Budget targets by category id (Budget → Targets). */
  targets: {} as Record<string, Target>,
  /** Debt payoff plan: which order, and how much on top of the minimums each month (céntimos). Cards included unless listed in skip. */
  debtPlan: { kind: 'avalanche' as PlanKind, extra: 0, skip: [] as string[] },
  /** Crossover point: which accounts count as invested (empty = investment + voluntary association), and the assumptions. */
  crossover: { accountIds: [] as string[], returnPct: 6, withdrawalPct: 4, inflationPct: 3, contribution: null as number | null },
  /** Coach challenges (Coach → Challenges), newest last. */
  challenges: [] as Challenge[],
  /** Checkup results, one per quarter (Coach → Checkup). */
  checkups: [] as CheckupRecord[],
  /** Your own rules (Activity → Rules), run top to bottom. */
  userRules: [] as UserRule[],
  /** Column mappings for bank statement files, by name (Activity → Import). */
  importPresets: [] as ImportPreset[],
  /** Saved searches (Activity → Find & edit). */
  savedFilters: [] as SavedFilter[],
  /** The last day you went through "Since last time" for recurring items. */
  sinceLastRun: '' as string,
  /** Plan → Yearly costs: the ones you added, and the found ones you removed. */
  yearlyCosts: { items: [], hidden: [] } as YearlyCostsPref,
  /** Household mode (v0.63): two people, extension cards, who spent what, settle-up. */
  household: HOUSEHOLD_DEFAULT as HouseholdPref,
  /** Payday routine (bell, Today, Balance check-in): on or off, and the steps ticked, by payday. */
  paydayRoutine: { enabled: true, ticks: {} as Record<string, StepId[]> },
  /** Reports → Subscriptions: the ones you said you no longer use (by key). */
  subscriptions: { notUsing: [] } as SubscriptionsPref,
  /** A gentle reminder in the bell when no backup file was downloaded in 30 days. */
  backupReminder: true,
  /** Plan → What if: saved scenarios. */
  whatIfPresets: [] as WhatIfPreset[],
  /** Wealth → Pension & FCL: salary, employer start, statement balances and the assumptions. */
  pension: PENSION_DEFAULT as PensionPref,
  /** Wealth → Warranties: things bought with a warranty (their receipt photos stay on the device). */
  warranties: WARRANTIES_DEFAULT as WarrantiesPref,
};

export interface ReviewProgress { step: number; doneAt?: number; commitment?: string }

export interface FxPrefs {
  /** auto = BCCR when a token is set, then the free market rate; manual = always type it. */
  source: 'auto' | 'bccr' | 'market' | 'manual';
  /** BCCR reference rate: sell (venta, what a card charge uses) or buy (compra). */
  side: 'sell' | 'buy';
  bccrName: string; bccrEmail: string; bccrToken: string;
}

export const DASH_CARDS: { id: string; label: string }[] = [
  { id: 'coach', label: 'Coach: top 3 alerts' },
  { id: 'insights', label: 'What happened' },
  { id: 'upcoming', label: 'Coming up (30 days)' },
  { id: 'waterfall', label: 'Where the month’s money went (waterfall)' },
  { id: 'pace', label: 'Spending pace' },
  { id: 'flow', label: 'Income vs expenses' },
  { id: 'groups', label: 'Spending by group' },
  { id: 'where', label: 'Where it went' },
  { id: 'budget', label: 'Budget health' },
  { id: 'freecash', label: 'Free cash by month' },
  { id: 'networth', label: 'Net worth' },
  { id: 'cards', label: 'Credit cards' },
  { id: 'debts', label: 'Debts' },
  { id: 'calendar', label: 'Daily spending calendar' },
];
export type PrefKey = keyof typeof PREF_DEFAULTS;

/**
 * A preference as the app uses it: the stored value laid over its default (objects are merged, so a new field
 * added in an update gets its default), or the default when nothing is stored. Used by the app and the Coach
 * worker alike.
 */
export function resolvePref<K extends PrefKey>(key: K, stored: unknown): (typeof PREF_DEFAULTS)[K] {
  const def = PREF_DEFAULTS[key];
  if (stored === undefined) return def;
  if (typeof def !== 'object' || def === null || Array.isArray(def)) return stored as (typeof PREF_DEFAULTS)[K];
  return { ...(def as object), ...(stored as object) } as (typeof PREF_DEFAULTS)[K];
}
