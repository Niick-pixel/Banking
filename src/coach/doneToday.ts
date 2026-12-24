/**
 * "Done for today": what the Coach shows when every alert has been handled, and when snoozed ones come back.
 * Pure; the Coach page renders it.
 */
import type { CoachState, Insight, JournalEntry } from './types';

export interface Handled { dismissed: number; acted: number; snoozed: number }

/**
 * What you handled today, from the journal: each alert counts once, by the last thing you did with it
 * (acting beats dismissing beats snoozing). `dayOf` turns a journal time into your local day.
 */
export function handledToday(journal: JournalEntry[], today: string, dayOf: (iso: string) => string): Handled {
  const rank: Record<string, number> = { acted: 3, dismissed: 2, not_useful: 2, snoozed: 1 };
  const best = new Map<string, string>();
  for (const e of journal) {
    if (!(e.action in rank) || dayOf(e.at) !== today) continue;
    const cur = best.get(e.dedupeKey);
    if (!cur || rank[e.action]! >= rank[cur]!) best.set(e.dedupeKey, e.action);
  }
  const out: Handled = { dismissed: 0, acted: 0, snoozed: 0 };
  for (const a of best.values()) { if (a === 'acted') out.acted++; else if (a === 'snoozed') out.snoozed++; else out.dismissed++; }
  return out;
}

export interface Snoozed { insight: Insight; until: string }

/** Alerts that still apply but are snoozed, soonest back first. They come back on their `until` day. */
export function snoozedAlerts(insights: Insight[], state: Pick<CoachState, 'snoozed' | 'dismissed'>, today: string): Snoozed[] {
  return insights
    .filter((i) => !state.dismissed[i.dedupeKey] && (state.snoozed[i.dedupeKey] ?? '') > today)
    .map((insight) => ({ insight, until: state.snoozed[insight.dedupeKey]! }))
    .sort((a, b) => a.until.localeCompare(b.until) || (b.insight.priority ?? 0) - (a.insight.priority ?? 0));
}

const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "tomorrow", "on Monday" (within a week), else "on 4 Jan". */
export function returnsWhen(until: string, today: string): string {
  const days = Math.round((Date.parse(`${until}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days < 7) return `on ${WD[new Date(`${until}T12:00:00Z`).getUTCDay()]}`;
  return `on ${Number(until.slice(8, 10))} ${MS[Number(until.slice(5, 7)) - 1]}`;
}

/** "3 handled today: 1 acted on, 1 dismissed, 1 snoozed." */
export function handledSentence(h: Handled): string {
  const n = h.acted + h.dismissed + h.snoozed;
  if (n === 0) return 'Nothing new came up today.';
  const parts = [h.acted && `${h.acted} acted on`, h.dismissed && `${h.dismissed} dismissed`, h.snoozed && `${h.snoozed} snoozed`].filter(Boolean);
  return `${n} alert${n === 1 ? '' : 's'} handled today: ${parts.join(', ')}.`;
}

export interface FactInput {
  wins: Insight[];
  moneyNotWasted: number;
  /** Alerts that went away on their own (your doing) in the last 30 days. */
  resolved30: number;
  safeTone?: 'good' | 'tight' | 'negative';
  fmt: (n: number) => string;
}

/** One good thing, true and specific when the data has one. */
export function positiveFact(f: FactInput): string {
  const win = f.wins[0];
  if (win) return win.title;
  if (f.moneyNotWasted > 0) return `Cooling-off has kept ${f.fmt(f.moneyNotWasted)} in your pocket so far.`;
  if (f.resolved30 > 0) return `${f.resolved30} alert${f.resolved30 === 1 ? '' : 's'} cleared up in the last 30 days because of what you changed.`;
  if (f.safeTone === 'good') return 'Your bills and savings are covered until payday.';
  return 'You went through every alert. That habit is what keeps money calm.';
}

/** Alerts marked resolved in the journal within `days` of `today`. */
export function resolvedSince(journal: JournalEntry[], today: string, dayOf: (iso: string) => string, days = 30): number {
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
  return new Set(journal.filter((e) => e.action === 'resolved' && dayOf(e.at) >= from && dayOf(e.at) <= today).map((e) => e.dedupeKey)).size;
}
