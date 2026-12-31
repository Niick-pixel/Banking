/**
 * Why doesn't an account match the bank? Every balance in the app is worked out from one list of movements (opening
 * balance + every movement that has happened, ledger.ts), so a gap always has a cause in that list or in the bank.
 * This looks for the usual ones and says how much of the gap each could explain, so a check-in finds discrepancies
 * instead of being a second place where balances are typed.
 *
 *   gap = bank − app (signed, in the account's currency; a card owes as a negative balance).
 */
import type { Account, BalanceSnapshot, Transaction } from './schemas';
import { effectOn } from './explain';
import { happened } from './ledger';
import type { ISODate } from '../lib/dates';

export type ClueKind = 'before-start' | 'future' | 'past-fix' | 'duplicate' | 'pending' | 'flipped' | 'other-account' | 'dollar-rate' | 'estimated-date';

export interface Clue {
  kind: ClueKind;
  /** How much of the gap this would close if it is the cause (same sign as the gap means it closes it). */
  amount: number;
  /** True when this alone explains the whole gap (within ₡1 / 1 cent). */
  exact: boolean;
  txIds: string[];
  /** Plain words: what was found. */
  text: string;
  /** For 'other-account': where the movement might belong instead. */
  accountId?: string;
}

const near = (a: number, b: number) => Math.abs(a - b) <= 100;
const daysBetween = (a: ISODate, b: ISODate) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;

export interface GapInput {
  account: Account;
  accounts: Account[];
  txs: Transaction[];
  snapshots: BalanceSnapshot[];
  gap: number;
  today: ISODate;
  /** Today's rate, céntimos per dollar, for dollar purchases on a colón account. */
  rate?: number | null;
  fmt: (v: number) => string;
}

/** The clues, the most likely first (those that explain the whole gap, then the largest). */
export function findGapCauses({ account, accounts, txs, snapshots, gap, today, rate, fmt }: GapInput): Clue[] {
  if (gap === 0) return [];
  const id = account.id;
  const clues: Clue[] = [];
  const add = (c: Omit<Clue, 'exact'>) => { if (c.amount !== 0 && c.txIds.length) clues.push({ ...c, exact: near(c.amount, gap) }); };
  const mine = txs.filter((t) => effectOn(t, id) !== 0);
  const counted = mine.filter((t) => t.date >= account.openingDate && happened(t, today));
  const lastCheck = snapshots.filter((s) => s.accountId === id && s.date < today).sort((a, b) => a.date.localeCompare(b.date)).at(-1)?.date ?? account.openingDate;

  // 1. Logged with a date before the account's starting date: left out of the balance on purpose (the starting
  //    balance already holds them). If the starting balance was typed later, they belong in.
  //    Only the 45 days before the start: older history (a workbook's years) is never what a quincena's gap is.
  const startMinus45 = new Date(Date.parse(`${account.openingDate}T00:00:00Z`) - 45 * 86_400_000).toISOString().slice(0, 10);
  const before = mine.filter((t) => t.date < account.openingDate && t.date >= startMinus45);
  const beforeSum = before.reduce((s, t) => s + effectOn(t, id), 0);
  add({ kind: 'before-start', amount: beforeSum, txIds: before.map((t) => t.id), text: `${before.length} movement${before.length === 1 ? '' : 's'} dated before this account starts in the app (${account.openingDate}), worth ${fmt(beforeSum)}. They are not in its balance.` });

  // 2. Dated in the future: not counted yet, though the bank may already show them.
  const future = mine.filter((t) => t.date >= account.openingDate && !happened(t, today));
  const futureSum = future.reduce((s, t) => s + effectOn(t, id), 0);
  add({ kind: 'future', amount: futureSum, txIds: future.map((t) => t.id), text: `${future.length} movement${future.length === 1 ? '' : 's'} dated after today, worth ${fmt(futureSum)}: not counted yet.` });

  // 3. Earlier check-in corrections: if the real movement was logged afterwards, the money counts twice.
  const fixes = counted.filter((t) => t.tags.includes('check-in'));
  for (const f of fixes) {
    const e = effectOn(f, id);
    add({ kind: 'past-fix', amount: -e, txIds: [f.id], text: `A check-in on ${f.date} ${f.kind === 'adjustment' ? 'corrected the balance' : 'logged the gap as spending'} by ${fmt(e)}. If you later logged the real movement too, it counts twice.` });
  }

  // 4. Possible copies: same amount, same direction, within two days.
  const seen = new Set<string>();
  const sorted = [...counted].sort((a, b) => a.date.localeCompare(b.date));
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i]!;
    if (seen.has(a.id) || a.tags.includes('check-in')) continue;
    for (let j = i + 1; j < sorted.length && daysBetween(a.date, sorted[j]!.date) <= 2; j++) {
      const b = sorted[j]!;
      if (seen.has(b.id) || effectOn(b, id) !== effectOn(a, id) || a.kind !== b.kind) continue;
      if (a.linkId && a.linkId === b.linkId) continue;
      seen.add(b.id);
      add({ kind: 'duplicate', amount: -effectOn(b, id), txIds: [a.id, b.id], text: `Two movements of ${fmt(Math.abs(effectOn(a, id)))} on ${a.date} and ${b.date}${a.description || b.description ? ` (“${(a.description || b.description).slice(0, 40)}”)` : ''}. A copy?` });
      break;
    }
  }

  // 5. One movement since the last check-in that matches the gap exactly.
  const recent = counted.filter((t) => t.date > lastCheck && !t.tags.includes('check-in'));
  for (const t of recent) {
    const e = effectOn(t, id);
    if (near(-e, gap)) add({ kind: 'pending', amount: -e, txIds: [t.id], text: `${t.date} “${t.description || 'movement'}” is ${fmt(Math.abs(e))}, exactly the gap. The bank may not show it yet (pending), or it went through another account.` });
    else if (near(-2 * e, gap)) add({ kind: 'flipped', amount: -2 * e, txIds: [t.id], text: `${t.date} “${t.description || 'movement'}” is half the gap: logged the wrong way round (money in instead of out, or the reverse)?` });
  }

  // 6. A movement on another account of the same currency, of exactly the gap: logged on the wrong account?
  if (Math.abs(gap) > 100) {
    for (const t of txs) {
      if (t.date <= lastCheck || !happened(t, today) || effectOn(t, id) !== 0) continue;
      for (const o of accounts) {
        if (o.id === id || o.currency !== account.currency) continue;
        const e = effectOn(t, o.id);
        if (e !== 0 && near(e, gap)) add({ kind: 'other-account', amount: e, txIds: [t.id], accountId: o.id, text: `${t.date} “${t.description || 'movement'}” (${fmt(Math.abs(e))}) is on ${o.name}. If it was this account, that's the gap.` });
      }
    }
  }

  // 7. Dollar purchases kept in colones at the day's rate; the bank keeps them in dollars.
  if (rate && account.currency === 'CRC') {
    const usd = counted.filter((t) => t.fx && t.fx.currency === 'USD' && t.date > lastCheck);
    const diff = usd.reduce((s, t) => s + Math.sign(effectOn(t, id)) * Math.round((t.fx!.amount * (rate - t.fx!.rate)) / 100), 0);
    if (Math.abs(diff) >= 100) add({ kind: 'dollar-rate', amount: diff, txIds: usd.map((t) => t.id), text: `${usd.length} dollar movement${usd.length === 1 ? ' was' : 's were'} saved at their day's rate; at today's rate they're worth ${fmt(Math.abs(diff))} ${diff < 0 ? 'more' : 'less'}. That part of the gap is the rate, not a missing movement.` });
  }

  // 8. Rows from a workbook with an estimated date.
  const est = recent.filter((t) => t.dateEstimated);
  const estSum = est.reduce((s, t) => s + effectOn(t, id), 0);
  add({ kind: 'estimated-date', amount: -estSum, txIds: est.map((t) => t.id), text: `${est.length} movement${est.length === 1 ? ' has' : 's have'} a guessed date (from a workbook), worth ${fmt(estSum)}.` });

  // Only clues that point the right way (they would shrink the gap), exact ones first, then the largest.
  return clues
    // It must point the right way and be no bigger than the gap (a ₡50M clue can't explain ₡4,500).
    .filter((c) => Math.sign(c.amount) === Math.sign(gap) && Math.abs(c.amount) <= Math.abs(gap) * 1.05 + 100)
    .sort((a, b) => Number(b.exact) - Number(a.exact) || Math.abs(b.amount) - Math.abs(a.amount))
    .slice(0, 8);
}
