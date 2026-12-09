/**
 * Ledger derivation. Everything the app shows (balances, monthly flows, debt
 * balances) is computed here from transactions. Nothing is stored, so nothing drifts.
 *
 * Classification comes from the double-entry journal (journal.ts), so nothing is counted twice:
 *  - income        → Income
 *  - expense       → Expenses (by category / splits); on a card it also raises what you owe on it
 *  - debt_payment  → Paid down debt (principal: the loan's balance goes down) + Expenses (interest part only)
 *  - transfer      → nothing, except: to a card ('card-payment') = paid down card debt;
 *                    resale stock ('investment') = Invested
 *  - savings       → Saved (+ deposit / − withdrawal). Never an expense.
 *  - adjustment    → nothing in flows; only fixes balances.
 *  - Anything paid FROM a savings place (a fund, or a savings-type account) also reduces Saved by the
 *    same amount. The money was counted as saved when it went in, so free cash is not hit twice.
 * Left over (free cash) = income − expenses − saved − invested − loan principal paid. Card payments
 * are not subtracted again: the purchases on the card already were, as expenses.
 */
import type { Account, Debt, Side, Transaction } from './schemas';
import { postingsOf } from './journal';
import { monthKey, type ISODate, type MonthKey } from '../lib/dates';
import { MoneyError } from '../lib/money';

export interface Posting { accountId: string; potId?: string; amount: number }

/** What a movement does to your own accounts and funds: the journal's postings on them. */
export function legs(tx: Transaction): Posting[] {
  return postingsOf(tx, { accountType: () => undefined }).filter((p) => p.accountId).map((p) => ({ accountId: p.accountId!, potId: p.potId, amount: p.amount }));
}

export const SAVINGS_ACCOUNT_TYPES: ReadonlySet<Account['type']> = new Set([
  'savings', 'goal_savings', 'association_voluntary', 'association_cesantia', 'loan_fund', 'investment',
]);

export interface AccountBalance {
  accountId: string;
  total: number;
  /** Per pot. Money in the account not assigned to any pot is under `unassigned`. */
  pots: Map<string, number>;
  unassigned: number;
}

/**
 * Has this movement happened by `today`? Dated rows: on/before today. Undated workbook rows
 * sit on their month's last day but were logged during that month, so they count from the month's start.
 */
export function happened(t: Transaction, today: ISODate): boolean {
  return t.date <= today || (!!t.dateEstimated && t.date.slice(0, 7) <= today.slice(0, 7));
}

/**
 * THE balance of every account right now, used by every screen (Funds, Check-in, Coach,
 * Accounts, Wealth, Dashboard): opening balance + every movement that has happened.
 * A check-in that differs from the bank adds an adjustment, so this always lands on the bank figure.
 */
export function balancesNow(accounts: Account[], txs: Transaction[], today: ISODate): Map<string, AccountBalance> {
  return accountBalances(accounts, txs.filter((t) => happened(t, today)));
}

/** Balance = opening balance + every posting dated on/after the opening date (and ≤ asOf). */
export function accountBalances(accounts: Account[], txs: Transaction[], asOf?: ISODate): Map<string, AccountBalance> {
  const out = new Map<string, AccountBalance>();
  const opening = new Map<string, ISODate>();
  for (const a of accounts) {
    out.set(a.id, { accountId: a.id, total: a.openingBalance, pots: new Map(), unassigned: a.openingBalance });
    opening.set(a.id, a.openingDate);
  }
  for (const tx of txs) {
    if (asOf && tx.date > asOf) continue;
    for (const leg of legs(tx)) {
      const b = out.get(leg.accountId);
      if (!b) throw new MoneyError(`Transaction ${tx.id} points at unknown account ${leg.accountId}`);
      if (tx.date < opening.get(leg.accountId)!) continue;
      b.total += leg.amount;
      if (leg.potId) b.pots.set(leg.potId, (b.pots.get(leg.potId) ?? 0) + leg.amount);
      else b.unassigned += leg.amount;
      if (!Number.isSafeInteger(b.total)) throw new MoneyError('Balance overflow');
    }
  }
  return out;
}

export interface MonthFlow {
  month: MonthKey;
  /** Paid to credit cards this month (cash out). Shown on its budget line, not in expenses. */
  cardPaid: number;
  /** Loan principal paid this month (e.g. paying your girlfriend back): debt paid down, not spending. */
  loanPaid: number;
  /** Interest paid on loans this month (an expense, included in `expenses`). */
  interestPaid: number;
  income: number;
  /** What you consumed: the journal's expense accounts (loan interest included, loan principal not). */
  expenses: number;
  /** Everything paid on loans (principal + interest). */
  debtService: number;
  /** Net saved: deposits − withdrawals − spending paid from savings. */
  saved: number;
  /** Part of `expenses` that was paid from savings/pots (already counted when saved). */
  paidFromSavings: number;
  /** Bought to resell (Investment categories, or tagged 'investment'): not spending, comes back as sales. */
  invested: number;
  /** Signed totals by category id (savings withdrawals are negative). */
  byCategory: Map<string, number>;
  net: number;      // income − expenses
  freeCash: number; // net − saved − invested − loanPaid
}

export interface FlowContext {
  accountType: (accountId: string) => Account['type'] | undefined;
  /** Convert a transaction's amount into base-currency minor units. Defaults to identity for CRC. */
  toBase?: (amount: number, tx: Transaction) => number;
}

export function isSavingsPlace(side: Side, ctx: FlowContext): boolean {
  if (side.potId) return true;
  const t = ctx.accountType(side.accountId);
  return t !== undefined && SAVINGS_ACCOUNT_TYPES.has(t);
}

export function emptyFlow(month: MonthKey): MonthFlow {
  return { month, income: 0, expenses: 0, debtService: 0, saved: 0, paidFromSavings: 0, invested: 0, cardPaid: 0, loanPaid: 0, interestPaid: 0, byCategory: new Map(), net: 0, freeCash: 0 };
}

export function monthlyFlows(txs: Transaction[], ctx: FlowContext): Map<MonthKey, MonthFlow> {
  const flows = new Map<MonthKey, MonthFlow>();
  const base = (amt: number, tx: Transaction) => {
    if (ctx.toBase) return ctx.toBase(amt, tx);
    if (tx.currency !== 'CRC') throw new MoneyError(`Need an exchange rate for ${tx.currency} transaction ${tx.id}`);
    return amt;
  };
  const addCat = (f: MonthFlow, cat: string | undefined, amt: number) => {
    if (cat) f.byCategory.set(cat, (f.byCategory.get(cat) ?? 0) + amt);
  };
  for (const tx of txs) {
    const m = monthKey(tx.date);
    let f = flows.get(m);
    if (!f) flows.set(m, (f = emptyFlow(m)));
    for (const p of postingsOf(tx, ctx)) {
      const a = base(p.amount, tx);
      const cat = p.key.startsWith('cat:') && p.key !== 'cat:uncategorized' ? p.key.slice(4) : undefined;
      if (p.book === 'income') { f.income -= a; addCat(f, cat, -a); }
      else if (p.book === 'expense') {
        f.expenses += a; addCat(f, cat, a);
        if (tx.kind === 'debt_payment') { f.interestPaid += a; f.debtService += a; }
      } else if (p.key === 'inventory') { f.invested += a; if (tx.kind === 'expense') addCat(f, tx.categoryId, a); }
      else if (p.key.startsWith('debt:') && tx.kind === 'debt_payment') { f.loanPaid += a; f.debtService += a; addCat(f, tx.categoryId, a); }
      else if (p.book === 'liability' && a > 0 && tx.kind === 'transfer' && tx.tags.includes('card-payment')) { f.cardPaid += a; addCat(f, tx.categoryId, a); }
    }
    // Older resale purchases were moved into a "Resale stock" account: still money invested.
    if (tx.kind === 'transfer' && tx.tags.includes('investment')) f.invested += base(tx.amount, tx);
    if (tx.kind === 'savings') {
      const a = base(tx.amount, tx) * (tx.direction === 'deposit' ? 1 : -1);
      f.saved += a; addCat(f, tx.categoryId, a);
    }
    if ((tx.kind === 'expense' && !tx.tags.includes('investment')) || tx.kind === 'debt_payment') {
      if (isSavingsPlace(tx.from, ctx)) { const a = base(tx.amount, tx); f.saved -= a; f.paidFromSavings += a; }
    }
  }
  for (const f of flows.values()) {
    f.net = f.income - f.expenses;
    f.freeCash = f.net - f.saved - f.invested - f.loanPaid;
  }
  return flows;
}

export interface DebtStatus {
  debtId: string;
  /** Sum of non-ledger principal adjustments. */
  adjusted: number;
  principalPaid: number;
  interestPaid: number;
  balance: number;
  /** Confirmed (statement) balance minus derived balance; 0 when they agree or no confirmation exists. */
  gapVsConfirmed: number;
}

export function debtStatus(debt: Debt, txs: Transaction[]): DebtStatus {
  let principalPaid = 0, interestPaid = 0;
  for (const tx of txs) {
    if (tx.kind !== 'debt_payment' || tx.debtId !== debt.id) continue;
    principalPaid += tx.amount - tx.interestPortion;
    interestPaid += tx.interestPortion;
  }
  const adjusted = (debt.adjustments ?? []).reduce((a, x) => a + x.amount, 0);
  const balance = debt.originalAmount - principalPaid - adjusted;
  let gap = 0;
  if (debt.confirmedBalance) {
    const upTo = txs
      .filter((t) => t.kind === 'debt_payment' && t.debtId === debt.id && t.date <= debt.confirmedBalance!.date)
      .reduce((s, t) => s + (t.kind === 'debt_payment' ? t.amount - t.interestPortion : 0), 0);
    const adjUpTo = (debt.adjustments ?? []).filter((x) => x.date <= debt.confirmedBalance!.date).reduce((a, x) => a + x.amount, 0);
    gap = debt.confirmedBalance.amount - (debt.originalAmount - upTo - adjUpTo);
  }
  return { debtId: debt.id, adjusted, principalPaid, interestPaid, balance, gapVsConfirmed: gap };
}

export interface PotMonth { month: string; byOwner: Record<'mine' | 'hers' | 'shared', number>; net: number; endBalance: number }

/** Month-by-month change per pot owner for a year, with the running total of all pots. */
export function potsByMonth(pots: { id: string; owner: 'mine' | 'hers' | 'shared' }[], txs: Transaction[], year: number): PotMonth[] {
  const owner = new Map(pots.map((p) => [p.id, p.owner]));
  const months: PotMonth[] = Array.from({ length: 12 }, (_, i) => ({ month: `${year}-${String(i + 1).padStart(2, '0')}`, byOwner: { mine: 0, hers: 0, shared: 0 }, net: 0, endBalance: 0 }));
  let opening = 0;
  for (const tx of txs) {
    for (const leg of legs(tx)) {
      const o = leg.potId ? owner.get(leg.potId) : undefined;
      if (!o) continue;
      const y = Number(tx.date.slice(0, 4));
      if (y < year) { opening += leg.amount; continue; }
      if (y > year) continue;
      const m = months[Number(tx.date.slice(5, 7)) - 1]!;
      m.byOwner[o] += leg.amount; m.net += leg.amount;
    }
  }
  let run = opening;
  for (const m of months) { run += m.net; m.endBalance = run; }
  return months;
}
