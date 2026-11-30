/**
 * Card stacking: how much goes on credit cards each month, in small and big purchases,
 * against what was actually paid to the cards and what your income can really cover.
 * When card spending is above that "real limit", the difference stacks up as card debt.
 */
import { legs } from './ledger';
import type { Account, Transaction } from './schemas';

export const SMALL = 500_000;   // under ₡5,000
export const BIG = 2_500_000;   // ₡25,000 and up

export interface CardMonth {
  month: string; small: number; medium: number; big: number; cuotas: number; spent: number; count: number; smallCount: number;
  paid: number; /** spent − paid: > 0 means the card debt grew this month. */ stacked: number; projected?: boolean;
}
export interface CardStack {
  months: CardMonth[];
  /** Average of complete months. */
  avgSpent: number; avgPaid: number; avgStacked: number;
  /** What your income can pay to the cards: income − spending not on cards − savings (average). */
  realLimit: number;
  /** Share of all spending done on credit cards. */
  cardShare: number;
  owedNow: number; cuotasNext3: number;
  smallPerMonth: number; smallSumPerMonth: number;
}

export function cardStack(input: {
  transactions: Transaction[]; accounts: Account[]; today: string; months?: number;
  flows?: Map<string, { income: number; expenses: number; saved: number }>;
  owedNow?: number; cuotasNext3?: number;
}): CardStack {
  const N = input.months ?? 6;
  const cards = new Set(input.accounts.filter((a) => a.type === 'credit_card').map((a) => a.id));
  const cur = input.today.slice(0, 7);
  const shift = (d: number) => { const [y, m] = cur.split('-').map(Number) as [number, number]; const i = y * 12 + m - 1 + d; return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`; };
  const window = Array.from({ length: N }, (_, i) => shift(i - N));
  const all = [...window, cur];
  const by = new Map(all.map((m) => [m, { month: m, small: 0, medium: 0, big: 0, cuotas: 0, spent: 0, count: 0, smallCount: 0, paid: 0, stacked: 0 } as CardMonth]));
  let allSpend = 0, cardSpend = 0;
  for (const t of input.transactions) {
    const m = by.get(t.date.slice(0, 7));
    if (!m || t.date > input.today) continue;
    if (t.kind === 'expense') {
      const isCard = cards.has(t.from.accountId);
      if (window.includes(m.month)) { allSpend += t.amount; if (isCard) cardSpend += t.amount; }
      if (!isCard) continue;
      m.spent += t.amount; m.count++;
      if (t.installmentPlanId) m.cuotas += t.amount;
      else if (t.amount < SMALL) { m.small += t.amount; m.smallCount++; }
      else if (t.amount >= BIG) m.big += t.amount;
      else m.medium += t.amount;
    } else if (t.kind !== 'adjustment') {
      // Money arriving on a card account (a payment from checking, a debt payment, a refund) lowers what you owe.
      for (const g of legs(t)) if (cards.has(g.accountId) && g.amount > 0) m.paid += g.amount;
    }
  }
  for (const m of by.values()) m.stacked = m.spent - m.paid;
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const full = window.map((m) => by.get(m)!);
  // Real limit: what's left of income after everything you paid by debit/cash and what you saved.
  const limits = window.map((mk) => {
    const f = input.flows?.get(mk); const c = by.get(mk)!;
    if (!f || !f.income) return null;
    const debitSpend = Math.max(0, f.expenses - c.spent);
    return Math.max(0, f.income - debitSpend - Math.max(0, f.saved));
  }).filter((x): x is number => x !== null);
  const months = [...full];
  const day = Number(input.today.slice(8));
  const now = by.get(cur)!;
  if (day >= 3 && now.spent) months.push({ ...now, projected: true });
  return {
    months, avgSpent: mean(full.map((m) => m.spent)), avgPaid: mean(full.map((m) => m.paid)), avgStacked: mean(full.map((m) => m.stacked)),
    realLimit: mean(limits), cardShare: allSpend ? cardSpend / allSpend : 0,
    owedNow: input.owedNow ?? 0, cuotasNext3: input.cuotasNext3 ?? 0,
    smallPerMonth: mean(full.map((m) => m.smallCount)), smallSumPerMonth: mean(full.map((m) => m.small)),
  };
}
