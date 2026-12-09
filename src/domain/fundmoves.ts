/**
 * Money moved between spending money and a fund (or a savings account) with the
 * "Transfer" kind counts as neither saving nor spending, so it never reaches the
 * budget. These helpers find such moves and turn them into proper savings records.
 */
import type { Account, Category, Debt, Pot, Transaction } from './schemas';
import { isSavingsPlace, legs, type FlowContext } from './ledger';

type TransferTx = Extract<Transaction, { kind: 'transfer' }>;
type SavingsTx = Extract<Transaction, { kind: 'savings' }>;

/** The Savings category that matches whose money it is: Hers → "Savings - Hers…", otherwise "Mine". */
export function savingsCategoryFor(categories: Category[], owner?: Pot['owner']): Category | undefined {
  const cats = categories.filter((c) => c.group === 'Savings' && !c.archived);
  return (owner === 'hers' && cats.find((c) => /hers|her\b|ella|loan fund/i.test(c.name)))
    || (owner !== 'hers' && cats.find((c) => /mine|mío|mio/i.test(c.name)))
    || cats[0];
}

/** Direction a move between these two places has, if it crosses spending ↔ savings. */
export function crossesSavings(from: TransferTx['from'], to: TransferTx['to'], ctx: FlowContext): 'deposit' | 'withdrawal' | null {
  const f = isSavingsPlace(from, ctx), t = isSavingsPlace(to, ctx);
  if (f === t) return null;
  return t ? 'deposit' : 'withdrawal';
}

/** Transfers that put money into (or take it out of) savings without counting it. Same-currency only. */
export function uncountedFundMoves(txs: Transaction[], ctx: FlowContext): TransferTx[] {
  return txs.filter((t): t is TransferTx => t.kind === 'transfer' && !t.toAmount && crossesSavings(t.from, t.to, ctx) !== null);
}

/** The same move, recorded as savings so the budget and "saved" totals see it. */
export function asSavings(t: TransferTx, ctx: FlowContext, categories: Category[], pots: Pot[]): SavingsTx | null {
  const direction = crossesSavings(t.from, t.to, ctx);
  if (!direction) return null;
  const savingsSide = direction === 'deposit' ? t.to : t.from;
  const owner = pots.find((p) => p.id === savingsSide.potId)?.owner;
  const cat = savingsCategoryFor(categories, owner);
  if (!cat) return null;
  const { toAmount: _a, rateId: _r, ...rest } = t;
  return { ...rest, kind: 'savings', direction, categoryId: cat.id, updatedAt: Date.now() };
}

type SavingsTxT = Extract<Transaction, { kind: 'savings' }>;
/** Which fund a Savings category belongs to: "Savings - Hers…" → hers, "Savings - Mine" → mine. */
export function ownerOfCategory(c?: Category): Pot['owner'] | undefined {
  if (!c || c.group !== 'Savings') return undefined;
  if (/hers|her\b|ella|loan fund/i.test(c.name)) return 'hers';
  if (/mine|mío|mio/i.test(c.name)) return 'mine';
  return undefined;
}

/** Savings that went into (or out of) an account that has funds, but not into any fund, while the category says whose it is. */
export function unfundedSavings(txs: Transaction[], pots: Pot[], categories: Category[]): { tx: SavingsTxT; pot: Pot }[] {
  const cat = new Map(categories.map((c) => [c.id, c]));
  const out: { tx: SavingsTxT; pot: Pot }[] = [];
  for (const t of txs) {
    if (t.kind !== 'savings') continue;
    const side = t.direction === 'deposit' ? t.to : t.from;
    if (side.potId) continue;
    const owner = ownerOfCategory(cat.get(t.categoryId));
    if (!owner) continue;
    const pot = pots.find((p) => p.accountId === side.accountId && p.owner === owner && !p.archived);
    if (pot) out.push({ tx: t, pot });
  }
  return out;
}

export function intoFund(t: SavingsTxT, pot: Pot): SavingsTxT {
  return t.direction === 'deposit' ? { ...t, to: { accountId: pot.accountId, potId: pot.id }, updatedAt: Date.now() } : { ...t, from: { accountId: pot.accountId, potId: pot.id }, updatedAt: Date.now() };
}

export interface FundEntry {
  tx: Transaction;
  /** Signed: + money came into the fund, − went out. */
  amount: number;
  /** The other side of the move, when there is one (where it came from / went to). */
  other?: { accountId: string; potId?: string };
  /** Fund balance right after this movement. */
  after: number;
}

/**
 * Every movement that touched one fund, newest first, with the fund balance after each.
 * Uses the same rule as the balances: movements dated before the account's opening date don't count.
 */
export function fundActivity(potId: string, txs: Transaction[], openingDate: string): FundEntry[] {
  const rows: Omit<FundEntry, 'after'>[] = [];
  for (const tx of txs) {
    if (tx.date < openingDate) continue;
    const ls = legs(tx);
    const mine = ls.filter((g) => g.potId === potId);
    if (!mine.length) continue;
    const amount = mine.reduce((n, g) => n + g.amount, 0);
    const o = ls.find((g) => g.potId !== potId);
    const other = o ? { accountId: o.accountId, potId: o.potId } : undefined;
    if (amount !== 0) rows.push({ tx, amount, other });
  }
  rows.sort((a, b) => a.tx.date.localeCompare(b.tx.date) || a.tx.createdAt - b.tx.createdAt);
  let run = 0;
  const out = rows.map((r) => ({ ...r, after: (run += r.amount) }));
  return out.reverse();
}

// ── Money meant for a debt that never reached it ────────────────────────────


/** The budget category a debt is paid under: its own, or a Debt Service category named after the creditor. */
export function debtCategory(d: Debt, categories: Category[]): Category | undefined {
  if (d.categoryId) { const c = categories.find((x) => x.id === d.categoryId); if (c) return c; }
  const who = d.creditor.split(/\s[-–]\s/)[0]!.trim().toLowerCase();
  return categories.find((c) => c.group === 'Debt Service' && !c.archived && who.length > 2 && c.name.toLowerCase().includes(who));
}

export type StrayWhy = 'spent' | 'not-in-fund';
export interface StrayDebtMoney {
  tx: Transaction & { amount: number };
  debt: Debt;
  why: StrayWhy;
  /** Recorded as savings into the debt's fund (when that's possible). */
  asSaving?: Transaction;
  /** Recorded as a payment that lowers the debt. */
  asPayment?: Transaction;
}

/**
 * Money you meant for someone you owe that ended up counting for neither:
 * - logged as an Expense under the debt's category ("Loan repayment - Girlfriend"): it left your account,
 *   but it didn't lower the debt and didn't go into the fund, it just looked like spending;
 * - saved under the fund owner's Savings category ("Savings - Hers") but into an account or place
 *   that isn't the fund, so "Already saved for it" never grew.
 */
export function strayDebtMoney(txs: Transaction[], debts: Debt[], pots: Pot[], categories: Category[], accounts: Account[]): StrayDebtMoney[] {
  const out: StrayDebtMoney[] = [];
  const acc = new Map(accounts.map((a) => [a.id, a]));
  const cats = new Map(categories.map((c) => [c.id, c]));
  for (const d of debts) {
    if (d.status === 'paid') continue;
    const dc = debtCategory(d, categories);
    const fund = d.fundPotId ? pots.find((p) => p.id === d.fundPotId) : undefined;
    const saveCat = fund ? savingsCategoryFor(categories, fund.owner) : undefined;
    for (const t of txs) {
      if (t.date < d.startDate) continue;
      if (t.kind === 'expense' && dc && !t.tags.includes('split') && !t.installmentPlanId) {
        const onlyThis = t.categoryId === dc.id || (!!t.splits?.length && t.splits.every((s) => s.categoryId === dc.id));
        if (!onlyThis) continue;
        const card = acc.get(t.from.accountId)?.type === 'credit_card';
        const base = { id: t.id, date: t.date, dateEstimated: t.dateEstimated, currency: t.currency, description: t.description, tags: t.tags, notes: t.notes, createdAt: t.createdAt, updatedAt: Date.now(), fx: t.fx, linkId: t.linkId, importBatchId: t.importBatchId };
        out.push({
          tx: t, debt: d, why: 'spent',
          asSaving: fund && saveCat && !card ? { ...base, kind: 'savings', direction: 'deposit', from: t.from, to: { accountId: fund.accountId, potId: fund.id }, amount: t.amount, categoryId: saveCat.id } : undefined,
          asPayment: { ...base, kind: 'debt_payment', from: t.from, amount: t.amount, debtId: d.id, categoryId: dc.id, interestPortion: 0 },
        });
      }
      if (t.kind === 'savings' && t.direction === 'deposit' && fund && t.to.potId !== fund.id) {
        const owner = ownerOfCategory(cats.get(t.categoryId));
        if (owner !== fund.owner) continue;
        // Already in another live fund of the same owner: that's a deliberate choice.
        const into = t.to.potId ? pots.find((p) => p.id === t.to.potId) : undefined;
        if (into && !into.archived && into.owner === fund.owner) continue;
        out.push({ tx: t, debt: d, why: 'not-in-fund', asSaving: { ...t, to: { accountId: fund.accountId, potId: fund.id }, updatedAt: Date.now() } });
      }
    }
  }
  return out.sort((a, b) => b.tx.date.localeCompare(a.tx.date));
}

export interface DebtTimelineRow {
  tx: Transaction & { amount: number };
  /** saved: went into the fund · paid: lowered the debt · shared: their part of a shared purchase · out: taken back out of the fund */
  type: 'saved' | 'paid' | 'shared' | 'out';
}

/** Everything that moved money toward a debt: savings into its fund, payments, and shared-purchase parts, newest first. */
export function debtTimeline(d: Debt, txs: Transaction[]): DebtTimelineRow[] {
  const rows: DebtTimelineRow[] = [];
  for (const t of txs) {
    if (t.kind === 'debt_payment' && t.debtId === d.id) rows.push({ tx: t, type: t.tags.includes('split') ? 'shared' : 'paid' });
    else if (d.fundPotId && (t.kind === 'savings' || t.kind === 'transfer')) {
      if (t.to.potId === d.fundPotId && t.from.potId !== d.fundPotId) rows.push({ tx: t, type: 'saved' });
      else if (t.from.potId === d.fundPotId && t.to.potId !== d.fundPotId) rows.push({ tx: t, type: 'out' });
    }
  }
  return rows.sort((a, b) => b.tx.date.localeCompare(a.tx.date) || b.tx.createdAt - a.tx.createdAt);
}
