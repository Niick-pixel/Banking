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
import { cardDebtSplit, classify, isSettlement, ruleContextOf } from './rules';
import { monthKey, type ISODate, type MonthKey } from '../lib/dates';
import { MoneyError } from '../lib/money';

export interface Posting { accountId: string; potId?: string; amount: number }

/** What a movement does to your own accounts and funds: the journal's postings on them. */
// A movement's legs depend only on the movement, and movements are replaced (never edited) when they change,
// so each one is worked out once. The arrays are frozen so no caller can change a cached answer.
const legsCache = new WeakMap<Transaction, readonly Posting[]>();
export function legs(tx: Transaction): Posting[] {
  let out = legsCache.get(tx);
  if (!out) {
    out = Object.freeze(postingsOf(tx, { accountType: () => undefined }).filter((p) => p.accountId).map((p) => Object.freeze({ accountId: p.accountId!, potId: p.potId, amount: p.amount })));
    legsCache.set(tx, out);
  }
  return out as Posting[];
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
  income: number;
  /**
   * LIVING COSTS: what you consumed (the rule book's `spent` + `cost_of_debt`): purchases by category, card
   * interest and fees, loan interest. Never card payments, loan principal, money with people, savings or stock.
   */
  expenses: number;
  /** The `cost_of_debt` part of `expenses`: card interest & fees, loan interest. */
  costOfDebt: number;
  /** Interest paid on loans this month (part of `costOfDebt`). */
  interestPaid: number;
  /** Paid to credit cards this month (all of it). Not spending: the purchases already were. */
  cardPaid: number;
  /** The part of `cardPaid` that paid OLD card debt (past its due date, or owed before tracking). */
  cardPaidOld: number;
  /** The part of `cardPaidOld` owed from before you tracked the card (never counted as spending). */
  cardPaidPreApp: number;
  /** Loan principal paid this month, people included: debt going down, not spending. */
  loanPaid: number;
  /** The part of `loanPaid` paid to people you owe (your girlfriend): principal + their shares of purchases. */
  peoplePaid: number;
  /** Money people you owe gave you this month (it raised what you owe them). */
  peopleReceived: number;
  /** Money drawn from bank loans this month. */
  loanDrawn: number;
  /** OLD DEBT PAID: card old debt + bank-loan principal (people not included; they're `peoplePaid`). */
  oldDebtPaid: number;
  /** Card payments logged as expenses to a card the app doesn't follow (part of cardPaidPreApp). */
  cardPaidUntracked: number;
  /** Lent out (+) and paid back to you (−), net. */
  lentNet: number;
  /** Everything paid on loans (principal + interest). */
  debtService: number;
  /** Net saved: deposits − withdrawals − spending paid from savings. */
  saved: number;
  /** Part of `expenses` that was paid from savings/funds (already counted when saved). */
  paidFromSavings: number;
  /** Bought to resell: not spending, comes back as sales. */
  invested: number;
  /** Signed totals by category id (savings withdrawals are negative). */
  byCategory: Map<string, number>;
  /**
   * LIVING COSTS by category: the part of `expenses` each category holds (purchases, interest, fees). Unlike
   * `byCategory` it never holds card payments, loan principal, savings or stock, so it adds up to `expenses`
   * (less what has no category). Home's Spend by category uses it, to match Living costs.
   */
  livingByCategory: Map<string, number>;
  /** Movements left out because they're in dollars and no exchange rate is known for them. */
  unconverted: number;
  net: number;      // income − expenses
  /**
   * FREE CASH (what was left): income − living − saved − invested − loan principal − card debt from before
   * tracking − lent out + money received from people and loans. A card purchase is counted once, when made;
   * paying it later never subtracts it again.
   */
  freeCash: number;
}

export interface FlowContext {
  accountType: (accountId: string) => Account['type'] | undefined;
  /** Convert an amount to base-currency (CRC) minor units. Return undefined when it can't be converted. */
  toBase?: (amount: number, tx: Transaction, currency?: string) => number | undefined;
  /** What kind of debt an id is (to tell people from bank loans). */
  debtKind?: (debtId: string) => Debt['kind'] | undefined;
  /** All accounts, for the card old-debt rule. Without them card payments aren't split. */
  accounts?: Pick<Account, 'id' | 'type' | 'currency' | 'openingBalance' | 'openingDate' | 'cardDueDay'>[];
  /** The movements the card rule sees (all of them); defaults to the ones being summed. */
  allTransactions?: Transaction[];
  /** Category names: an expense under "Credit card payment" paid from your account is a card payment. */
  categoryName?: (categoryId: string) => string | undefined;
}

export function isSavingsPlace(side: Side, ctx: FlowContext): boolean {
  if (side.potId) return true;
  const t = ctx.accountType(side.accountId);
  return t !== undefined && SAVINGS_ACCOUNT_TYPES.has(t);
}

export function emptyFlow(month: MonthKey): MonthFlow {
  return {
    month, income: 0, expenses: 0, costOfDebt: 0, interestPaid: 0, cardPaid: 0, cardPaidOld: 0, cardPaidPreApp: 0,
    loanPaid: 0, peoplePaid: 0, peopleReceived: 0, loanDrawn: 0, oldDebtPaid: 0, cardPaidUntracked: 0, lentNet: 0, debtService: 0,
    saved: 0, paidFromSavings: 0, invested: 0, byCategory: new Map(), livingByCategory: new Map(), unconverted: 0, net: 0, freeCash: 0,
  };
}

/** Month totals, by the rule book (rules.ts). Every screen reads these. */
export function monthlyFlows(txs: Transaction[], ctx: FlowContext): Map<MonthKey, MonthFlow> {
  const flows = new Map<MonthKey, MonthFlow>();
  const rctx = ruleContextOf(ctx);
  const cards = ctx.accounts ? cardDebtSplit(ctx.accounts, ctx.allTransactions ?? txs).byTx : undefined;
  const addCat = (f: MonthFlow, cat: string | undefined, amt: number) => {
    if (cat) f.byCategory.set(cat, (f.byCategory.get(cat) ?? 0) + amt);
  };
  for (const tx of txs) {
    const m = monthKey(tx.date);
    let f = flows.get(m);
    if (!f) flows.set(m, (f = emptyFlow(m)));
    const conv = (amt: number, currency?: string) => (ctx.toBase ? ctx.toBase(amt, tx, currency) : (currency ?? tx.currency) === 'CRC' ? amt : undefined);
    if (conv(1) === undefined && tx.currency !== 'CRC') { f.unconverted++; continue; }
    const base = (amt: number) => conv(amt) ?? 0;
    const type = classify(tx, rctx);
    const person = type === 'person';
    for (const p of postingsOf(tx, ctx)) {
      if (p.currency !== tx.currency) continue; // the far side of a currency exchange: counted on the near side
      const a = base(p.amount);
      const cat = p.key.startsWith('cat:') && p.key !== 'cat:uncategorized' ? p.key.slice(4) : undefined;
      if (p.book === 'income') { f.income -= a; addCat(f, cat, -a); }
      else if (p.book === 'expense' && type === 'card_payment') {
        // Logged as an expense from your account to a card the app doesn't follow (old workbook rows):
        // paying card debt, never living costs. Its purchases were never logged, so it is all old debt.
        f.cardPaid += a; f.cardPaidOld += a; f.cardPaidPreApp += a; f.cardPaidUntracked += a; addCat(f, cat, a);
      } else if (p.book === 'expense') {
        f.expenses += a; addCat(f, cat, a);
        if (cat) f.livingByCategory.set(cat, (f.livingByCategory.get(cat) ?? 0) + a);
        if (tx.kind === 'debt_payment') { f.interestPaid += a; f.debtService += a; f.costOfDebt += a; }
        else if (type === 'cost_of_debt') f.costOfDebt += a;
      } else if (p.key === 'inventory') { f.invested += a; if (tx.kind === 'expense') addCat(f, tx.categoryId, a); }
      else if (p.key.startsWith('debt:') && tx.kind === 'debt_payment' && isSettlement(tx)) {
        // Settled against money they owed me: the debt and "Money I lent" both go down, no cash moved.
        f.loanPaid += a; f.lentNet -= a;
        if (person) f.peoplePaid += a;
      } else if (p.key.startsWith('debt:') && tx.kind === 'debt_payment') {
        f.loanPaid += a; f.debtService += a; addCat(f, tx.categoryId, a);
        if (person) f.peoplePaid += a;
      } else if (p.key.startsWith('debt:') && tx.kind === 'debt_draw') {
        if (person) f.peopleReceived -= a; else f.loanDrawn -= a;
      }
    }
    if (type === 'card_payment' && tx.kind === 'transfer') {
      const a = base(tx.amount);
      f.cardPaid += a; addCat(f, tx.categoryId, a);
      const split = cards?.get(tx.id);
      const total = split ? split.old + split.recent : 0;
      if (split && total > 0) {
        // The split is in the card's own currency: use its proportions on what was paid in colones.
        f.cardPaidOld += Math.round((a * split.old) / total);
        f.cardPaidPreApp += Math.round((a * split.preApp) / total);
      }
    }
    if (type === 'lent' && tx.kind === 'transfer') {
      const out = rctx.account(tx.to.accountId)?.type === 'receivable';
      f.lentNet += base(tx.amount) * (out ? 1 : -1);
    }
    // Older resale purchases were moved into a "Resale stock" account: still money invested.
    if (tx.kind === 'transfer' && tx.tags.includes('investment')) f.invested += base(tx.amount);
    if (tx.kind === 'savings') {
      const a = base(tx.amount) * (tx.direction === 'deposit' ? 1 : -1);
      f.saved += a; addCat(f, tx.categoryId, a);
    }
    if ((tx.kind === 'expense' && !tx.tags.includes('investment')) || tx.kind === 'debt_payment') {
      if (isSavingsPlace(tx.from, ctx)) { const a = base(tx.amount); f.saved -= a; f.paidFromSavings += a; }
    }
  }
  for (const f of flows.values()) {
    f.oldDebtPaid = f.cardPaidOld + (f.loanPaid - f.peoplePaid);
    f.net = f.income - f.expenses;
    f.freeCash = f.net - f.saved - f.invested - f.loanPaid - f.cardPaidPreApp - f.lentNet + f.peopleReceived + f.loanDrawn;
  }
  return flows;
}

/** Average living costs of the `n` full months before `month` that have any movement (0 when none). */
export function averageLiving(flows: Map<MonthKey, MonthFlow>, month: MonthKey, n = 3): number {
  const prior = [...flows.keys()].filter((m) => m < month).sort().slice(-n);
  if (!prior.length) return 0;
  return Math.round(prior.reduce((s, m) => s + (flows.get(m)?.expenses ?? 0), 0) / prior.length);
}

export interface DebtStatus {
  debtId: string;
  /** Money received from this creditor after the start (she gave you money): raises the balance. */
  drawn: number;
  /** Sum of non-ledger principal adjustments. */
  adjusted: number;
  principalPaid: number;
  interestPaid: number;
  balance: number;
  /** Confirmed (statement) balance minus derived balance; 0 when they agree or no confirmation exists. */
  gapVsConfirmed: number;
}

export function debtStatus(debt: Debt, txs: Transaction[]): DebtStatus {
  let principalPaid = 0, interestPaid = 0, drawn = 0;
  for (const tx of txs) {
    if (tx.kind === 'debt_draw' && tx.debtId === debt.id) { drawn += tx.amount; continue; }
    if (tx.kind !== 'debt_payment' || tx.debtId !== debt.id) continue;
    principalPaid += tx.amount - tx.interestPortion;
    interestPaid += tx.interestPortion;
  }
  const adjusted = (debt.adjustments ?? []).reduce((a, x) => a + x.amount, 0);
  const balance = debt.originalAmount + drawn - principalPaid - adjusted;
  let gap = 0;
  if (debt.confirmedBalance) {
    const upTo = txs
      .filter((t) => (t.kind === 'debt_payment' || t.kind === 'debt_draw') && t.debtId === debt.id && t.date <= debt.confirmedBalance!.date)
      .reduce((s, t) => s + (t.kind === 'debt_payment' ? t.amount - t.interestPortion : t.kind === 'debt_draw' ? -t.amount : 0), 0);
    const adjUpTo = (debt.adjustments ?? []).filter((x) => x.date <= debt.confirmedBalance!.date).reduce((a, x) => a + x.amount, 0);
    gap = debt.confirmedBalance.amount - (debt.originalAmount - upTo - adjUpTo);
  }
  return { debtId: debt.id, drawn, adjusted, principalPaid, interestPaid, balance, gapVsConfirmed: gap };
}

type Owner = 'mine' | 'hers' | 'shared';
const owners = (): Record<Owner, number> => ({ mine: 0, hers: 0, shared: 0 });
/**
 * One month of the funds, per owner: the change (`byOwner`), what went in (`added`), what came out
 * (`taken`, positive) and what the funds held at the end of the month (`held`). `net` / `endBalance` are the
 * same for all funds together.
 */
export interface PotMonth { month: string; byOwner: Record<Owner, number>; added: Record<Owner, number>; taken: Record<Owner, number>; held: Record<Owner, number>; net: number; endBalance: number }

/** Month-by-month funds for a year: in, out and the balance each owner's funds ended the month with. */
export function potsByMonth(pots: { id: string; owner: Owner }[], txs: Transaction[], year: number): PotMonth[] {
  const owner = new Map(pots.map((p) => [p.id, p.owner]));
  const months: PotMonth[] = Array.from({ length: 12 }, (_, i) => ({ month: `${year}-${String(i + 1).padStart(2, '0')}`, byOwner: owners(), added: owners(), taken: owners(), held: owners(), net: 0, endBalance: 0 }));
  const opening = owners();
  for (const tx of txs) {
    for (const leg of legs(tx)) {
      const o = leg.potId ? owner.get(leg.potId) : undefined;
      if (!o) continue;
      const y = Number(tx.date.slice(0, 4));
      if (y < year) { opening[o] += leg.amount; continue; }
      if (y > year) continue;
      const m = months[Number(tx.date.slice(5, 7)) - 1]!;
      m.byOwner[o] += leg.amount; m.net += leg.amount;
      if (leg.amount > 0) m.added[o] += leg.amount; else m.taken[o] -= leg.amount;
    }
  }
  const run = { ...opening };
  for (const m of months) {
    for (const o of ['mine', 'hers', 'shared'] as const) { run[o] += m.byOwner[o]; m.held[o] = run[o]; }
    m.endBalance = run.mine + run.hers + run.shared;
  }
  return months;
}
