/**
 * Big buys: expensive things you want, each saved for in its own fund so the money
 * never mixes with the emergency fund or other savings. A big buy is a Goal with
 * `bigBuy: true` linked to its own Pot; putting money in is a move into that pot
 * (counted as saving when it comes from spending money), and buying it is one
 * expense paid from the pot.
 */
import type { Goal, Transaction } from './schemas';
import { goalProgress, type GoalProgress } from './goals';
import type { ISODate } from '../lib/dates';

export interface BigBuyStatus extends GoalProgress {
  /** Half of the monthly amount needed: what to set apart each quincena. */
  perQuincena?: number;
  /** You already have the full price in its fund. */
  canBuy: boolean;
  bought: boolean;
}

export function bigBuyStatus(g: Goal, saved: number, today: ISODate): BigBuyStatus {
  const p = goalProgress(g, saved, today);
  return {
    ...p,
    perQuincena: p.requiredMonthly !== undefined ? Math.ceil(p.requiredMonthly / 2 / 100) * 100 : undefined,
    canBuy: p.reached && !g.boughtAt,
    bought: !!g.boughtAt,
  };
}

/** Wishes first by how close they are; bought ones last, newest first. */
export function sortBigBuys<T extends { goal: Goal; status: BigBuyStatus }>(xs: T[]): T[] {
  return [...xs].sort((a, b) => {
    if (a.status.bought !== b.status.bought) return a.status.bought ? 1 : -1;
    if (a.status.bought) return (b.goal.boughtAt ?? '').localeCompare(a.goal.boughtAt ?? '');
    return b.status.pct - a.status.pct || a.goal.name.localeCompare(b.goal.name);
  });
}

type Base = { id: string; date: ISODate; now: number };
/** Money into the big buy's fund (from any of your places). Caller turns it into savings when it crosses from spending money. */
export function contribution(g: Goal, fromAccountId: string, fromPotId: string | undefined, intoAccountId: string, amount: number, b: Base): Extract<Transaction, { kind: 'transfer' }> {
  return {
    id: b.id, kind: 'transfer', date: b.date, dateEstimated: false, currency: g.currency,
    from: fromPotId ? { accountId: fromAccountId, potId: fromPotId } : { accountId: fromAccountId },
    to: { accountId: intoAccountId, potId: g.potId! }, amount,
    description: `Saved for ${g.name}`, tags: ['big-buy'], notes: '', createdAt: b.now, updatedAt: b.now,
  };
}

/** The purchase itself: one expense paid out of the big buy's fund. */
export function purchase(g: Goal, accountId: string, amount: number, categoryId: string, b: Base): Extract<Transaction, { kind: 'expense' }> {
  return {
    id: b.id, kind: 'expense', date: b.date, dateEstimated: false, currency: g.currency,
    from: { accountId, potId: g.potId! }, amount, categoryId,
    description: g.name, tags: ['big-buy'], notes: g.note ?? '', createdAt: b.now, updatedAt: b.now,
  };
}
