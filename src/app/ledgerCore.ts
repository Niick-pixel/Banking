/**
 * The ledger without React: the raw tables and everything derived from them. The app's shared store (data.ts)
 * and the Coach's background worker both build it with this same code, so they can never disagree.
 */
import { db } from '../db/db';
import { balancesNow, monthlyFlows, type AccountBalance, type FlowContext, type MonthFlow } from '../domain/ledger';
import { cardDebtSplit, flowContextFor, type CardMonth, type CardNow, type CardPaymentSplit } from '../domain/rules';
import type { Account, ExchangeRate, Budget, SelfLoan, Goal, RecurringRule, Category, Debt, InstallmentPlan, Lending, Pot, Product, Transaction, BalanceSnapshot, ImportBatch } from '../domain/schemas';

export interface Ledger {
  ready: boolean;
  accounts: Account[]; pots: Pot[]; categories: Category[]; transactions: Transaction[];
  debts: Debt[]; installments: InstallmentPlan[]; products: Product[]; lendings: Lending[]; snapshots: BalanceSnapshot[]; batches: ImportBatch[]; budgets: Budget[]; selfLoans: SelfLoan[]; goals: Goal[]; recurring: RecurringRule[];
  account: Map<string, Account>; pot: Map<string, Pot>; category: Map<string, Category>;
  balances: Map<string, AccountBalance>;
  flows: Map<string, MonthFlow>;
  rates: ExchangeRate[];
  /** The one context every total is computed with (rule book: account types, debts, dollar rates, card rule). */
  flowCtx: FlowContext;
  /** The card rule (due on the 21st, oldest debt paid first): each payment's split, each card's months and today. */
  cards: { byTx: Map<string, CardPaymentSplit>; months: CardMonth[]; now: Map<string, CardNow> };
  /** An amount in an account's currency, in colones at today's rate (undefined rate → 0 for dollars). */
  toCRC: (amount: number, currency: string) => number;
}

export type Raw = Pick<Ledger, 'rates' | 'accounts' | 'pots' | 'categories' | 'transactions' | 'debts' | 'installments' | 'products' | 'lendings' | 'snapshots' | 'batches' | 'budgets' | 'selfLoans' | 'goals' | 'recurring'>;

export const loadRaw = async (): Promise<Raw> => ({
  accounts: await db.accounts.toArray(),
  pots: await db.pots.toArray(),
  categories: await db.categories.orderBy('group').toArray(),
  transactions: await db.transactions.orderBy('date').reverse().toArray(),
  debts: await db.debts.toArray(),
  installments: await db.installments.toArray(),
  products: await db.products.toArray(),
  lendings: await db.lendings.toArray(),
  snapshots: await db.snapshots.orderBy('date').toArray(),
  batches: await db.importBatches.orderBy('importedAt').reverse().toArray(),
  budgets: await db.budgets.toArray(),
  selfLoans: await db.selfLoans.toArray(),
  goals: await db.goals.toArray(),
  recurring: await db.recurring.toArray(),
  rates: await db.rates.toArray(),
});

const EMPTY: Raw = { rates: [], accounts: [], pots: [], categories: [], transactions: [], debts: [], installments: [], products: [], lendings: [], snapshots: [], batches: [], budgets: [], selfLoans: [], goals: [], recurring: [] };

/** Everything derived from the raw tables, computed once for the whole app. */
export function buildLedger(raw: Raw | undefined, today: string): Ledger {
  const r = raw ?? EMPTY;
  const account = new Map(r.accounts.map((a) => [a.id, a]));
  let balances = new Map<string, AccountBalance>();
  let flows = new Map<string, MonthFlow>();
  const flowCtx = flowContextFor(r);
  let cards: Ledger['cards'] = { byTx: new Map(), months: [], now: new Map() };
  const toCRC = (amount: number, currency: string) => (currency === 'CRC' ? amount : flowCtx.toBase?.(amount, { date: today, currency } as Transaction, currency) ?? 0);
  r.transactions.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.createdAt - a.createdAt));
  r.categories.sort((a, b) => a.group.localeCompare(b.group) || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  try {
    cards = cardDebtSplit(r.accounts, r.transactions, today);
    balances = balancesNow(r.accounts, r.transactions, today);
    flows = monthlyFlows(r.transactions, flowCtx);
  } catch (e) { console.error(e); }
  return {
    ready: !!raw, ...r, account, balances, flows, flowCtx, cards, toCRC,
    pot: new Map(r.pots.map((p) => [p.id, p])),
    category: new Map(r.categories.map((c) => [c.id, c])),
  };
}
