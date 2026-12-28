/**
 * Aguinaldo / windfall split (Plan → Aguinaldo). Same idea as the Coach's splitter (coach/windfall.ts): fill
 * needs in a fixed order, keep free money capped, and send anything left after every need to the emergency
 * cushion. Here the needs are concrete places you can pay in one go: cards and loans (highest rate first,
 * then family loans), the cushion, your goals and big buys. The fun share is set apart first, at its cap,
 * so a big card balance never leaves you with nothing to enjoy.
 *
 * Everything is in colones (integer céntimos). Pure: the page builds the inputs from the ledger and saves
 * the movements this returns with the usual repo functions.
 */
import { priv } from '../lib/money';
import type { Category, Debt, Side, Transaction } from './schemas';
import { monthlyInterest } from './debts';
import { asSavings, debtCategory } from './fundmoves';
import { isCardPaymentCategory } from './cards';
import type { FlowContext } from './ledger';
import type { Pot } from './schemas';

export type WindfallKind = 'card' | 'debt' | 'family' | 'cushion' | 'goal' | 'fun';

export interface WindfallDebtIn { id: string; name: string; kind: 'card' | 'debt' | 'family'; balance: number; annualRateBps: number; debt?: Debt }
export interface WindfallGoalIn { id: string; name: string; target: number; saved: number; to: Side; targetDate?: string }
export interface WindfallCushionIn { label: string; balance: number; monthlyEssentials: number; targetMonths: number; to?: Side }

export interface WindfallInput {
  amount: number;
  debts: WindfallDebtIn[];
  cushion: WindfallCushionIn;
  goals: WindfallGoalIn[];
  /** Share kept as free money, 0..1 (the Coach's "free money at most", 15 % by default). */
  funPct: number;
}

export interface WindfallLine {
  id: string; kind: WindfallKind; label: string;
  /** The rate shown is a usual card rate because none was entered. */
  rateGuessed?: true;
  /** What this line could still take (the debt's balance, what the goal is missing, the cushion's gap). */
  need: number;
  /** The most it can take when you adjust it (a debt can't be paid past zero). */
  max: number;
  amount: number;
  rateBps?: number;
  balance?: number;
  saved?: number;
  target?: number;
  to?: Side;
  debtId?: string;
  cardAccountId?: string;
  goalId?: string;
}

const STEP = 1_000_00; // the fun share is a round number of thousands

/** Debts in the order they're paid: interest-bearing ones highest rate first (cards before loans on a tie), then family loans. */
/** A credit card with no rate entered is treated as a typical Costa Rican card rate (about 48 % a year), so it is
 *  never ranked below a cheap loan just because its rate is unknown (v0.62). */
export const CARD_RATE_GUESS_BPS = 4800;
export const rateFor = (d: Pick<WindfallDebtIn, 'kind' | 'annualRateBps'>) => (d.kind === 'card' && !d.annualRateBps ? CARD_RATE_GUESS_BPS : d.annualRateBps);
/** Before any extra debt payment, this many months of essentials go to the cushion (a starter buffer). */
export const STARTER_CUSHION_MONTHS = 1;

export function debtOrder(debts: WindfallDebtIn[]): WindfallDebtIn[] {
  return debts.filter((d) => d.balance > 0).sort((a, b) => {
    const fa = a.kind === 'family' ? 1 : 0, fb = b.kind === 'family' ? 1 : 0;
    if (fa !== fb) return fa - fb;
    return rateFor(b) - rateFor(a) || (a.kind === 'card' ? 0 : 1) - (b.kind === 'card' ? 0 : 1) || a.balance - b.balance;
  });
}

export const cushionGap = (c: WindfallCushionIn) => Math.max(0, Math.round(c.targetMonths * c.monthlyEssentials) - c.balance);

/** The proposed split. The lines always add up to exactly `amount`. */
export function proposeSplit(inp: WindfallInput): WindfallLine[] {
  const total = Math.max(0, Math.round(inp.amount));
  const fun = Math.min(total, Math.floor((total * Math.max(0, Math.min(1, inp.funPct))) / STEP) * STEP);
  let left = total - fun;
  const take = (need: number) => { const t = Math.max(0, Math.min(left, need)); left -= t; return t; };
  const lines: WindfallLine[] = [];
  // 1. A starter cushion (one month of essentials), so the next surprise doesn't go back on a card.
  const starterGap = Math.max(0, Math.min(cushionGap(inp.cushion), Math.round(STARTER_CUSHION_MONTHS * inp.cushion.monthlyEssentials) - inp.cushion.balance));
  const starter = take(starterGap);
  // 2. Debts, most expensive first.
  for (const d of debtOrder(inp.debts)) {
    lines.push({
      id: `debt:${d.id}`, kind: d.kind, label: d.name, need: d.balance, max: d.balance, amount: take(d.balance), rateBps: rateFor(d), rateGuessed: rateFor(d) !== d.annualRateBps || undefined, balance: d.balance,
      ...(d.kind === 'card' ? { cardAccountId: d.id } : { debtId: d.id }),
    });
  }
  const cushion: WindfallLine = { id: 'cushion', kind: 'cushion', label: inp.cushion.label, need: cushionGap(inp.cushion), max: total, amount: starter + take(cushionGap(inp.cushion) - starter), balance: inp.cushion.balance, to: inp.cushion.to };
  lines.push(cushion);
  const goals = [...inp.goals].filter((g) => g.target > g.saved).sort((a, b) => (a.targetDate ?? '9999').localeCompare(b.targetDate ?? '9999') || (a.target - a.saved) - (b.target - b.saved));
  for (const g of goals) {
    const need = g.target - g.saved;
    lines.push({ id: `goal:${g.id}`, kind: 'goal', label: g.name, need, max: need, amount: take(need), saved: g.saved, target: g.target, to: g.to, goalId: g.id });
  }
  lines.push({ id: 'fun', kind: 'fun', label: 'Fun money', need: fun, max: total, amount: fun });
  // Every need met and money still left: it goes to the cushion (as in the Coach's splitter).
  cushion.amount += left;
  return lines;
}

export const assigned = (lines: WindfallLine[]) => lines.reduce((s, l) => s + l.amount, 0);

/**
 * Change one line. It is held between 0 and the smallest of its own maximum and what the other lines leave,
 * so the lines never add up to more than the windfall; what isn't given a job shows as "left".
 */
export function setLine(lines: WindfallLine[], id: string, value: number, total: number): WindfallLine[] {
  const others = lines.reduce((s, l) => s + (l.id === id ? 0 : l.amount), 0);
  return lines.map((l) => (l.id !== id ? l : { ...l, amount: Math.max(0, Math.min(Math.round(value), l.max, total - others)) }));
}

export interface WindfallEffect { text: string; tone: 'good' | 'neutral' | 'warn' }

const fmt = (n: number) => priv(`₡${Math.round(n / 100).toLocaleString('en-US')}`);
const months = (x: number) => (x >= 10 ? x.toFixed(0) : x.toFixed(1));

/** What a line does, in plain words. */
export function effectOf(line: WindfallLine, ctx: { monthlyEssentials: number; total: number; funPct: number }): WindfallEffect {
  const a = line.amount;
  switch (line.kind) {
    case 'card': case 'debt': case 'family': {
      if (a <= 0) return { text: `Stays at ${fmt(line.balance ?? 0)}.`, tone: 'neutral' };
      const bal = line.balance ?? 0;
      const rate = line.rateBps ?? 0;
      if (a >= bal) {
        const saves = rate ? monthlyInterest(bal, rate) : 0;
        return { text: saves > 0 ? `Paid off. Saves about ${fmt(saves)} interest a month.` : 'Paid off. One less person or bank to pay each month.', tone: 'good' };
      }
      const saves = rate ? monthlyInterest(a, rate) : 0;
      return { text: `Goes from ${fmt(bal)} to ${fmt(bal - a)}${saves > 0 ? `, saving about ${fmt(saves)} interest a month` : ''}.`, tone: 'neutral' };
    }
    case 'cushion': {
      if (!line.to) return { text: 'Pick where your cushion is kept.', tone: 'warn' };
      if (ctx.monthlyEssentials <= 0) return { text: a > 0 ? `Grows to ${fmt((line.balance ?? 0) + a)}.` : 'Stays as it is.', tone: 'neutral' };
      const before = (line.balance ?? 0) / ctx.monthlyEssentials, after = ((line.balance ?? 0) + a) / ctx.monthlyEssentials;
      return a > 0 ? { text: `Goes from ${months(before)} to ${months(after)} months of essentials.`, tone: 'good' } : { text: `Stays at ${months(before)} months of essentials.`, tone: 'neutral' };
    }
    case 'goal': {
      const saved = line.saved ?? 0, target = line.target ?? 0;
      if (a <= 0) return { text: `Stays at ${Math.round((saved / Math.max(1, target)) * 100)}%.`, tone: 'neutral' };
      if (saved + a >= target) return { text: 'Fully saved: ready when you are.', tone: 'good' };
      return { text: `Goes from ${Math.round((saved / target) * 100)}% to ${Math.round(((saved + a) / target) * 100)}%.`, tone: 'neutral' };
    }
    case 'fun': {
      const cap = Math.round(ctx.total * ctx.funPct);
      if (a > cap && cap >= 0) return { text: `${fmt(a)} to enjoy: more than your ${Math.round(ctx.funPct * 100)}% cap (${fmt(cap)}).`, tone: 'warn' };
      return { text: a > 0 ? `${fmt(a)} to enjoy, guilt-free. It stays in the account.` : 'Nothing set apart for fun.', tone: 'neutral' };
    }
  }
}

// ── Finding the windfall ─────────────────────────────────────────────────────

export interface WindfallCandidate { txId: string; date: string; amount: number; accountId: string; description: string; named: boolean }

/**
 * Incomes worth splitting from the last `days` days: named like one (aguinaldo, bonus…: `named`) or more than
 * 1.5× the usual income movement of the 12 months before. Newest first.
 */
export function windfallCandidates(txs: Transaction[], today: string, named: (t: Extract<Transaction, { kind: 'income' }>) => boolean, days = 90): WindfallCandidate[] {
  const from = shift(today, -days), yearAgo = shift(today, -365);
  const incomes = txs.filter((t): t is Extract<Transaction, { kind: 'income' }> => t.kind === 'income' && t.currency === 'CRC' && !t.tags.includes('refund') && !t.tags.includes('migrated-summary') && t.date <= today);
  const usual = median(incomes.filter((t) => t.date >= yearAgo && t.date < from).map((t) => t.amount));
  return incomes.filter((t) => t.date >= from).flatMap((t) => {
    const n = named(t);
    if (!n && !(usual > 0 && t.amount > usual * 1.5)) return [];
    return [{ txId: t.id, date: t.date, amount: t.amount, accountId: t.to.accountId, description: t.description, named: n }];
  }).sort((a, b) => b.date.localeCompare(a.date) || b.amount - a.amount);
}

/** The one to start with: the largest named or unusual income in the latest December, else the latest one. */
export function defaultCandidate(cands: WindfallCandidate[]): WindfallCandidate | undefined {
  const dec = cands.filter((c) => c.date.slice(5, 7) === '12');
  if (dec.length) { const y = dec.map((c) => c.date.slice(0, 4)).sort().at(-1); return dec.filter((c) => c.date.startsWith(y!)).sort((a, b) => b.amount - a.amount)[0]; }
  return cands[0];
}

const shift = (d: string, n: number) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
function median(xs: number[]) { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; }

// ── Doing it ────────────────────────────────────────────────────────────────

export interface MoveContext {
  fromAccountId: string; date: string; now: number; linkId: string; newId: () => string;
  categories: Category[]; pots: Pot[]; flowCtx: FlowContext; debts: Debt[];
}

/**
 * The movements for a split, built the way the rest of the app builds them: a card payment is a transfer to
 * the card ('card-payment', as on Debts & cards), a loan payment is a debt payment (as Pay a debt), and money
 * for the cushion or a goal is a move into its fund, counted as saving when it leaves spending money (as Big
 * buys). The fun share has no movement: it stays where it is. Lines that can't be done come back in `skipped`.
 */
export function windfallMoves(lines: WindfallLine[], c: MoveContext): { txs: Transaction[]; skipped: { line: WindfallLine; why: string }[] } {
  const txs: Transaction[] = [];
  const skipped: { line: WindfallLine; why: string }[] = [];
  const base = (description: string) => ({ id: c.newId(), date: c.date, dateEstimated: false, currency: 'CRC' as const, description, tags: ['windfall'], notes: '', linkId: c.linkId, createdAt: c.now, updatedAt: c.now });
  const debtCats = c.categories.filter((x) => x.group === 'Debt Service' && !x.archived);
  for (const l of lines) {
    if (l.amount <= 0 || l.kind === 'fun') continue;
    if (l.kind === 'card') {
      if (l.cardAccountId === c.fromAccountId) { skipped.push({ line: l, why: 'It is the account the money is in.' }); continue; }
      const payCat = c.categories.find((x) => !x.archived && isCardPaymentCategory(x))?.id;
      txs.push({ ...base(`Payment to ${l.label}`), tags: ['card-payment', 'windfall'], kind: 'transfer', from: { accountId: c.fromAccountId }, to: { accountId: l.cardAccountId! }, amount: l.amount, ...(payCat ? { categoryId: payCat } : {}) });
    } else if (l.kind === 'debt' || l.kind === 'family') {
      const d = c.debts.find((x) => x.id === l.debtId);
      const cat = (d && debtCategory(d, c.categories)) ?? debtCats.find((x) => /loan|préstamo|prestamo/i.test(x.name)) ?? debtCats[0];
      if (!d || !cat) { skipped.push({ line: l, why: 'Needs a Debt Service category.' }); continue; }
      txs.push({ ...base(`Payment to ${d.creditor}`), kind: 'debt_payment', from: { accountId: c.fromAccountId }, amount: l.amount, debtId: d.id, categoryId: cat.id, interestPortion: 0 });
    } else {
      if (!l.to) { skipped.push({ line: l, why: 'No fund to put it in.' }); continue; }
      if (l.to.accountId === c.fromAccountId && !l.to.potId) { skipped.push({ line: l, why: 'It is the account the money is in.' }); continue; }
      const t: Extract<Transaction, { kind: 'transfer' }> = { ...base(l.kind === 'cushion' ? 'Aguinaldo → emergency cushion' : `Saved for ${l.label}`), kind: 'transfer', from: { accountId: c.fromAccountId }, to: l.to, amount: l.amount };
      txs.push(asSavings(t, c.flowCtx, c.categories, c.pots) ?? t);
    }
  }
  return { txs, skipped };
}
