/**
 * Household mode (v0.63): two people, one set of money.
 *
 * Every living cost belongs to someone: you ("mine"), your partner ("hers") or both ("shared"). It's read, in order,
 * from the movement itself (`who`, set when you log it or by a rule), from the card used (an extension card has its
 * holder), from the account's owner, and otherwise it's yours. Nothing here is stored: pages call these on the ledger.
 *
 *   spendingByPerson  living costs per person for a month (the same rows as Home's "Living costs": entriesOf)
 *   capUse            how much of an extension card's cap is used in the current statement period
 *   settleUp          who owes whom for the month: each person's share of what was spent, minus what they paid
 */
import type { Account, Transaction } from './schemas';
import type { Entry } from './reportQuery';

export type Person = 'mine' | 'hers' | 'shared';
export const PEOPLE: Person[] = ['mine', 'hers', 'shared'];

export interface HouseholdPref {
  enabled: boolean;
  /** What to call your partner ("Ana"). Empty: "Partner". */
  partnerName: string;
  /** How shared costs are divided in settle-up: your share, 0–100. */
  myShare: number;
  /** Settle-up also counts personal costs one person paid for the other. */
  settlePersonal: boolean;
  /** Spending money per person per month (colones, minor units); 0 = none. */
  allowance: { mine: number; hers: number };
  /** Months marked settled: the balance at the time (positive = partner paid you). */
  settled?: Record<string, number>;
}
export const HOUSEHOLD_DEFAULT: HouseholdPref = { enabled: false, partnerName: '', myShare: 50, settlePersonal: true, allowance: { mine: 0, hers: 0 } };

export const personLabel = (p: Person, pref: Pick<HouseholdPref, 'partnerName'>) => (p === 'mine' ? 'You' : p === 'hers' ? pref.partnerName.trim() || 'Partner' : 'Shared');

/** The card with these last 4 digits: the account it charges and who holds it. */
export function cardFor(accounts: Account[], last4: string, currency?: string): { account: Account; holder: Person; extra?: NonNullable<Account['extraCards']>[number] } | undefined {
  const live = accounts.filter((a) => !a.archived);
  const pick = (list: Account[]) => (currency ? list.find((a) => a.currency === currency) : undefined) ?? list[0];
  const main = pick(live.filter((a) => a.cardLast4 === last4));
  if (main) return { account: main, holder: main.owner ?? 'mine' };
  const ext = pick(live.filter((a) => a.extraCards?.some((c) => c.last4 === last4)));
  if (!ext) return undefined;
  const extra = ext.extraCards!.find((c) => c.last4 === last4)!;
  return { account: ext, holder: extra.holder, extra };
}

type WhoTx = Pick<Transaction, 'who' | 'cardLast4'> & { from?: { accountId: string }; to?: { accountId: string } };

/** Who a movement belongs to. */
export function whoOf(tx: WhoTx, accounts: Map<string, Account> | Account[]): Person {
  if (tx.who) return tx.who;
  const acc = accounts instanceof Map ? accounts : new Map(accounts.map((a) => [a.id, a]));
  const accountId = tx.from?.accountId ?? tx.to?.accountId;
  const a = accountId ? acc.get(accountId) : undefined;
  if (tx.cardLast4 && a?.extraCards) {
    const x = a.extraCards.find((c) => c.last4 === tx.cardLast4);
    if (x) return x.holder;
  }
  return a?.owner ?? 'mine';
}

/** Who paid: the holder of the card used, else the account's owner. A shared account is paid by both. */
export function payerOf(tx: WhoTx, accounts: Map<string, Account>): Person {
  const accountId = tx.from?.accountId ?? tx.to?.accountId;
  const a = accountId ? accounts.get(accountId) : undefined;
  if (tx.cardLast4 && a?.extraCards) {
    const x = a.extraCards.find((c) => c.last4 === tx.cardLast4);
    if (x) return x.holder;
  }
  return a?.owner ?? 'mine';
}

export interface PersonSpend { total: number; byCategory: Map<string, number>; count: number }

/** Living costs per person for one month, from the ledger's own rows (so the three add up to Home's figure). */
export function spendingByPerson(entries: Entry[], txById: Map<string, Transaction>, accounts: Account[], month: string): Record<Person, PersonSpend> {
  const acc = new Map(accounts.map((a) => [a.id, a]));
  const out = Object.fromEntries(PEOPLE.map((p) => [p, { total: 0, byCategory: new Map(), count: 0 }])) as Record<Person, PersonSpend>;
  for (const e of entries) {
    if (e.kind !== 'living' || e.month !== month) continue;
    const tx = txById.get(e.txId);
    const p = tx ? whoOf(tx as WhoTx, acc) : 'mine';
    const o = out[p];
    o.total += e.amount; o.count++;
    if (e.categoryId) o.byCategory.set(e.categoryId, (o.byCategory.get(e.categoryId) ?? 0) + e.amount);
  }
  return out;
}

/** The statement period a day falls in, for a card that closes on `statementDay` (calendar month when unknown). */
export function periodOf(today: string, statementDay?: number): { from: string; to: string } {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const iso = (yy: number, mm: number, dd: number) => { const t = new Date(Date.UTC(yy, mm - 1, dd)); return t.toISOString().slice(0, 10); };
  if (!statementDay) return { from: iso(y, m, 1), to: iso(y, m + 1, 0) };
  const last = (yy: number, mm: number) => new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const close = (yy: number, mm: number) => iso(yy, mm, Math.min(statementDay, last(yy, mm)));
  // After this month's closing day: the period runs to next month's closing day.
  if (d > Math.min(statementDay, last(y, m))) return { from: iso(y, m, Math.min(statementDay, last(y, m)) + 1), to: close(y, m + 1) };
  const prevClose = close(y, m - 1);
  const [py, pm, pd] = prevClose.split('-').map(Number) as [number, number, number];
  return { from: iso(py, pm, pd + 1), to: close(y, m) };
}

export interface CapUse { account: Account; last4: string; holder: Person; name: string; cap: number; used: number; pct: number; from: string; to: string }

/** Each extension card with a cap: what it charged this statement period (purchases minus refunds, card currency). */
export function capUse(accounts: Account[], txs: Transaction[], today: string): CapUse[] {
  const out: CapUse[] = [];
  for (const a of accounts) {
    if (a.archived) continue;
    for (const c of a.extraCards ?? []) {
      if (!c.monthlyCap) continue;
      const { from, to } = periodOf(today, a.cardStatementDay);
      let used = 0;
      // A purchase logged by hand has no card number: it counts when it's marked as the holder's and only this
      // extension card on the account is theirs (otherwise it can't be told which card it was).
      const onlyCardOfHolder = c.holder !== 'mine' && a.extraCards!.filter((x) => x.holder === c.holder).length === 1;
      for (const t of txs) {
        if (t.date < from || t.date > to) continue;
        if (t.cardLast4 ? t.cardLast4 !== c.last4 : !(onlyCardOfHolder && t.who === c.holder)) continue;
        if (t.kind === 'expense' && t.from.accountId === a.id) used += t.amount;
        else if (t.kind === 'income' && t.to.accountId === a.id) used -= t.amount; // a refund back to that card
      }
      used = Math.max(0, used);
      out.push({ account: a, last4: c.last4, holder: c.holder, name: c.name || `Card ${c.last4}`, cap: c.monthlyCap, used, pct: used / c.monthlyCap, from, to });
    }
  }
  return out;
}

export interface SettleUp {
  /** What each person was responsible for (their own costs plus their share of shared ones). */
  owes: { mine: number; hers: number };
  /** What each person actually paid (by card holder or account owner). */
  paid: { mine: number; hers: number };
  /** Positive: your partner owes you this; negative: you owe your partner. */
  balance: number;
  shared: number;
}

/** Who owes whom for a month. Shared accounts count as paid half and half. */
export function settleUp(entries: Entry[], txById: Map<string, Transaction>, accounts: Account[], month: string, pref: Pick<HouseholdPref, 'myShare' | 'settlePersonal'>): SettleUp {
  const acc = new Map(accounts.map((a) => [a.id, a]));
  const share = Math.max(0, Math.min(100, pref.myShare)) / 100;
  const owes = { mine: 0, hers: 0 }, paid = { mine: 0, hers: 0 };
  let shared = 0;
  for (const e of entries) {
    if (e.kind !== 'living' || e.month !== month) continue;
    const tx = txById.get(e.txId) as WhoTx | undefined;
    if (!tx) continue;
    const who = whoOf(tx, acc), payer = payerOf(tx, acc);
    if (who !== 'shared' && !pref.settlePersonal) continue;
    const a = e.amount;
    if (who === 'shared') { owes.mine += a * share; owes.hers += a * (1 - share); shared += a; }
    else owes[who] += a;
    if (payer === 'shared') { paid.mine += a / 2; paid.hers += a / 2; } else paid[payer] += a;
  }
  const r = (n: number) => Math.round(n);
  return { owes: { mine: r(owes.mine), hers: r(owes.hers) }, paid: { mine: r(paid.mine), hers: r(paid.hers) }, balance: r(paid.mine - owes.mine), shared: r(shared) };
}

/** This device's person (not synced: your phone is yours, hers is hers). */
const DEVICE_KEY = 'aufwind.household.device';
export function devicePerson(): Person {
  try { const v = localStorage.getItem(DEVICE_KEY); return v === 'hers' || v === 'shared' ? v : 'mine'; } catch { return 'mine'; }
}
export function setDevicePerson(p: Person) { try { localStorage.setItem(DEVICE_KEY, p); } catch { /* ignore */ } }
