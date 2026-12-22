/**
 * THE RULE BOOK: the one place that decides what a movement is and how it counts.
 * See docs/REWORK_PLAN.md §5. Every total in the app comes from here (through monthlyFlows), so no
 * screen can count the same money differently.
 *
 * Every movement has exactly one TYPE. The type alone decides where it counts; the category only says
 * WHAT it was (Supermarket, Gas…), never HOW it counts.
 *
 *   spent          a purchase (cash, debit or card)                 → Living costs
 *   cost_of_debt   card interest & fees, loan interest              → Living costs ("Cost of debt")
 *   refund         money back for a purchase (to a card or account)  → Living costs, as a minus in its category
 *   income         salary, sales                                    → Income
 *   card_payment   paying a credit card from your money             → Money moves: covers purchases + old debt paid
 *   loan           paying (or drawing) a bank/financing loan        → Money moves: debt paid down
 *   person         money with someone you owe (your girlfriend)     → Money moves: owed to them ↑/↓
 *   lent           money you lent / got back                        → Money moves: owed to you ↑/↓
 *   saved          into / out of a fund or savings                  → Money moves: saved
 *   between        between your own accounts                        → Money moves: neutral
 *   stock          bought stock to resell                           → Money moves: resale investment
 *   correction     a balance fix                                    → nothing
 */
import type { Account, Category, Debt, ExchangeRate, Transaction } from './schemas';
import { isCardPaymentCategory } from './cards';
import { legs, type FlowContext } from './ledger';
import { monthKey, type MonthKey } from '../lib/dates';

export type MoveType = 'spent' | 'refund' | 'cost_of_debt' | 'income' | 'card_payment' | 'loan' | 'person' | 'lent' | 'saved' | 'between' | 'stock' | 'correction';
export type Column = 'living' | 'income' | 'moves' | 'none';

export const COLUMN: Record<MoveType, Column> = {
  spent: 'living', refund: 'living', cost_of_debt: 'living', income: 'income',
  card_payment: 'moves', loan: 'moves', person: 'moves', lent: 'moves', saved: 'moves', between: 'moves', stock: 'moves',
  correction: 'none',
};

export const TYPE_LABEL: Record<MoveType, string> = {
  spent: 'Spent', refund: 'Refund', cost_of_debt: 'Cost of debt', income: 'Got paid', card_payment: 'Paid a card', loan: 'Loan',
  person: 'Owed to someone', lent: 'Lent money', saved: 'Saved', between: 'Between my accounts', stock: 'Stock', correction: 'Correction',
};

export interface RuleContext {
  account: (id: string) => Pick<Account, 'type'> | undefined;
  debt: (id: string) => Pick<Debt, 'kind'> | undefined;
  category?: (id: string) => { name: string } | undefined;
}

/** Money back for a purchase: it lowers spending in its category (and what you owe, on a card). Never income. */
export const isRefund = (tx: Transaction) => tx.kind === 'income' && tx.tags.includes('refund');

/**
 * A loan settled against a debt: the person owes me less and I owe them less, in one movement paid from
 * "Money I lent". No money moves, so it's never spending and never touches free cash.
 */
export const isSettlement = (tx: Transaction) => tx.kind === 'debt_payment' && tx.tags.includes('settled');

/** Someone you owe personally (family, your girlfriend): their money is "person", never a bank loan. */
export const isPersonDebt = (d: Pick<Debt, 'kind'> | undefined) => d?.kind === 'family';

/** What a movement is. */
export function classify(tx: Transaction, ctx: RuleContext): MoveType {
  const type = (id: string) => ctx.account(id)?.type;
  switch (tx.kind) {
    case 'income':
      return isRefund(tx) ? 'refund' : 'income';
    case 'expense':
      if (tx.tags.includes('investment')) return 'stock';
      if (tx.tags.includes('card-charge')) return 'cost_of_debt';
      // "Credit card payment" paid from your own account (not charged on a card): paying a card, not spending.
      if (tx.categoryId && !tx.splits?.length && type(tx.from.accountId) !== 'credit_card' && isCardPaymentCategory(ctx.category?.(tx.categoryId))) return 'card_payment';
      return 'spent';
    case 'transfer': {
      if (tx.tags.includes('investment')) return 'stock';
      if (tx.lendingId || type(tx.to.accountId) === 'receivable' || type(tx.from.accountId) === 'receivable') return 'lent';
      if (type(tx.to.accountId) === 'credit_card' && type(tx.from.accountId) !== 'credit_card') return 'card_payment';
      return 'between';
    }
    case 'savings':
      return 'saved';
    case 'debt_payment':
    case 'debt_draw': {
      const d = ctx.debt(tx.debtId);
      if (isPersonDebt(d)) return 'person';
      return 'loan';
    }
    case 'adjustment':
      return 'correction';
  }
}

// ── Money in colones ────────────────────────────────────────────────────────

/**
 * Converts any movement's amount to colones (minor units), using the movement's own rate when it was
 * entered in dollars, otherwise the BCCR sell rate of that day (or the closest day before it, or after
 * it when nothing earlier is known). Returns undefined when no rate is known at all.
 */
export function makeToCRC(rates: Pick<ExchangeRate, 'date' | 'sell'>[]) {
  const sorted = [...rates].filter((r) => r.sell > 0).sort((a, b) => a.date.localeCompare(b.date));
  const rateOn = (date: string): number | undefined => {
    if (!sorted.length) return undefined;
    let lo = 0, hi = sorted.length - 1, best = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (sorted[mid]!.date <= date) { best = mid; lo = mid + 1; } else hi = mid - 1; }
    return (best >= 0 ? sorted[best]! : sorted[0]!).sell;
  };
  const toCRC = (amount: number, tx: Pick<Transaction, 'currency' | 'date' | 'fx'>, currency: string = tx.currency): number | undefined => {
    if (currency === 'CRC') return amount;
    const rate = tx.fx?.rate ?? rateOn(tx.date);
    if (rate === undefined) return undefined;
    // USD cents × céntimos per USD / 100 = céntimos
    return Math.round((amount * rate) / 100);
  };
  return { toCRC, rateOn };
}

/**
 * The context every total is computed with: account types, debt kinds, dollar conversion and the accounts
 * (for the card rule). Build it once from the data; every screen and export uses the same one.
 */
export function flowContextFor(data: { accounts: Account[]; categories?: Pick<Category, 'id' | 'name'>[]; debts?: Pick<Debt, 'id' | 'kind'>[]; rates?: Pick<ExchangeRate, 'date' | 'sell'>[]; transactions: Transaction[] }): FlowContext {
  const acc = new Map(data.accounts.map((a) => [a.id, a]));
  const debt = new Map((data.debts ?? []).map((d) => [d.id, d.kind]));
  const catName = new Map((data.categories ?? []).map((c) => [c.id, c.name]));
  const { toCRC } = makeToCRC(data.rates ?? []);
  return {
    accountType: (id) => acc.get(id)?.type,
    debtKind: (id) => debt.get(id),
    toBase: (amount, tx, currency) => toCRC(amount, tx, currency),
    accounts: data.accounts,
    allTransactions: data.transactions,
    categoryName: (id) => catName.get(id),
  };
}

/** The rule context for classify(), from a flow context. */
export function ruleContextOf(ctx: FlowContext): RuleContext {
  return {
    account: (id) => { const type = ctx.accountType(id); return type ? { type } : undefined; },
    debt: (id) => { const kind = ctx.debtKind?.(id); return kind ? { kind } : undefined; },
    category: (id) => { const name = ctx.categoryName?.(id); return name ? { name } : undefined; },
  };
}

// ── Credit cards: purchases vs old debt ─────────────────────────────────────

export interface CardPaymentSplit {
  /** Part of the payment that paid purchases still inside their due date (already counted as spending when bought). */
  recent: number;
  /** Part that paid OLD debt: balances past their due date (they charge interest), or what you owed when you started. */
  old: number;
  /** Part of `old` that was owed from before you tracked the card (opening balance, corrections): never counted as spending. */
  preApp: number;
}

export interface CardMonth {
  cardId: string;
  month: MonthKey;
  /** New purchases, fees and interest on the card this month. */
  charges: number;
  paidRecent: number;
  paidOld: number;
  /** Part of `paidOld` that was owed from before tracking. */
  paidPreApp: number;
  /** Old debt (past its due date) still owed at the end of the month. */
  oldEnd: number;
  /** Everything owed at the end of the month. */
  owedEnd: number;
}

/** A card today: what's owed, how much of it is old debt (past due, charging interest), and what's due next. */
export interface CardNow {
  cardId: string;
  owed: number;
  /** Past its due date today (includes what you owed before tracking the card). */
  old: number;
  /** Recent purchases not yet due. */
  recent: number;
  /** The next due date with something owed on it, and how much falls due then (old debt is due already). */
  nextDue?: { date: string; amount: number };
}

/** When a month's purchases are due: the card's due day (default the 21st) of the next month. */
export function dueDateOf(month: MonthKey, dueDay = 21): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(dueDay, last)).padStart(2, '0')}`;
}

/**
 * The rule for card payments, the way the bank applies them (docs/REWORK_PLAN.md §5):
 *  - Purchases (and fees, interest) made in a month are due on the due day (the 21st) of the next month.
 *  - A payment always pays the OLDEST balance first.
 *  - Whatever is still unpaid after its due date is OLD DEBT (it's what charges interest). What you owed
 *    on the card when you started tracking it is old debt from day one.
 * So each payment splits into the part that paid old debt and the part that paid recent purchases.
 * Amounts are in the card's own currency.
 */
type CardSplitResult = { byTx: Map<string, CardPaymentSplit>; months: CardMonth[]; now: Map<string, CardNow> };
// The same movements and accounts give the same split: the ledger and the monthly totals both need it, so it is
// computed once per data version. Keyed on the arrays themselves (they're replaced, never edited, when data changes).
const splitCache = new WeakMap<object, WeakMap<object, Map<string, CardSplitResult>>>();

export function cardDebtSplit(accounts: Pick<Account, 'id' | 'type' | 'openingBalance' | 'openingDate' | 'cardDueDay'>[], txs: Transaction[], today?: string): CardSplitResult {
  let byAcc = splitCache.get(txs);
  if (!byAcc) splitCache.set(txs, (byAcc = new WeakMap()));
  let byDay = byAcc.get(accounts);
  if (!byDay) byAcc.set(accounts, (byDay = new Map()));
  const key = today ?? '';
  // byTx and months don't depend on today; only `now` does. Without a date, any cached run will do.
  const hit = byDay.get(key) ?? (today === undefined ? byDay.values().next().value : undefined);
  if (hit) return today === undefined ? { ...hit, now: new Map() } : hit;
  const res = computeCardDebtSplit(accounts, txs, today);
  byDay.set(key, res);
  return res;
}

function computeCardDebtSplit(accounts: Pick<Account, 'id' | 'type' | 'openingBalance' | 'openingDate' | 'cardDueDay'>[], txs: Transaction[], today?: string): CardSplitResult {
  const byTx = new Map<string, CardPaymentSplit>();
  const months: CardMonth[] = [];
  const now = new Map<string, CardNow>();
  const cards = accounts.filter((a) => a.type === 'credit_card');
  if (!cards.length) return { byTx, months, now };
  // Each movement's postings are worked out once, and only the movements that touch a card are kept.
  const cardIds = new Set(cards.map((c) => c.id));
  const touching: { tx: Transaction; legs: ReturnType<typeof legs> }[] = [];
  for (const tx of txs) { const ls = legs(tx).filter((l) => cardIds.has(l.accountId)); if (ls.length) touching.push({ tx, legs: ls }); }
  touching.sort((a, b) => a.tx.date.localeCompare(b.tx.date) || a.tx.createdAt - b.tx.createdAt);
  for (const card of cards) {
    const dueDay = card.cardDueDay ?? 21;
    /** Unpaid balances, oldest first. `due` = the day after which it is old debt ('' = old already). */
    const buckets: { due: string; amount: number; preApp?: boolean }[] = [];
    if (card.openingBalance < 0) buckets.push({ due: '', amount: -card.openingBalance, preApp: true });
    let credit = Math.max(0, card.openingBalance);
    const isOld = (b: { due: string }, date: string) => b.due === '' || date > b.due;
    const oldOn = (date: string) => buckets.reduce((s0, b) => s0 + (isOld(b, date) ? b.amount : 0), 0);
    const owed = () => buckets.reduce((s0, b) => s0 + b.amount, 0) - credit;
    let row: CardMonth | null = null;
    const close = () => {
      if (!row) return;
      const end = `${row.month}-31`;
      row.oldEnd = oldOn(end); row.owedEnd = owed();
      months.push(row);
    };
    /** Pay `amount` oldest-first as of `date`; returns how much went to old debt and to recent purchases. */
    const pay = (amount: number, date: string) => {
      let left = amount, old = 0, recent = 0, preApp = 0;
      while (left > 0 && buckets.length) {
        const b = buckets[0]!;
        const x = Math.min(b.amount, left);
        if (isOld(b, date)) { old += x; if (b.preApp) preApp += x; } else recent += x;
        b.amount -= x; left -= x;
        if (!b.amount) buckets.shift();
      }
      credit += left; // paid more than owed: a credit the next purchases use up
      return { old, preApp, recent: recent + left };
    };
    for (const { tx, legs: cardLegs } of touching) {
      if (tx.date < card.openingDate) continue;
      const ls = cardLegs.filter((l) => l.accountId === card.id);
      if (!ls.length) continue;
      const m = monthKey(tx.date);
      if (!row || row.month !== m) {
        close();
        row = { cardId: card.id, month: m, charges: 0, paidRecent: 0, paidOld: 0, paidPreApp: 0, oldEnd: 0, owedEnd: 0 };
      }
      for (const l of ls) {
        if (l.amount < 0) {
          let charge = -l.amount;
          if (tx.kind === 'adjustment') { buckets.unshift({ due: '', amount: charge, preApp: true }); continue; }
          row.charges += charge;
          const fromCredit = Math.min(credit, charge); credit -= fromCredit; charge -= fromCredit;
          if (!charge) continue;
          const due = dueDateOf(m, dueDay);
          const last = buckets.at(-1);
          if (last && last.due === due) last.amount += charge; else buckets.push({ due, amount: charge });
        } else {
          const r = pay(l.amount, tx.date);
          if (tx.kind === 'adjustment') continue; // a balance fix, not a payment
          const split = byTx.get(tx.id) ?? { recent: 0, old: 0, preApp: 0 };
          split.recent += r.recent; split.old += r.old; split.preApp += r.preApp;
          byTx.set(tx.id, split);
          row.paidRecent += r.recent; row.paidOld += r.old; row.paidPreApp += r.preApp;
        }
      }
    }
    close();
    if (today) {
      const o = Math.max(0, owed());
      const old = Math.min(o, oldOn(today));
      const next = buckets.find((b) => !isOld(b, today) && b.amount > 0);
      now.set(card.id, { cardId: card.id, owed: o, old, recent: Math.max(0, o - old), nextDue: next ? { date: next.due, amount: next.amount } : undefined });
    }
  }
  return { byTx, months, now };
}
