/**
 * Data-health checks: the workbook's silent bugs, made loud. Every check is a
 * pure function over the ledger; the Dashboard shows a badge, Settings the list.
 */
import type { ExchangeRate, Account, BalanceSnapshot, Budget, Category, Debt, Pot, SelfLoan, Transaction } from './schemas';
import { debtStatus, monthlyFlows, balancesNow } from './ledger';
import { selfLoanProgress } from './debts';
import { flowContextFor } from './rules';
import { repairProposals } from './repair';
import { imbalance, postingsOf } from './journal';
import { uncountedFundMoves } from './fundmoves';
import { daysBetween, monthKey, type ISODate } from '../lib/dates';
import { formatMoney, type Currency } from '../lib/money';

export interface HealthIssue { id: string; level: 'error' | 'warn' | 'info'; title: string; detail: string; to: string }
export interface HealthInput {
  accounts: Account[]; pots: Pot[]; categories: Category[]; transactions: Transaction[]; debts: Debt[];
  snapshots: BalanceSnapshot[]; budgets: Budget[]; selfLoans: SelfLoan[];
  rates?: Pick<ExchangeRate, 'date' | 'sell'>[];
}
/** An amount in the currency it is kept in (an account's, a movement's, a debt's): never dollars printed as colones. */
const fmt = (n: number, currency: Currency = 'CRC') => formatMoney(n, currency);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9áéíóúñ]+/g, ' ').trim();

/** Same kind, account and amount within ±1 day and a similar (or empty) description. */
export function possibleDuplicates(txs: Transaction[]): [Transaction, Transaction][] {
  const out: [Transaction, Transaction][] = [];
  const amountOf = (t: Transaction) => (t.kind === 'adjustment' ? t.signedAmount : t.amount);
  const acc = (t: Transaction) => ('from' in t ? t.from.accountId : 'to' in t ? t.to.accountId : t.side.accountId);
  const groups = new Map<string, Transaction[]>();
  for (const t of txs) {
    if (('installmentPlanId' in t && t.installmentPlanId) || t.tags.includes('migrated-summary')) continue;
    const k = `${t.kind}|${acc(t)}|${amountOf(t)}`;
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => a.date.localeCompare(b.date));
    for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
      const a = g[i]!, b = g[j]!;
      if (Math.abs(daysBetween(a.date, b.date)) > 1) break;
      const da = norm(a.description), db = norm(b.description);
      if (da === db || !da || !db || da.includes(db) || db.includes(da)) out.push([a, b]);
    }
  }
  return out;
}

export function dataHealth(inp: HealthInput, today: ISODate): HealthIssue[] {
  const issues: HealthIssue[] = [];

  // 0. The rule book's own checks (Phase 1): these are the ones that make totals wrong.
  const known = new Set(inp.accounts.map((a) => a.id));
  const orphans = inp.transactions.filter((t) => ('from' in t && !known.has(t.from.accountId)) || ('to' in t && !known.has(t.to.accountId)) || (t.kind === 'adjustment' && !known.has(t.side.accountId)));
  if (orphans.length) {
    issues.push({ id: 'orphans', level: 'error', title: `${orphans.length} movement(s) point at an account that no longer exists`, detail: `Balances can't be worked out while they do: ${orphans.slice(0, 3).map((t) => `${t.date} ${t.description || t.kind}`).join(', ')}. Edit them and pick an account.`, to: '/transactions' });
    return issues; // everything below needs balances
  }
  const ctx = flowContextFor(inp);
  const proposals = repairProposals({ accounts: inp.accounts, pots: inp.pots, categories: inp.categories, transactions: inp.transactions, debts: inp.debts }, ctx);
  const sure = proposals.filter((p) => p.confident).length;
  if (sure) issues.push({ id: 'repair', level: 'error', title: `${sure} movement(s) are counted the wrong way`, detail: 'Logged before the new rules (for example a payment logged as spending). Review and repair them: you see every change first.', to: '/repair' });
  else if (proposals.length) issues.push({ id: 'repair-maybe', level: 'info', title: `${proposals.length} movement(s) may be counted the wrong way`, detail: 'Income that mentions someone you owe. If they gave you that money, it raises what you owe them instead.', to: '/repair' });
  const noRate = inp.transactions.filter((t) => t.currency !== 'CRC' && ctx.toBase?.(1, t) === undefined);
  if (noRate.length) issues.push({ id: 'no-rate', level: 'warn', title: `${noRate.length} dollar movement(s) are left out of your totals`, detail: 'No exchange rate is known for them yet. Settings → Exchange rates → get today’s BCCR rate.', to: '/settings' });
  const unbalanced = inp.transactions.filter((t) => Object.keys(imbalance(postingsOf(t, ctx))).length > 0);
  if (unbalanced.length) issues.push({ id: 'unbalanced', level: 'error', title: `${unbalanced.length} movement(s) don't add up`, detail: `Their money in and out don't match: ${unbalanced.slice(0, 3).map((t) => `${t.date} ${t.description || t.kind}`).join(', ')}. Open and save them again.`, to: '/transactions' });
  const catIds = new Set(inp.categories.filter((c) => !c.archived).map((c) => c.id));
  const accType = new Map(inp.accounts.map((a) => [a.id, a.type]));

  // 1. Uncategorised / pointing at a deleted category
  const uncat = inp.transactions.filter((t) => {
    if (t.kind === 'transfer' || t.kind === 'adjustment') return false;
    if (t.kind === 'expense' && t.splits?.length) return t.splits.some((s) => !catIds.has(s.categoryId));
    return !('categoryId' in t) || !t.categoryId || !catIds.has(t.categoryId);
  });
  if (uncat.length) issues.push({ id: 'uncategorized', level: 'warn', title: `${uncat.length} movement(s) without a valid category`, detail: 'They don\'t reach the Tracker. Open Transactions → filter → recategorize.', to: '/transactions' });

  // 2. Possible duplicates
  const dups = possibleDuplicates(inp.transactions);
  if (dups.length) issues.push({ id: 'duplicates', level: 'warn', title: `${dups.length} possible duplicate pair(s)`, detail: dups.slice(0, 3).map(([a]) => `${fmt(a.kind === 'adjustment' ? a.signedAmount : a.amount, a.currency)} "${a.description || '—'}" on ${a.date}`).join(' · '), to: '/transactions' });

  // 3. Negative pots / non-card accounts below zero
  const bal = balancesNow(inp.accounts, inp.transactions, today);
  const curOf = (accountId: string): Currency => inp.accounts.find((a) => a.id === accountId)?.currency ?? 'CRC';
  for (const p of inp.pots) {
    const b = bal.get(p.accountId)?.pots.get(p.id) ?? 0;
    if (b < 0) issues.push({ id: `pot-${p.id}`, level: 'error', title: `Fund "${p.name}" is negative (${fmt(b, curOf(p.accountId))})`, detail: 'More was taken out than was put in. Check the movements into this fund.', to: '/funds' });
  }
  for (const a of inp.accounts) {
    if (a.archived || a.type === 'credit_card') continue;
    const b = bal.get(a.id)?.total ?? 0;
    const hasSnap = inp.snapshots.some((s) => s.accountId === a.id);
    if (b < 0) issues.push({ id: `neg-${a.id}`, level: 'warn', title: `${a.name} is below zero (${fmt(b, a.currency)})`, detail: hasSnap ? 'Compare with your statement in Accounts.' : 'Probably missing its real opening balance. Accounts → Edit.', to: '/accounts' });
  }

  // 4. Statement vs ledger
  for (const a of inp.accounts) {
    const last = inp.snapshots.filter((s) => s.accountId === a.id && s.date <= today).sort((x, y) => x.date.localeCompare(y.date)).at(-1);
    if (!last) continue;
    const ledger = balancesNow(inp.accounts, inp.transactions, last.date).get(a.id)?.total ?? 0;
    const diff = last.balance - ledger;
    if (diff !== 0) issues.push({ id: `stmt-${a.id}`, level: 'warn', title: `${a.name}: statement and ledger differ by ${fmt(diff, a.currency)}`, detail: `Statement ${last.date}: ${fmt(last.balance, a.currency)}, ledger: ${fmt(ledger, a.currency)}. Movements are missing or an opening balance is off.`, to: '/accounts' });
  }

  // 5. Debts whose derived balance doesn't match the confirmed one
  for (const d of inp.debts) {
    const s = debtStatus(d, inp.transactions);
    if (s.gapVsConfirmed) issues.push({ id: `debt-${d.id}`, level: 'warn', title: `${d.creditor}: ledger and confirmed balance differ by ${fmt(Math.abs(s.gapVsConfirmed), d.currency)}`, detail: 'Log the missing payment or record a non-cash adjustment.', to: '/debts' });
  }

  // 6. Months with no rent logged (rent has a budget), completed months only
  const rent = inp.categories.find((c) => /rent|alquiler/i.test(c.name) && inp.budgets.some((b) => b.categoryId === c.id && b.amount > 0));
  if (rent && inp.transactions.length) {
    const flows = monthlyFlows(inp.transactions, flowContextFor(inp));
    const months = [...flows.keys()].sort();
    const current = monthKey(today);
    const missing = months.filter((m) => m < current && (flows.get(m)?.income ?? 0) > 0 && !(flows.get(m)?.byCategory.get(rent.id)));
    if (missing.length) issues.push({ id: 'rent', level: 'warn', title: `No ${rent.name.toLowerCase()} logged in ${missing.join(', ')}`, detail: 'Rent is budgeted every month. Was it paid and not logged?', to: '/transactions' });
  }

  // 7. Self-loans past their planned date
  for (const p of selfLoanProgress(inp.selfLoans, inp.transactions, inp.categories)) {
    if (!p.done && p.loan.plannedDate && p.loan.plannedDate < today) issues.push({ id: `sl-${p.loan.id}`, level: 'info', title: `Self-loan "${p.loan.description}" was planned to be put back by ${p.loan.plannedDate}`, detail: `${fmt(p.remaining, p.loan.currency)} still to replenish.`, to: '/debts' });
  }

  // 8. Spending money moved into/out of a fund as a plain transfer: invisible to the budget.
  const moves = uncountedFundMoves(inp.transactions, { accountType: (id) => accType.get(id) });
  if (moves.length) issues.push({ id: 'fund-moves', level: 'warn', title: `${moves.length} move(s) into or out of savings don't count in your budget`, detail: `Recorded as transfers, so they're neither saving nor spending: ${moves.slice(0, 3).map((t) => `${fmt(t.amount, t.currency)} on ${t.date}`).join(', ')}. Record them as savings.`, to: '/funds' });

  // 9. Estimated dates (informational)
  const est = inp.transactions.filter((t) => t.dateEstimated).length;
  if (est) issues.push({ id: 'estimated', level: 'info', title: `${est} movement(s) have an estimated date`, detail: 'They came from the workbook without a DATE and sit on the last day of their month. Month totals are still right.', to: '/transactions' });

  const order = { error: 0, warn: 1, info: 2 };
  return issues.sort((a, b) => order[a.level] - order[b.level]);
}
