/**
 * SINPE Móvil and SINPE-TP in BAC alerts (v0.47).
 *
 * - Money in by SINPE Móvil: BAC's email gives the amount, the memo ("por concepto …"), the reference and the
 *   time, but not who sent it. So the memo and the amount do the matching: a repayment of money you lent
 *   (Debts → Money I lent), money from someone you owe (it raises what you owe them), or income.
 *   It's logged by itself only when it's certain: the memo names exactly one person who owes you exactly that
 *   amount. Everything else waits for one tap, with the likeliest answer chosen.
 * - SINPE-TP: the national bus and train card payment system. Those card charges are fares.
 */
import { addDays } from '../lib/dates';
import { formatMoney } from '../lib/money';
import { guessCategory } from '../coach/autocat';
import { lendingStatus, lentAccount } from './lending';
import { debtStatus } from './ledger';
import { personName } from './people';
import { isPersonDebt } from './rules';
import { fold } from './userRules';
import type { Account, Category, Debt, Lending, Transaction } from './schemas';

/** The alert fields this module reads (the same shape as BankAlert in bankalerts.ts). */
export interface SinpeAlert { id: string; merchant: string; place: string; at: string; reference: string; kind: string; currency: string; amount: number }

export const SINPE_IN = 'SINPE MOVIL RECIBIDO';
export const SINPE_OUT = 'SINPE MOVIL ENVIADO';
export const isSinpeMovil = (a: Pick<SinpeAlert, 'kind'>) => a.kind === SINPE_IN || a.kind === SINPE_OUT;
/** "SINPE TP", "SINPE-TP", "Sinpe Tp": a bus or train fare paid by card. */
export const isSinpeTp = (merchant: string) => fold(merchant).replace(/[^a-z]/g, '') === 'sinpetp';
export const FARE_DESCRIPTION = 'Bus / train fare';

/** A spending category that looks like transport, for the first fare before you've picked one yourself. */
export function transportCategory(categories: Category[]): Category | undefined {
  const spend = categories.filter((c) => !c.archived && ['Fixed', 'Living', 'Discretionary'].includes(c.group));
  return spend.find((c) => /\b(bus|buses|transport|transporte|pasajes?|transit|fares?)\b/i.test(c.name));
}

/** Where SINPE Móvil money lands: the account you marked, else your only checking account in that currency. */
export function sinpeAccount(accounts: Account[], currency: string): Account | undefined {
  const live = accounts.filter((a) => !a.archived);
  const marked = live.filter((a) => a.sinpeMovil);
  if (marked.length) return marked.find((a) => a.currency === currency) ?? marked[0];
  const checking = live.filter((a) => a.type === 'checking' && a.currency === currency);
  return checking.length === 1 ? checking[0] : undefined;
}

export interface SinpeOption {
  id: string;
  label: string;
  tx: Transaction;
  /** How well the memo and amount fit (higher is better). */
  score: number;
}

export type SinpePlan =
  | { action: 'log'; tx: Transaction; account: Account; why: string }
  | { action: 'duplicate'; existing: Transaction; why: string }
  | { action: 'choose'; account: Account; options: SinpeOption[]; suggested?: string; why: string }
  | { action: 'review'; why: string };

export interface SinpeContext { accounts: Account[]; transactions: Transaction[]; categories: Category[]; lendings: Lending[]; debts: Debt[]; today: string; now?: number }

/** Whole-word, accent- and case-insensitive: "sam" is in "Pago Sam cena", not in "Samsung". */
const hasWord = (hay: string, word: string) => {
  const w = fold(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return !!w && new RegExp(`(^|[^a-z0-9])${w}($|[^a-z0-9])`).test(fold(hay));
};
const firstName = (s: string) => s.trim().split(/\s+/)[0] ?? '';

/** Already logged? Money into that account, same amount and currency, within two days. */
function alreadyIn(txs: Transaction[], account: Account, a: SinpeAlert): Transaction | undefined {
  const date = a.at.slice(0, 10), lo = addDays(date, -2), hi = addDays(date, 2);
  return txs.find((t) => t.currency === a.currency && t.kind !== 'adjustment' && t.amount === a.amount && t.date >= lo && t.date <= hi && !t.tags.includes('bank-alert')
    && 'to' in t && t.to.accountId === account.id && (t.kind === 'income' || t.kind === 'transfer' || t.kind === 'debt_draw'));
}

/** Plan a SINPE Móvil transfer you received. */
export function planSinpeIn(a: SinpeAlert, ctx: SinpeContext): SinpePlan {
  const account = sinpeAccount(ctx.accounts, a.currency);
  if (!account) return { action: 'review', why: 'Which account is your SINPE Móvil number linked to?' };
  const existing = alreadyIn(ctx.transactions, account, a);
  if (existing) return { action: 'duplicate', existing, why: `You already logged “${existing.description}” on ${existing.date}.` };

  const now = ctx.now ?? Date.now();
  const date = a.at.slice(0, 10);
  const memo = a.merchant.trim();
  const ref = a.reference || a.id.replace(/^sinpe:/, '');
  const base = {
    id: `sinpe-${ref.replace(/[^\w-]/g, '-')}`.slice(0, 64), date, dateEstimated: false, currency: a.currency, amount: a.amount,
    notes: ['From SINPE Móvil', ref && `Ref. ${ref}`, memo && `“${memo}”`].filter(Boolean).join(' · '), createdAt: now, updatedAt: now,
  };
  const options: SinpeOption[] = [];

  // 1. Someone paying back money you lent.
  const rec = lentAccount(ctx.accounts);
  if (rec) {
    for (const l of ctx.lendings) {
      if (l.status !== 'open' || l.currency !== a.currency) continue;
      const s = lendingStatus(l, ctx.transactions, rec.id, ctx.today);
      if (s.owed <= 0) continue;
      const named = hasWord(memo, firstName(l.person)) || hasWord(memo, l.person);
      const about = !!l.description && fold(l.description).split(/\s+/).some((w) => w.length > 3 && hasWord(memo, w));
      // Evidence only: their name in the memo, the exact amount they owe, what it was for. Being less than
      // what they owe proves nothing (most amounts are), more than they owe counts against.
      const score = (named ? 2 : 0) + (a.amount === s.owed ? 2 : a.amount > s.owed ? -1 : 0) + (about ? 1 : 0);
      options.push({
        id: `lend:${l.id}`, score,
        label: `${l.person} paid back${l.description ? ` (${l.description})` : ''}: owes ${formatMoney(s.owed, a.currency === 'USD' ? 'USD' : 'CRC')}`,
        tx: { ...base, kind: 'transfer', from: { accountId: rec.id }, to: { accountId: account.id }, lendingId: l.id, tags: ['lending', 'bank-alert', 'sinpe'], description: `${l.person} paid back` } as Transaction,
      });
    }
  }
  // 2. Someone you owe giving you money (it raises what you owe them, never income).
  for (const d of ctx.debts) {
    if (!isPersonDebt(d) || d.status === 'paid' || d.currency !== a.currency) continue;
    const name = personName(d);
    const named = hasWord(memo, firstName(name)) || hasWord(memo, name);
    const owed = Math.max(0, debtStatus(d, ctx.transactions).balance);
    options.push({
      id: `debt:${d.id}`, score: named ? 2 : 0,
      label: `${name} gave me money: I owe ${formatMoney(owed + a.amount, a.currency === 'USD' ? 'USD' : 'CRC')} after`,
      tx: { ...base, kind: 'debt_draw', to: { accountId: account.id }, debtId: d.id, tags: ['bank-alert', 'sinpe'], description: `From ${name}` } as Transaction,
    });
  }
  // 3. Income, in the category your history suggests for this memo.
  const incomeCats = ctx.categories.filter((c) => !c.archived && c.group === 'Income');
  const guess = memo ? guessCategory(ctx.transactions, memo, 'income') : null;
  for (const c of incomeCats) {
    options.push({
      id: `income:${c.id}`, score: guess?.categoryId === c.id ? 1.5 : 0.1,
      label: `Income: ${c.name}`,
      tx: { ...base, kind: 'income', to: { accountId: account.id }, categoryId: c.id, tags: ['bank-alert', 'sinpe'], description: memo || 'SINPE Móvil' } as Transaction,
    });
  }
  if (!options.length) return { action: 'review', why: 'Add an income category (or a person in Money I lent) to file it.' };

  options.sort((x, y) => y.score - x.score);
  const [best, second] = options;
  // Certain: the memo names one person who owes you exactly this, and nothing else comes close.
  if (best!.score >= 4 && (!second || second.score < 4)) return { action: 'log', tx: best!.tx, account, why: best!.label.split(':')[0]! };
  const why = !memo ? 'No memo, so it’s your call: who sent it?' : best!.score >= 2 ? `“${memo}”: probably ${best!.label.split(':')[0]}.` : `“${memo}”: what was it?`;
  return { action: 'choose', account, options, suggested: best!.score >= 1.5 ? best!.id : undefined, why };
}
