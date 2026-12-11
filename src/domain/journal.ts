/**
 * Double-entry journal: the one place that decides what a movement IS.
 *
 * Every movement becomes postings on accounts of five kinds, and its postings always add up to zero
 * (in the movement's currency). Debit is positive:
 *
 *   asset      your money: checking, cash, savings, funds, associations, Money I lent, resale stock
 *   liability  what you owe: each credit card, each loan (e.g. your girlfriend's)
 *   expense    what you consumed, by budget category (interest included)
 *   income     what you earned, by category
 *   equity     where untracked money starts/ends: opening balances, corrections, currency differences
 *
 * So the questions that kept going wrong have one answer each:
 *   - a purchase on a card       → liability:card  − / expense +   (spending, once)
 *   - a refund to that card      → liability:card  + / expense −   (spending undone, NOT income)
 *   - paying the card            → asset −  / liability:card +     (debt paid down, NOT spending)
 *   - saving for her (Hers fund) → asset −  / asset(fund) +        (still your asset, set aside)
 *   - paying her back            → asset −  / liability:debt +     (debt paid down, NOT spending;
 *                                   only an interest part is an expense)
 * Every total the app shows (spending, saved, paid down, balances, what you owe) is a sum of postings.
 */
import type { Account, Debt, Side, Transaction } from './schemas';

export type Book = 'asset' | 'liability' | 'income' | 'expense' | 'equity';

export interface Posting {
  book: Book;
  /** Account key: 'acct:<id>' (asset/liability by type), 'debt:<id>', 'cat:<categoryId>', 'inventory', 'equity:*'. */
  key: string;
  /** Debit positive, credit negative, in `currency` minor units. */
  amount: number;
  currency: string;
  /** For your own accounts: the real account and fund, so balances per account/fund come straight from here. */
  accountId?: string;
  potId?: string;
}

export interface JournalContext {
  accountType: (accountId: string) => Account['type'] | undefined;
  accountCurrency?: (accountId: string) => string | undefined;
}

const UNCATEGORIZED = 'cat:uncategorized';

/** Your own account (or fund in it): an asset, except a credit card, which is a liability. */
export function placePosting(side: Side, amount: number, currency: string, ctx: JournalContext): Posting {
  const type = ctx.accountType(side.accountId);
  return { book: type === 'credit_card' ? 'liability' : 'asset', key: `acct:${side.accountId}`, amount, currency, accountId: side.accountId, potId: side.potId };
}

/** The balanced postings of one movement. */
export function postingsOf(tx: Transaction, ctx: JournalContext): Posting[] {
  const cur = tx.currency;
  const place = (s: Side, a: number, c: string = cur) => placePosting(s, a, c, ctx);
  switch (tx.kind) {
    case 'income':
      // A refund puts money back where the purchase came from and takes it off that category's spending.
      if (tx.tags.includes('refund')) return [place(tx.to, tx.amount), { book: 'expense', key: tx.categoryId ? `cat:${tx.categoryId}` : UNCATEGORIZED, amount: -tx.amount, currency: cur }];
      return [place(tx.to, tx.amount), { book: 'income', key: tx.categoryId ? `cat:${tx.categoryId}` : UNCATEGORIZED, amount: -tx.amount, currency: cur }];
    case 'expense': {
      const out = place(tx.from, -tx.amount);
      // Stock bought to resell stays yours (an asset) until it's sold.
      if (tx.tags.includes('investment')) return [out, { book: 'asset', key: 'inventory', amount: tx.amount, currency: cur }];
      if (tx.splits?.length) return [out, ...tx.splits.map((s): Posting => ({ book: 'expense', key: `cat:${s.categoryId}`, amount: s.amount, currency: cur }))];
      return [out, { book: 'expense', key: tx.categoryId ? `cat:${tx.categoryId}` : UNCATEGORIZED, amount: tx.amount, currency: cur }];
    }
    case 'debt_payment': {
      const principal = tx.amount - tx.interestPortion;
      const ps: Posting[] = [place(tx.from, -tx.amount), { book: 'liability', key: `debt:${tx.debtId}`, amount: principal, currency: cur }];
      if (tx.interestPortion) ps.push({ book: 'expense', key: `cat:${tx.categoryId}`, amount: tx.interestPortion, currency: cur });
      return ps;
    }
    case 'debt_draw':
      // Money arrives and you owe that much more: an asset up, the loan up. Never income.
      return [place(tx.to, tx.amount), { book: 'liability', key: `debt:${tx.debtId}`, amount: -tx.amount, currency: cur }];
    case 'transfer': {
      const toCur = tx.toAmount !== undefined ? ctx.accountCurrency?.(tx.to.accountId) ?? cur : cur;
      const ps = [place(tx.from, -tx.amount), place(tx.to, tx.toAmount ?? tx.amount, toCur)];
      // Different currencies (or a different amount arriving): each side balances through equity in its own currency.
      if (toCur !== cur || (tx.toAmount !== undefined && tx.toAmount !== tx.amount)) ps.push({ book: 'equity', key: 'equity:fx', amount: tx.amount, currency: cur }, { book: 'equity', key: 'equity:fx', amount: -(tx.toAmount ?? tx.amount), currency: toCur });
      return ps;
    }
    case 'savings':
      return [place(tx.from, -tx.amount), place(tx.to, tx.amount)];
    case 'adjustment':
      return [place(tx.side, tx.signedAmount), { book: 'equity', key: 'equity:corrections', amount: -tx.signedAmount, currency: cur }];
  }
}

/** A loan's own entries: what you borrowed (before tracking) and corrections you confirmed. */
export function debtOpeningPostings(debt: Debt): { date: string; postings: Posting[] }[] {
  const out = [{ date: debt.startDate, postings: [
    { book: 'liability' as const, key: `debt:${debt.id}`, amount: -debt.originalAmount, currency: 'CRC' },
    { book: 'equity' as const, key: 'equity:opening', amount: debt.originalAmount, currency: 'CRC' },
  ] }];
  for (const a of debt.adjustments ?? []) out.push({ date: a.date, postings: [
    { book: 'liability', key: `debt:${debt.id}`, amount: a.amount, currency: 'CRC' },
    { book: 'equity', key: 'equity:corrections', amount: -a.amount, currency: 'CRC' },
  ] });
  return out;
}

/** Per currency, a movement's postings must add up to zero. Returns the imbalance per currency (empty = balanced). */
export function imbalance(ps: Posting[]): Record<string, number> {
  const sum: Record<string, number> = {};
  for (const p of ps) sum[p.currency] = (sum[p.currency] ?? 0) + p.amount;
  for (const k of Object.keys(sum)) if (sum[k] === 0) delete sum[k];
  return sum;
}

/** Trial balance: the sum of every account by key over a set of movements. Liabilities show negative (owed). */
export function trialBalance(txs: Transaction[], ctx: JournalContext, debts: Debt[] = []): Map<string, { book: Book; balance: number }> {
  const out = new Map<string, { book: Book; balance: number }>();
  const add = (p: Posting) => { const e = out.get(p.key) ?? { book: p.book, balance: 0 }; e.balance += p.amount; out.set(p.key, e); };
  for (const tx of txs) for (const p of postingsOf(tx, ctx)) add(p);
  for (const d of debts) for (const e of debtOpeningPostings(d)) for (const p of e.postings) add(p);
  return out;
}
