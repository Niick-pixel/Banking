/**
 * Credit cards as debt. A card is an account whose balance is negative while you
 * owe money; here it's turned around into "owed", with due dates, how much of the
 * limit is used, and a payoff estimate at its interest rate.
 */
import type { Account, BalanceSnapshot, Category as CatT, Transaction as TxT } from './schemas';
import type { AccountBalance } from './ledger';
import { daysInMonth, type ISODate } from '../lib/dates';

export interface CardStatus {
  account: Account;
  owed: number;                 // ≥ 0, in the card's currency
  limit?: number;
  utilization?: number;         // owed / limit
  nextDue?: ISODate;
  daysToDue?: number;
  lastCheckIn?: ISODate;
}
export interface CardsSummary {
  cards: CardStatus[];
  /** Owed on the colón cards only (pairs with `totalLimit` for utilization). */
  totalOwed: number;
  /** Owed on every card, dollar cards converted to colones (0 for them while no rate is known). */
  totalOwedCRC: number;
  totalLimit: number; utilization?: number; nextDue?: CardStatus;
}

/** Next date that is day `day` of a month (31 = last day), on or after `today`. */
export function nextDayOfMonth(day: number, today: ISODate): ISODate {
  let [y, m] = today.split('-').map(Number) as [number, number];
  for (let i = 0; i < 2; i++) {
    const d = Math.min(day, daysInMonth(y, m));
    const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (iso >= today) return iso;
    m++; if (m > 12) { m = 1; y++; }
  }
  return today;
}

export function cardsSummary(accounts: Account[], balances: Map<string, AccountBalance>, snapshots: BalanceSnapshot[], today: ISODate, toCRC: (amount: number, currency: string) => number = (n, c) => (c === 'CRC' ? n : 0)): CardsSummary {
  const cards = accounts.filter((a) => a.type === 'credit_card' && !a.archived).map((account): CardStatus => {
    const owed = Math.max(0, -(balances.get(account.id)?.total ?? 0));
    const nextDue = account.cardDueDay ? nextDayOfMonth(account.cardDueDay, today) : undefined;
    const last = snapshots.filter((s) => s.accountId === account.id && s.date <= today).sort((a, b) => a.date.localeCompare(b.date)).at(-1);
    return {
      account, owed, limit: account.cardLimit, utilization: account.cardLimit ? owed / account.cardLimit : undefined,
      nextDue, daysToDue: nextDue ? Math.round((Date.parse(nextDue) - Date.parse(today)) / 86_400_000) : undefined, lastCheckIn: last?.date,
    };
  }).sort((a, b) => toCRC(b.owed, b.account.currency) - toCRC(a.owed, a.account.currency) || b.owed - a.owed);
  const totalOwedCRC = cards.reduce((s, c) => s + toCRC(c.owed, c.account.currency), 0);
  const totalOwed = cards.reduce((s, c) => s + (c.account.currency === 'CRC' ? c.owed : 0), 0);
  const totalLimit = cards.reduce((s, c) => s + (c.account.currency === 'CRC' ? c.limit ?? 0 : 0), 0);
  const nextDue = cards.filter((c) => c.nextDue && c.owed > 0).sort((a, b) => a.nextDue!.localeCompare(b.nextDue!))[0];
  return { cards, totalOwed, totalOwedCRC, totalLimit, utilization: totalLimit ? totalOwed / totalLimit : undefined, nextDue };
}

// ── Card payments logged as spending ───────────────────────────────────────

/** A category meant for paying a card ("Credit card payment", "Pago de tarjeta"). */
export const isCardPaymentCategory = (c?: Pick<CatT, 'name'>) => !!c && /(credit\s*)?card\s*payment|pago.*tarjeta|tarjeta.*pago/i.test(c.name);
/** Words people use for a card payment in the description. */
const PAY_WORDS = /(card|tarjeta).*(payment|pago)|(min(imum|\.)?|late|full|total)\s*payment|pago\s*(m[ií]nimo|de contado|total|tarjeta)|abono/i;

export interface MisloggedCardPayment {
  tx: Extract<TxT, { kind: 'expense' }>;
  /** The card that was paid, when we know it (the expense was put on the card itself). */
  cardId?: string;
  /** Where the money really came from, when we know it (the expense came out of checking). */
  fromId?: string;
  /** Logged on the card: it ADDED to the debt instead of lowering it. */
  onCard: boolean;
}

/**
 * Card payments logged as an Expense. On the card itself this charges the card (the debt goes UP);
 * from checking, the money leaves but the card never goes down. A payment is a transfer checking → card.
 * Expenses you confirmed as real charges (fees, interest) carry the tag 'card-charge' and are left alone.
 */
export function misloggedCardPayments(txs: TxT[], accounts: Account[], categories: CatT[]): MisloggedCardPayment[] {
  const acc = new Map(accounts.map((a) => [a.id, a]));
  const cat = new Map(categories.map((c) => [c.id, c]));
  const out: MisloggedCardPayment[] = [];
  const firstCard = accounts.filter((a) => a.type === 'credit_card' && !a.archived).map((a) => a.openingDate).sort()[0];
  for (const t of txs) {
    if (t.kind !== 'expense' || t.tags.includes('card-charge')) continue;
    const c = t.categoryId ? cat.get(t.categoryId) : undefined;
    if (!isCardPaymentCategory(c) && !(c?.group === 'Debt Service' && PAY_WORDS.test(t.description))) continue;
    const from = acc.get(t.from.accountId);
    // Only movements a card's balance can see: older ones (e.g. imported from a workbook before the card
    // was added) never touched it, and on a cash budget they were rightly counted as expenses.
    if (from?.type === 'credit_card') { if (t.date >= from.openingDate) out.push({ tx: t, cardId: from.id, onCard: true }); }
    else if (firstCard && t.date >= firstCard) out.push({ tx: t, fromId: t.from.accountId, onCard: false });
  }
  return out.sort((a, b) => b.tx.date.localeCompare(a.tx.date));
}

/** The same money as a real payment: a transfer from `fromId` to the card. Same id, so it replaces the expense. */
export function asCardPayment(t: Extract<TxT, { kind: 'expense' }>, fromId: string, cardId: string): TxT {
  return {
    id: t.id, kind: 'transfer', date: t.date, dateEstimated: t.dateEstimated, currency: t.currency, fx: t.fx,
    description: t.description || 'Card payment', tags: [...new Set([...t.tags, 'card-payment'])], notes: t.notes,
    from: { accountId: fromId }, to: { accountId: cardId }, amount: t.amount, categoryId: t.categoryId, importBatchId: t.importBatchId,
    createdAt: t.createdAt, updatedAt: Date.now(),
  };
}
