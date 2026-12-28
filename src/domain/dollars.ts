/**
 * Wealth → Dollars: how exposed you are to the dollar. What you hold in dollars (accounts, funds,
 * investments, money lent), what you owe in dollars (cards' dollar side, dollar loans, Tasa Cero still to be
 * billed), the net, and what a move in the rate does to your net worth and to each month (income, spending and
 * payments in dollars). Also the rate's trend from the rates saved on this device.
 *
 * Dollar amounts are integer cents; colones integer céntimos; rates céntimos per 1 USD. Pure.
 */
import type { Account, ExchangeRate, Transaction } from './schemas';
import { classify, COLUMN, ruleContextOf } from './rules';
import type { FlowContext } from './ledger';

export type HoldKind = 'account' | 'fund' | 'investment' | 'lent';
export type OweKind = 'card' | 'debt' | 'tasa-cero';
export interface DollarLine<K> { id: string; name: string; kind: K; usd: number }
export interface DollarPosition {
  held: DollarLine<HoldKind>[]; owed: DollarLine<OweKind>[];
  heldTotal: number; owedTotal: number;
  /** held − owed, in cents. Positive: you gain when the dollar goes up. */
  net: number;
}

const FUND_TYPES = new Set(['savings', 'goal_savings', 'association_voluntary', 'association_cesantia', 'loan_fund']);
export function holdKind(type: Account['type']): HoldKind {
  return type === 'investment' ? 'investment' : type === 'receivable' ? 'lent' : FUND_TYPES.has(type) ? 'fund' : 'account';
}

export interface PositionInput {
  accounts: Pick<Account, 'id' | 'name' | 'type' | 'currency' | 'archived'>[];
  /** Each account's balance today, in its own currency. */
  balance: (accountId: string) => number;
  /** Active dollar debts with what is still owed (cents). */
  debts: { id: string; name: string; currency: string; balance: number }[];
  /** Tasa Cero plans in dollars: what is still to be billed (cents). */
  pending?: { id: string; name: string; currency: string; amount: number }[];
}

export function dollarPosition(inp: PositionInput): DollarPosition {
  const held: DollarLine<HoldKind>[] = [], owed: DollarLine<OweKind>[] = [];
  for (const a of inp.accounts) {
    if (a.currency !== 'USD') continue;
    const b = inp.balance(a.id);
    if (a.type === 'credit_card') {
      if (b < 0) owed.push({ id: a.id, name: a.name, kind: 'card', usd: -b });
      else if (b > 0) held.push({ id: a.id, name: a.name, kind: 'account', usd: b });
      continue;
    }
    if (a.archived && b === 0) continue;
    if (b !== 0) held.push({ id: a.id, name: a.name, kind: holdKind(a.type), usd: b });
  }
  for (const d of inp.debts) if (d.currency === 'USD' && d.balance > 0) owed.push({ id: d.id, name: d.name, kind: 'debt', usd: d.balance });
  for (const p of inp.pending ?? []) if (p.currency === 'USD' && p.amount > 0) owed.push({ id: p.id, name: p.name, kind: 'tasa-cero', usd: p.amount });
  held.sort((a, b) => b.usd - a.usd); owed.sort((a, b) => b.usd - a.usd);
  const heldTotal = held.reduce((s, x) => s + x.usd, 0), owedTotal = owed.reduce((s, x) => s + x.usd, 0);
  return { held, owed, heldTotal, owedTotal, net: heldTotal - owedTotal };
}

/** What a move of `deltaCentimos` per dollar does to `usd` cents, in céntimos. ₡10 = 1000 céntimos. */
export const moveEffect = (usd: number, deltaCentimos: number) => Math.round((usd * deltaCentimos) / 100);

export interface UsdMonth { income: number; living: number; payments: number }

/**
 * The dollar part of each month's flows, in cents: income in dollars, living costs paid in dollars (refunds
 * netted, as Home counts them), and debt payments in dollars (the whole payment: it's dollars you must find).
 * Card payments and moves between your accounts are not counted: the purchases already were.
 */
export function usdFlowsByMonth(txs: Transaction[], ctx: FlowContext, months: string[]): Map<string, UsdMonth> {
  const want = new Set(months);
  const out = new Map<string, UsdMonth>(months.map((m) => [m, { income: 0, living: 0, payments: 0 }]));
  const rctx = ruleContextOf(ctx);
  for (const t of txs) {
    if (t.currency !== 'USD' || t.kind === 'adjustment') continue;
    const mk = t.date.slice(0, 7);
    if (!want.has(mk)) continue;
    const row = out.get(mk)!;
    if (t.kind === 'debt_payment') { if (!t.tags.includes('settled')) row.payments += t.amount; continue; }
    const ty = classify(t, rctx);
    const col = COLUMN[ty];
    if (col === 'income') row.income += t.amount;
    else if (col === 'living' && 'amount' in t) row.living += (ty === 'refund' ? -1 : 1) * t.amount;
  }
  return out;
}

export interface UsdFlow extends UsdMonth { net: number; months: number }
/** The average month of `usdFlowsByMonth`. */
export function averageUsdFlow(byMonth: Map<string, UsdMonth>): UsdFlow {
  const rows = [...byMonth.values()];
  const n = rows.length;
  const a = (f: (r: UsdMonth) => number) => (n ? Math.round(rows.reduce((s, r) => s + f(r), 0) / n) : 0);
  const income = a((r) => r.income), living = a((r) => r.living), payments = a((r) => r.payments);
  return { income, living, payments, net: income - living - payments, months: n };
}

export interface RatePoint { date: string; sell: number; buy: number }
export interface RateTrend {
  points: RatePoint[];
  latest?: ExchangeRate;
  /** The first point of the window, for "up ₡X in 12 months". */
  first?: RatePoint;
  change: number; min?: RatePoint; max?: RatePoint;
}

/**
 * The saved rates of the last `months` months up to `today`, oldest first, at most one per day. Thinned to at
 * most `maxPoints` (keeping the last one) so a small chart stays light.
 */
export function rateTrend(rates: Pick<ExchangeRate, 'id' | 'date' | 'sell' | 'buy' | 'source' | 'createdAt' | 'updatedAt'>[], today: string, months = 12, maxPoints = 120): RateTrend {
  const d = new Date(`${today}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - months);
  const from = d.toISOString().slice(0, 10);
  const byDay = new Map<string, (typeof rates)[number]>();
  for (const r of rates) if (r.sell > 0 && r.date <= today && r.date >= from) { const o = byDay.get(r.date); if (!o || r.updatedAt > o.updatedAt) byDay.set(r.date, r); }
  const all = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
  let latest: ExchangeRate | undefined;
  for (const r of rates) if (r.sell > 0 && r.date <= today && (!latest || r.date > latest.date)) latest = r as ExchangeRate;
  const pts: RatePoint[] = all.map((r) => ({ date: r.date, sell: r.sell, buy: r.buy }));
  const step = Math.max(1, Math.ceil(pts.length / maxPoints));
  const points = step === 1 ? pts : pts.filter((_, i) => i % step === 0 || i === pts.length - 1);
  const first = pts[0], last = pts.at(-1);
  const min = pts.reduce<RatePoint | undefined>((m, p) => (!m || p.sell < m.sell ? p : m), undefined);
  const max = pts.reduce<RatePoint | undefined>((m, p) => (!m || p.sell > m.sell ? p : m), undefined);
  return { points, latest, first, change: first && last ? last.sell - first.sell : 0, min, max };
}

const fmt = (n: number) => `₡${Math.abs(Math.round(n / 100)).toLocaleString('en-US')}`;
const usd = (cents: number) => `$${Math.abs(Math.round(cents / 100)).toLocaleString('en-US')}`;

/** "If the dollar goes up ₡10, you're ₡X better off" and the like, for the net position and the monthly flow. */
export function moveWords(net: number, monthlyNet: number, deltaColones = 10): { worth: string; month: string; tone: 'good' | 'warn' | 'neutral' } {
  const dc = deltaColones * 100;
  const w = moveEffect(net, dc), m = moveEffect(monthlyNet, dc);
  const worth = net === 0
    ? `Your dollars and dollar debts cancel out: a move in the rate doesn't change your net worth.`
    : net > 0
      ? `If the dollar goes up ₡${deltaColones}, you're ${fmt(w)} better off. If it goes down ₡${deltaColones}, ${fmt(w)} worse off.`
      : `If the dollar goes up ₡${deltaColones}, you're ${fmt(w)} worse off: you owe more dollars than you hold. If it goes down ₡${deltaColones}, ${fmt(w)} better off.`;
  const month = monthlyNet === 0
    ? `Your months have no dollar income or payments to speak of, so the rate barely touches them.`
    : monthlyNet > 0
      ? `Each month you take in about ${usd(monthlyNet)} more in dollars than you pay out, so ₡${deltaColones} more per dollar is ${fmt(m)} more a month.`
      : `Each month you pay out about ${usd(monthlyNet)} more in dollars than you take in, so ₡${deltaColones} more per dollar costs you ${fmt(m)} more a month.`;
  return { worth, month, tone: net > 0 ? 'good' : net < 0 ? 'warn' : 'neutral' };
}
