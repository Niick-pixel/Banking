/**
 * Turning a BAC email alert into a movement.
 *
 * For each alert: find the account by the card's last 4 digits, check you haven't already logged it by
 * hand (same account, same amount, within two days), and pick the category from your own history.
 * When all three are clear the movement is logged for you; otherwise it waits for one tap.
 */
import type { Account, Category, Debt, Lending, Transaction } from './schemas';
import { guessCategory } from '../coach/autocat';
import { addDays } from '../lib/dates';
import { cardFor } from './household';
import { FARE_DESCRIPTION, isSinpeMovil, isSinpeTp, planSinpeIn, sinpeAccount, SINPE_IN, transportCategory, type SinpeOption } from './sinpe';

export interface BankAlert {
  id: string; merchant: string; place: string; at: string; brand: string; last4: string;
  authorization: string; reference: string; kind: string; currency: 'CRC' | 'USD' | string; amount: number; subject: string;
  status?: 'new' | 'logged' | 'duplicate' | 'dismissed'; txId?: string | null;
}

export type AlertPlan =
  | { action: 'log'; tx: Transaction; account: Account; categoryId: string; why: string }
  | { action: 'duplicate'; existing: Transaction; why: string }
  | { action: 'review'; account?: Account; categoryId?: string; why: string; draft?: Transaction }
  /** SINPE Móvil money in: one tap on the likeliest of a few answers (repayment, money from someone you owe, income). */
  | { action: 'choose'; account: Account; options: SinpeOption[]; suggested?: string; why: string };

/** What the planner needs besides accounts, movements and categories (SINPE Móvil matching). */
export interface AlertExtras { lendings?: Lending[]; debts?: Debt[]; today?: string }

/** "DLC* COMIDA EJEMPLO" → "Comida Ejemplo"; "TIENDA DE PRUEBA" → "Tienda De Prueba"; "SINPE TP" → "Bus / train fare". */
export function merchantName(raw: string): string {
  if (isSinpeTp(raw)) return FARE_DESCRIPTION;
  const cleaned = raw.replace(/^[A-Z]{2,4}\*\s*/, '').replace(/\s+/g, ' ').trim();
  return cleaned.toLowerCase().replace(/(^|[\s\-/&.])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
}

const KIND: Record<string, 'expense' | 'refund' | 'withdrawal'> = {
  COMPRA: 'expense', 'COMPRA EN LINEA': 'expense', 'COMPRA INTERNACIONAL': 'expense', CARGO: 'expense', 'PAGO DE SERVICIOS': 'expense',
  DEVOLUCION: 'refund', 'DEVOLUCIÓN': 'refund', REVERSION: 'refund', 'REVERSIÓN': 'refund', ANULACION: 'refund', 'ANULACIÓN': 'refund',
  RETIRO: 'withdrawal', 'RETIRO DE EFECTIVO': 'withdrawal', 'RETIRO ATM': 'withdrawal',
};

/** The account a card number belongs to (same currency first: BAC cards often have a ₡ and a $ side). */
export function accountForCard(accounts: Account[], last4: string, currency: string): Account | undefined {
  // Your own card first, then an extension card on someone's card (v0.63, Household).
  return cardFor(accounts, last4, currency)?.account;
}

export function planAlert(alert: BankAlert, accounts: Account[], txs: Transaction[], categories: Category[], now = Date.now(), extras: AlertExtras = {}): AlertPlan {
  const date = alert.at.slice(0, 10);
  if (isSinpeMovil(alert)) {
    if (alert.kind === SINPE_IN) {
      const p = planSinpeIn(alert, { accounts, transactions: txs, categories, lendings: extras.lendings ?? [], debts: extras.debts ?? [], today: extras.today ?? date, now });
      return p.action === 'log' ? { action: 'log', tx: p.tx, account: p.account, categoryId: 'categoryId' in p.tx ? p.tx.categoryId ?? '' : '', why: p.why } : p;
    }
    const acc = sinpeAccount(accounts, alert.currency);
    return { action: 'review', account: acc, why: `Sent by SINPE Móvil${alert.merchant ? ` (“${alert.merchant}”)` : ''}: log who it went to.` };
  }
  const kind = KIND[alert.kind.trim().toUpperCase()] ?? (alert.kind ? undefined : 'expense');
  const account = alert.last4 ? accountForCard(accounts, alert.last4, alert.currency) : undefined;
  const name = merchantName(alert.merchant);
  if (!account) return { action: 'review', why: alert.last4 ? `Which account is ${alert.brand} ••${alert.last4}?` : 'No card number in the email.' };

  // Already logged by hand? Same account, same amount, within two days either side.
  const lo = addDays(date, -2), hi = addDays(date, 2);
  const existing = txs.find((t) => t.kind !== 'adjustment' && t.amount === alert.amount && t.currency === alert.currency && t.date >= lo && t.date <= hi
    && ((t.kind === 'expense' && t.from.accountId === account.id) || (t.kind === 'transfer' && t.from.accountId === account.id) || (t.kind === 'income' && t.to.accountId === account.id))
    && !t.tags.includes('bank-alert'));
  if (existing) return { action: 'duplicate', existing, why: `You already logged “${existing.description}” on ${existing.date}.` };

  if (kind !== 'expense') return { action: 'review', account, why: kind === 'refund' ? 'A refund: check which purchase it returns.' : kind === 'withdrawal' ? 'Cash taken out: confirm where it went.' : `“${alert.kind}”: check what this was.` };
  if (account.currency !== alert.currency) return { action: 'review', account, why: `Charged in ${alert.currency} on a ${account.currency} account: confirm the amount.` };

  const guess = guessCategory(txs, name, 'expense') ?? guessCategory(txs, alert.merchant, 'expense');
  const validGuess = guess && categories.some((c) => c.id === guess.categoryId && !c.archived) ? guess : null;
  // The first bus or train fare: suggest a transport category until your own choice teaches the guess.
  const fare = !validGuess && isSinpeTp(alert.merchant) ? transportCategory(categories) : undefined;
  const notes = [isSinpeTp(alert.merchant) ? 'From BAC alert (SINPE-TP fare)' : 'From BAC alert', alert.authorization && `Aut. ${alert.authorization}`, alert.reference && `Ref. ${alert.reference}`, alert.place].filter(Boolean).join(' · ');
  const draft = {
    id: `bac-${alert.id.replace(/[^\w-]/g, '-')}`.slice(0, 64), kind: 'expense', date, dateEstimated: false, description: name, currency: alert.currency,
    amount: alert.amount, from: { accountId: account.id }, categoryId: validGuess?.categoryId ?? '', tags: ['bank-alert'],
    notes, createdAt: now, updatedAt: now,
    // The card used: an extension card's purchases belong to its holder (Household).
    ...(alert.last4 && /^\d{4}$/.test(alert.last4) ? { cardLast4: alert.last4 } : {}),
  } as unknown as Transaction;
  if (fare) return { action: 'review', account, categoryId: fare.id, draft: { ...draft, categoryId: fare.id } as Transaction, why: `A bus or train fare (SINPE-TP): ${fare.name}?` };
  if (!validGuess) return { action: 'review', account, draft, why: isSinpeTp(alert.merchant) ? 'A bus or train fare (SINPE-TP): pick its category once.' : 'New place: pick a category once and it’ll be automatic next time.' };
  if (validGuess.mode !== 'auto') return { action: 'review', account, categoryId: validGuess.categoryId, draft, why: `Probably ${categories.find((c) => c.id === validGuess.categoryId)?.name} (${Math.round(validGuess.confidence * 100)}% sure).` };
  return { action: 'log', tx: draft, account, categoryId: validGuess.categoryId, why: `Logged on ${account.name} as ${categories.find((c) => c.id === validGuess.categoryId)?.name}.` };
}
