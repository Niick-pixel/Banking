/**
 * Data quality (v0.43): the "To review" queue, statement reconcile, and since-last-run for recurring
 * items. Pure functions over the ledger; the pages save through the repo.
 */
import type { Account, RecurringRule, Transaction } from './schemas';
import { legs } from './ledger';
import { occurrences, recurringTxId, templateAmount } from './recurring';
import type { ISODate } from '../lib/dates';

const addDays = (d: ISODate, n: number): ISODate => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

// ── To review ───────────────────────────────────────────────────────────────
export type ReviewReason = 'imported' | 'alert' | 'auto' | 'uncategorized' | 'flagged';
export const REASON_LABEL: Record<ReviewReason, string> = {
  imported: 'From a statement', alert: 'From a bank alert', auto: 'Posted automatically', uncategorized: 'No category', flagged: 'Marked to review',
};

/** Why a movement is waiting for a look, or null when it isn't. You never review what you typed in yourself. */
export function reviewReason(t: Transaction): ReviewReason | null {
  if (t.kind === 'expense' && !t.categoryId && !t.splits?.length) return 'uncategorized';
  if (t.reviewed !== false) return null;
  if (t.importBatchId || t.importRef) return 'imported';
  if (t.tags.includes('bank-alert')) return 'alert';
  if (t.recurringId) return 'auto';
  return 'flagged';
}

/** The queue, oldest first so nothing sits forever. */
export function reviewQueue(txs: Transaction[]): { tx: Transaction; reason: ReviewReason }[] {
  return txs.map((tx) => ({ tx, reason: reviewReason(tx) })).filter((x): x is { tx: Transaction; reason: ReviewReason } => x.reason !== null)
    .sort((a, b) => a.tx.date.localeCompare(b.tx.date) || a.tx.createdAt - b.tx.createdAt);
}

// ── Reconcile ───────────────────────────────────────────────────────────────
export interface ReconRow { tx: Transaction; amount: number; locked: boolean }

/** This account's movements up to the statement date, with what each does to the balance (account currency). */
export function reconcileRows(acc: Account, txs: Transaction[], statementDate: ISODate): ReconRow[] {
  const out: ReconRow[] = [];
  for (const tx of txs) {
    if (tx.date > statementDate) continue;
    const amount = legs(tx).filter((l) => l.accountId === acc.id).reduce((s, l) => s + l.amount, 0);
    if (!amount && !legs(tx).some((l) => l.accountId === acc.id)) continue;
    out.push({ tx, amount, locked: !!acc.reconciledThrough && tx.date <= acc.reconciledThrough });
  }
  return out.sort((a, b) => a.tx.date.localeCompare(b.tx.date) || a.tx.createdAt - b.tx.createdAt);
}

/**
 * Cleared balance: opening balance + every movement already reconciled (on or before the last
 * reconcile date) + the ones ticked now. Reconcile can only finish when this equals the statement.
 */
export function clearedBalance(acc: Account, rows: ReconRow[], ticked: Set<string>): number {
  return acc.openingBalance + rows.reduce((s, r) => s + (r.locked || ticked.has(r.tx.id) ? r.amount : 0), 0);
}

/** Which rows start ticked: already cleared, or already locked by an earlier reconcile. */
export const initialTicks = (rows: ReconRow[]) => new Set(rows.filter((r) => r.locked || r.tx.cleared).map((r) => r.tx.id));

export interface ReconSummary { cleared: number; statement: number; diff: number; canFinish: boolean; unticked: number }
export function reconSummary(acc: Account, rows: ReconRow[], ticked: Set<string>, statement: number): ReconSummary {
  const cleared = clearedBalance(acc, rows, ticked);
  return { cleared, statement, diff: statement - cleared, canFinish: cleared === statement, unticked: rows.filter((r) => !r.locked && !ticked.has(r.tx.id)).length };
}

// ── Since last time ─────────────────────────────────────────────────────────
export type RunStatus = 'posted' | 'pending' | 'skipped' | 'upcoming';
export interface RunItem { rule: RecurringRule; date: ISODate; status: RunStatus; amount: number; txId: string; posted?: Transaction }

/**
 * Every recurring occurrence since you last looked (and the next `ahead` days): what was posted for you,
 * what still waits for a yes, and what was skipped. Looks back at most 120 days.
 */
export function sinceLastRun(rules: RecurringRule[], txs: Transaction[], lastRun: ISODate | '', today: ISODate, ahead = 7): RunItem[] {
  const from = lastRun ? addDays(lastRun, 1) : addDays(today, -31);
  const lo = from < addDays(today, -120) ? addDays(today, -120) : from;
  const hi = addDays(today, ahead);
  const byId = new Map(txs.filter((t) => t.recurringId).map((t) => [t.id, t]));
  const out: RunItem[] = [];
  for (const r of rules) {
    if (!r.active || r.informational) continue;
    const end = r.endDate && r.endDate < hi ? r.endDate : hi;
    for (const date of occurrences(r.schedule, r.startDate, lo, end)) {
      const txId = recurringTxId(r.id, date);
      const posted = byId.get(txId);
      const status: RunStatus = posted ? 'posted' : (r.skipped ?? []).includes(date) ? 'skipped' : date > today ? 'upcoming' : 'pending';
      out.push({ rule: r, date, status, txId, posted, amount: posted && 'amount' in posted ? posted.amount : templateAmount(r) });
    }
  }
  const rank: Record<RunStatus, number> = { pending: 0, posted: 1, skipped: 2, upcoming: 3 };
  return out.sort((a, b) => rank[a.status] - rank[b.status] || a.date.localeCompare(b.date) || a.rule.name.localeCompare(b.rule.name));
}
