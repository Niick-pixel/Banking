/**
 * What the Coach is given: the ledger plus its preferences, put together one way only. The app (on the main
 * thread) and the Coach worker both call this, so the alerts can't differ depending on where they ran.
 */
import type { Ledger } from '../app/ledgerCore';
import type { PREF_DEFAULTS } from '../domain/prefs';
import { buildContext, type Ctx } from './context';
import type { CoachRun } from './engine';
import type { CoachInput, CoachState } from './types';

type P = typeof PREF_DEFAULTS;
export interface CoachPrefValues {
  coach: P['coach'];
  budgetWarnPct: P['budgetWarnPct'];
  coachState: P['coachState'];
  savingsRateTarget: P['savingsRateTarget'];
  efTargetMonths: P['efTargetMonths'];
  payroll: P['payroll'];
  targets: P['targets'];
  challenges: P['challenges'];
  pension?: P['pension'];
}
export const COACH_PREF_KEYS = ['coach', 'budgetWarnPct', 'coachState', 'savingsRateTarget', 'efTargetMonths', 'payroll', 'targets', 'challenges', 'pension'] as const satisfies readonly (keyof CoachPrefValues)[];

/** The Coach state its rules read: everything but the journal (writing to the journal must not re-run them). */
export function ruleStateOf(state: CoachState): CoachState {
  const { journal: _journal, ...rest } = state;
  return rest as CoachState;
}

/** A fingerprint of everything in the preferences that changes the Coach's answer. */
export function coachPrefsKey(p: CoachPrefValues): string {
  return JSON.stringify([p.coach, p.budgetWarnPct, ruleStateOf(p.coachState), p.savingsRateTarget, p.efTargetMonths, p.payroll, p.targets, p.challenges, p.pension]);
}

export function coachInputOf(l: Pick<Ledger, 'transactions' | 'categories' | 'accounts' | 'pots' | 'budgets' | 'debts' | 'recurring' | 'selfLoans' | 'goals' | 'snapshots' | 'flows' | 'installments' | 'lendings' | 'products' | 'rates'>, p: CoachPrefValues, today: string, hour: number): CoachInput {
  // Settings → Budgets' alert threshold is R2's threshold unless you tuned R2 itself.
  const prefs = { ...p.coach, rules: { ...p.coach.rules, R2: { warnPct: p.budgetWarnPct, ...p.coach.rules.R2 } } };
  return {
    today, hour, transactions: l.transactions, categories: l.categories, accounts: l.accounts, pots: l.pots,
    budgets: l.budgets, debts: l.debts, recurring: l.recurring, selfLoans: l.selfLoans, goals: l.goals, snapshots: l.snapshots, flows: l.flows,
    prefs, state: ruleStateOf(p.coachState), savingsRateTarget: p.savingsRateTarget, efTargetMonths: p.efTargetMonths, payroll: p.payroll,
    installments: l.installments, lendings: l.lendings, products: l.products, rates: l.rates, targets: p.targets, challenges: p.challenges, pension: p.pension,
  };
}

/** A Coach run without its working context: plain data that can come back from the worker. */
export type CoachResult = Omit<CoachRun, 'ctx'>;

/** Put a worker's result back together with a context built here, on first use only (screens that need it). */
export function withContext(res: CoachResult, input: CoachInput): CoachRun {
  let ctx: Ctx | undefined;
  return Object.defineProperty({ ...res } as CoachRun, 'ctx', { enumerable: true, get: () => (ctx ??= buildContext(input)) });
}
