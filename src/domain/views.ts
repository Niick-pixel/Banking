/**
 * Phase 2 views: what each money tab shows, read from the rule book (never computed again by a screen).
 *
 *   activityMonth   a month split into Living costs (by category) and Money moves (by type)
 *   whereIsMyMoney  your accounts split into mine / hers (I'm holding it) / set aside
 */
import type { Account, Pot, Transaction } from './schemas';
import type { AccountBalance } from './ledger';
import { classify, COLUMN, type CardPaymentSplit, type MoveType, type RuleContext } from './rules';

export interface LivingGroup { categoryId: string; total: number; txs: Transaction[] }
export interface MoveRow { tx: Transaction; type: MoveType; amount: number; /** For card payments: the part that paid old debt. */ old?: number }
export interface ActivityMonth {
  income: MoveRow[];
  living: LivingGroup[];
  livingTotal: number;
  moves: MoveRow[];
  corrections: Transaction[];
}


/**
 * One month of Activity. Amounts are in colones via `toBase` (dollar movements at their rate).
 * A purchase split over several categories lands in each of them with its own part.
 */
export function activityMonth(txs: Transaction[], ctx: RuleContext, split: Map<string, CardPaymentSplit>, toBase: (t: Transaction) => number): ActivityMonth {
  const income: MoveRow[] = [], moves: MoveRow[] = [], corrections: Transaction[] = [];
  const groups = new Map<string, LivingGroup>();
  const add = (cat: string, t: Transaction, amt: number) => {
    const g = groups.get(cat) ?? { categoryId: cat, total: 0, txs: [] };
    g.total += amt; if (!g.txs.includes(t)) g.txs.push(t);
    groups.set(cat, g);
  };
  for (const t of txs) {
    const type = classify(t, ctx);
    const col = COLUMN[type];
    const amt = toBase(t);
    if (col === 'none') { corrections.push(t); continue; }
    if (col === 'income') { income.push({ tx: t, type, amount: amt }); continue; }
    if (col === 'living') {
      if (t.kind === 'expense' && t.splits?.length) {
        const whole = t.amount || 1;
        for (const s of t.splits) add(s.categoryId, t, Math.round((amt * s.amount) / whole));
        const rest = t.amount - t.splits.reduce((a, s) => a + s.amount, 0);
        if (rest > 0) add(t.categoryId ?? '', t, Math.round((amt * rest) / whole));
      } else add(('categoryId' in t && t.categoryId) || '', t, amt);
      continue;
    }
    const sp = type === 'card_payment' ? split.get(t.id) : undefined;
    // A card payment logged as an expense goes to a card the app doesn't follow: all of it is old debt.
    moves.push({ tx: t, type, amount: amt, old: type === 'card_payment' && t.kind === 'expense' ? amt : sp ? Math.round(amt * (sp.old / Math.max(1, sp.old + sp.recent))) : undefined });
  }
  const living = [...groups.values()].sort((a, b) => b.total - a.total);
  return { income, living, livingTotal: living.reduce((s, g) => s + g.total, 0), moves, corrections };
}

/** Order Money moves read in: what lowers debt first, then savings, then the rest. */
export const MOVE_ORDER: MoveType[] = ['card_payment', 'loan', 'person', 'lent', 'saved', 'stock', 'between'];

export interface MoneySplit { mine: number; hers: number; setAside: number }
export interface AccountMoney extends MoneySplit { account: Account; total: number }

/**
 * Where my money is: every account you hold money in (not cards, not money lent), split into
 *   mine      not set aside in any fund
 *   hers      in a fund owned by her: you're holding it, it isn't yours to spend
 *   setAside  in your own funds (goals, emergency…)
 * Amounts in colones (`toCRC` converts dollar accounts).
 */
export function whereIsMyMoney(accounts: Account[], pots: Pot[], balances: Map<string, AccountBalance>, toCRC: (amount: number, currency: string) => number): { total: MoneySplit; accounts: AccountMoney[] } {
  const total: MoneySplit = { mine: 0, hers: 0, setAside: 0 };
  const rows: AccountMoney[] = [];
  for (const a of accounts) {
    if (a.archived || a.type === 'credit_card' || a.type === 'receivable') continue;
    const b = balances.get(a.id);
    if (!b) continue;
    const row: AccountMoney = { account: a, total: toCRC(b.total, a.currency), mine: 0, hers: 0, setAside: 0 };
    for (const [potId, amt] of b.pots) {
      const pot = pots.find((p) => p.id === potId);
      const v = toCRC(amt, a.currency);
      if (pot?.owner === 'hers') row.hers += v; else row.setAside += v;
    }
    row.mine = row.total - row.hers - row.setAside;
    if (!row.total && !row.hers && !row.setAside) continue;
    total.mine += row.mine; total.hers += row.hers; total.setAside += row.setAside;
    rows.push(row);
  }
  rows.sort((x, y) => y.total - x.total);
  return { total, accounts: rows };
}
