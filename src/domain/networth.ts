/**
 * Monthly balance sheet. Each account's month-end figure is the statement you
 * entered for that month (snapshot) if there is one, otherwise the ledger balance.
 * Liabilities: debts (derived), credit-card balances, and Tasa Cero cuotas not
 * yet billed. Self-loans are NOT liabilities: the savings balance already shows
 * the money is gone.
 */
import type { Account, BalanceSnapshot, Debt, InstallmentPlan, Pot, Transaction } from './schemas';
import { debtStatus, balancesNow } from './ledger';
import { planProgress } from './installments';
import { lastDayOfMonth, type ISODate } from '../lib/dates';

/** One account's month-end figure, in the ACCOUNT's own currency (convert with its currency to show it in colones). */
export interface AccountMonth { accountId: string; balance: number; source: 'statement' | 'ledger' }
/**
 * Row figures (`accounts`, `debts`) are in each account's / debt's own currency; the totals (`assets`,
 * `creditCards`, `tasaCeroPending`, `liabilities`, `netWorth`, `change`) are in colones, converted with
 * `NetWorthInput.toCRC`.
 */
export interface BalanceSheet {
  month: string; date: ISODate;
  accounts: AccountMonth[];
  assets: number;
  debts: { debtId: string; balance: number }[];
  creditCards: number;
  tasaCeroPending: number;
  liabilities: number;
  netWorth: number;
  change?: number;
}

/** An amount in `currency`, in colones (the ledger's `toCRC`). */
export type ToCRC = (amount: number, currency: string) => number;
/** Without a converter only colones count: a dollar amount is left out (0) rather than added as céntimos. */
export const crcOnly: ToCRC = (amount, currency) => (currency === 'CRC' ? amount : 0);

export interface NetWorthInput {
  accounts: Account[]; snapshots: BalanceSnapshot[]; transactions: Transaction[]; debts: Debt[]; installments: InstallmentPlan[];
  /** Converts dollar balances for the totals. Pass the ledger's `l.toCRC`; default: colones only. */
  toCRC?: ToCRC;
}

export function balanceSheet(inp: NetWorthInput, year: number, month: number, today: ISODate): BalanceSheet | null {
  const monthEnd = lastDayOfMonth(year, month);
  const mk = monthEnd.slice(0, 7);
  const asOf = monthEnd < today ? monthEnd : today;
  const live = inp.accounts.filter((a) => a.openingDate <= monthEnd);
  if (!live.length) return null;
  const ledger = balancesNow(inp.accounts, inp.transactions, asOf);
  const accounts: AccountMonth[] = live.map((a) => {
    // This month: the live balance (same as every screen). Past months: the month-end statement if there is one.
    const snap = mk === today.slice(0, 7) ? undefined : inp.snapshots.filter((s) => s.accountId === a.id && s.date.startsWith(mk)).sort((x, y) => x.date.localeCompare(y.date)).at(-1);
    return snap ? { accountId: a.id, balance: snap.balance, source: 'statement' } : { accountId: a.id, balance: ledger.get(a.id)?.total ?? 0, source: 'ledger' };
  });
  const toCRC = inp.toCRC ?? crcOnly;
  const cur = new Map(live.map((a) => [a.id, a.currency]));
  const crcOf = (a: AccountMonth) => toCRC(a.balance, cur.get(a.accountId) ?? 'CRC');
  const isCard = new Set(live.filter((a) => a.type === 'credit_card').map((a) => a.id));
  const assets = accounts.filter((a) => !isCard.has(a.accountId)).reduce((s, a) => s + crcOf(a), 0);
  const creditCards = -accounts.filter((a) => isCard.has(a.accountId)).reduce((s, a) => s + crcOf(a), 0);
  const txUpTo = inp.transactions.filter((t) => t.date <= asOf);
  const debts = inp.debts
    .filter((d) => d.startDate <= monthEnd)
    .map((d) => {
      const st = debtStatus({ ...d, adjustments: (d.adjustments ?? []).filter((x) => x.date <= asOf) }, txUpTo);
      return { debtId: d.id, currency: d.currency, balance: Math.max(0, st.balance) };
    })
    .filter((d) => d.balance > 0);
  const tasaCeroPending = inp.installments.filter((p) => p.purchaseDate <= asOf).reduce((s, p) => s + toCRC(planProgress(p, asOf).pending, p.currency), 0);
  const liabilities = debts.reduce((s, d) => s + toCRC(d.balance, d.currency), 0) + Math.max(0, creditCards) + tasaCeroPending;
  return { month: mk, date: monthEnd, accounts, assets, debts: debts.map(({ debtId, balance }) => ({ debtId, balance })), creditCards, tasaCeroPending, liabilities, netWorth: assets - liabilities };
}

/** Balance sheets for every month of `year` up to `today`, with month-over-month change. */
export function netWorthSeries(inp: NetWorthInput, year: number, today: ISODate): BalanceSheet[] {
  const lastMonth = Number(today.slice(0, 4)) === year ? Number(today.slice(5, 7)) : Number(today.slice(0, 4)) > year ? 12 : 0;
  // Start at the first month that has real data (a movement, a statement, or a non-zero opening balance).
  const firsts = [
    ...inp.transactions.map((t) => t.date), ...inp.snapshots.map((s) => s.date),
    ...inp.accounts.filter((a) => a.openingBalance !== 0).map((a) => a.openingDate),
  ].sort();
  const first = firsts[0];
  const startMonth = !first ? lastMonth + 1 : Number(first.slice(0, 4)) < year ? 1 : Number(first.slice(0, 4)) > year ? 13 : Number(first.slice(5, 7));
  const out: BalanceSheet[] = [];
  for (let m = startMonth; m <= lastMonth; m++) {
    const b = balanceSheet(inp, year, m, today);
    if (!b) continue;
    const prev = out.at(-1);
    if (prev) b.change = b.netWorth - prev.netWorth;
    out.push(b);
  }
  return out;
}

export interface EmergencyFund { liquid: number; cesantia: number; monthlyEssentials: number; liquidMonths: number; totalMonths: number; earmarkedExcluded: number }

/**
 * Liquid money (liquid accounts, minus money set aside for someone else, e.g. her
 * loan fund) ÷ average monthly essential costs (Fixed + Living). "Total" also counts
 * the cesantía reserve, which you only get when the job ends. All in colones: balances
 * and fund balances (in their account's currency) go through `toCRC`.
 */
export function emergencyFund(sheet: BalanceSheet, accounts: Account[], pots: Pot[], potBalances: Map<string, number>, monthlyEssentials: number, toCRC: ToCRC = crcOnly): EmergencyFund {
  const acc = new Map(accounts.map((a) => [a.id, a]));
  let liquid = 0, cesantia = 0;
  for (const a of sheet.accounts) {
    const x = acc.get(a.accountId);
    if (!x || x.type === 'credit_card') continue;
    if (x.type === 'association_cesantia') cesantia += toCRC(a.balance, x.currency);
    else if (x.isLiquid) liquid += toCRC(a.balance, x.currency);
  }
  const earmarked = pots.filter((p) => p.owner === 'hers' && acc.get(p.accountId)?.isLiquid).reduce((s, p) => s + toCRC(Math.max(0, potBalances.get(p.id) ?? 0), acc.get(p.accountId)!.currency), 0);
  liquid -= earmarked;
  const months = (x: number) => (monthlyEssentials > 0 ? x / monthlyEssentials : 0);
  return { liquid, cesantia, monthlyEssentials, liquidMonths: months(liquid), totalMonths: months(liquid + cesantia), earmarkedExcluded: earmarked };
}

/**
 * "Available now" at each sheet's month end, on the same basis as `emergencyFund().liquid` (liquid accounts in
 * colones, minus her funds as they stood then), so a month-over-month change compares like with like.
 */
export function liquidSeries(sheets: BalanceSheet[], accounts: Account[], pots: Pot[], transactions: Transaction[], today: ISODate, toCRC: ToCRC = crcOnly): number[] {
  return sheets.map((s) => {
    const asOf = s.date < today ? s.date : today;
    const bal = balancesNow(accounts, transactions, asOf);
    const potBal = new Map(pots.map((p) => [p.id, bal.get(p.accountId)?.pots.get(p.id) ?? 0]));
    return emergencyFund(s, accounts, pots, potBal, 0, toCRC).liquid;
  });
}
