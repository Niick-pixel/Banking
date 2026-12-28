/**
 * Paste a bank or SINPE Móvil alert into Add a movement (v0.62).
 *
 * The text is whatever you copied: a phone notification, an SMS, or the body of a bank's email. Costa Rican
 * banks word them in a few ways ("Compra por ₡12.345,00 en COMERCIO…", "Transacción aprobada… $12.34",
 * "SINPE Móvil: NOMBRE le transfirió ₡5.000…", BAC's "Comercio: | Monto: | Fecha:" table), so this reads the
 * pieces one by one instead of matching one bank's template:
 *
 *   1. `parseAlertText` finds the amount and currency, the date and time, the place (or, for SINPE Móvil, the
 *      person and the memo), the card's last 4 digits, and the kind (spent, money in, refund, cash withdrawal).
 *      It says what it found, what it didn't, and how sure it is. No amount: nothing is returned.
 *   2. `planPaste` turns that into what Add a movement should show: the account (by the card's last 4 digits,
 *      or your SINPE Móvil account), a category from your own history, and any movement that looks like the
 *      same one already logged. It never saves anything: you check the form and press Save.
 *
 * Both are pure: no clock (today is passed in), no storage.
 */
import { guessCategory } from '../coach/autocat';
import { addDays } from '../lib/dates';
import { accountForCard, merchantName } from './bankalerts';
import { cardFor } from './household';
import { isSinpeTp, sinpeAccount, transportCategory } from './sinpe';
import { fold } from './userRules';
import type { Account, Category, Transaction } from './schemas';

export type AlertKind = 'expense' | 'income' | 'refund' | 'withdrawal';
export type AlertPattern = 'bac-email' | 'sinpe-in' | 'sinpe-out' | 'card' | 'deposit' | 'unknown';

export interface ParsedAlert {
  pattern: AlertPattern;
  /** "BAC", "BCR", "Banco Nacional", "Promerica", "Davivienda"… when the text names it. */
  bank: string;
  kind: AlertKind;
  /** Minor units (céntimos or cents). */
  amount: number;
  currency: 'CRC' | 'USD';
  /** ISO date, or '' when the text has none. */
  date: string;
  /** "14:32", or ''. */
  time: string;
  /** The place, as written ("DLC* COMIDA EJEMPLO"). */
  merchant: string;
  /** SINPE Móvil: who sent it or who it went to, as written. */
  person: string;
  memo: string;
  last4: string;
  reference: string;
  authorization: string;
  /** What was read, and what the alert didn't say ("date", "place", "card", "who"). */
  found: string[];
  missing: string[];
  /** 0–1: how much of a usual alert was there. */
  confidence: number;
}

// ── Pieces ──────────────────────────────────────────────────────────────────

const ENTITIES: Record<string, string> = { amp: '&', nbsp: ' ', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', quot: '"', apos: "'", lt: '<', gt: '>' };

/** Plain text from a pasted email (HTML or a copied table): cells become line breaks, entities letters. */
function clean(raw: string): string {
  let s = raw.replace(/\r/g, '');
  if (/<[a-z][^>]*>/i.test(s)) s = s.replace(/<(br|\/p|\/tr|\/div|\/td|\/li)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ');
  s = s.replace(/&(#\d+|[a-z]+);/gi, (m, e: string) => (e.startsWith('#') ? String.fromCharCode(Number(e.slice(1))) : ENTITIES[e] ?? m));
  return s.replace(/\u00a0/g, ' ').replace(/\s*\|\s*/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
}

/** "12.345,67", "12,345.67", "12.345", "5000", "12.5" → minor units. The last separator followed by one or two
 *  digits is the decimal mark; a lone separator followed by three digits groups thousands. */
export function parseNumber(raw: string): number | null {
  const s = raw.trim();
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const dot = s.lastIndexOf('.'), comma = s.lastIndexOf(',');
  let int = s, frac = '';
  if (dot >= 0 && comma >= 0) {
    const at = Math.max(dot, comma);
    int = s.slice(0, at); frac = s.slice(at + 1);
    if (int.includes(s[at]!)) return null; // "1.234.56,7"-style nonsense: the decimal mark appears twice
  } else if (dot >= 0 || comma >= 0) {
    const sep = dot >= 0 ? '.' : ',';
    const at = s.lastIndexOf(sep);
    const after = s.length - at - 1;
    if (s.split(sep).length === 2 && after >= 1 && after <= 2) { int = s.slice(0, at); frac = s.slice(at + 1); }
    else if (after !== 3) return null;
  }
  if (!/^\d+$/.test(frac || '0') || frac.length > 2) return null;
  const digits = int.replace(/[.,]/g, '');
  if (!/^\d+$/.test(digits)) return null;
  const value = Number(digits) * 100 + Number((frac || '0').padEnd(2, '0'));
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

const NUM = String.raw`\d[\d.,]*\d|\d`;
const CUR_BEFORE = String.raw`₡|¢|CRC|COL|US\s?\$|USD|\$|dólares|dolares`;
const CUR_AFTER = String.raw`colones|CRC|USD|dólares|dolares|d[oó]lares`;
const isUsd = (c: string) => /\$|usd|d[oó]lar/i.test(c);
const NOT_THE_AMOUNT = /(saldo|disponible|l[ií]mite|balance|available|cr[eé]dito disponible)[^\d₡¢$]{0,24}$/i;

interface Money { amount: number; currency: 'CRC' | 'USD'; start: number; end: number }

/** The movement's amount: the first money in the text that isn't a balance or a limit. */
function findMoney(flat: string): Money | null {
  const hits: Money[] = [];
  const re = new RegExp(String.raw`(?:(${CUR_BEFORE})\s?(${NUM}))|(?:(${NUM})\s?(${CUR_AFTER})\b)`, 'giu');
  for (const m of flat.matchAll(re)) {
    const cur = m[1] ?? m[4] ?? '';
    const amount = parseNumber(m[2] ?? m[3] ?? '');
    if (!amount) continue;
    if (NOT_THE_AMOUNT.test(flat.slice(Math.max(0, m.index! - 40), m.index!))) continue;
    hits.push({ amount, currency: isUsd(cur) ? 'USD' : 'CRC', start: m.index!, end: m.index! + m[0].length });
  }
  if (hits.length) return hits[0]!;
  // No ₡ or $ at all: "Monto: 12.500,00", "por 5000".
  const bare = new RegExp(String.raw`\b(?:monto|importe|total|por(?:\s+un\s+monto)?(?:\s+de)?)\s*:?\s*(${NUM})`, 'iu').exec(flat);
  const amount = bare ? parseNumber(bare[1]!) : null;
  return bare && amount ? { amount, currency: 'CRC', start: bare.index, end: bare.index + bare[0].length } : null;
}

const MONTHS: Record<string, number> = { ene: 1, jan: 1, feb: 2, mar: 3, abr: 4, apr: 4, may: 5, jun: 6, jul: 7, ago: 8, aug: 8, sep: 9, set: 9, oct: 10, nov: 11, dic: 12, dec: 12 };
const monthOf = (w: string) => MONTHS[fold(w).slice(0, 3)];
const pad = (n: number) => String(n).padStart(2, '0');
function isoOf(y: number, m: number, d: number): string {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return '';
  const iso = `${y}-${pad(m)}-${pad(d)}`;
  return new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) === iso ? iso : '';
}

/** The date of the movement: 24/12/2026, 2026-12-24, "Dic 24, 2026", "24 de diciembre de 2026", "24-DIC-26",
 *  "24/12" (this year), "hoy" / "ayer". */
export function findDate(flat: string, today: string): string {
  let m = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/.exec(flat);
  if (m) return isoOf(+m[1]!, +m[2]!, +m[3]!);
  m = /(?<![\d.,])(\d{1,2})([/-])(\d{1,2})\2(\d{4}|\d{2})(?![\d.,]\d)/.exec(flat) ?? /(?<![\d.,])(\d{1,2})(\.)(\d{1,2})\.(\d{4})\b/.exec(flat);
  if (m) { const d = isoOf(+m[4]!, +m[3]!, +m[1]!); if (d) return d; }
  for (const x of flat.matchAll(/\b(\p{L}{3,10})\.?\s+(\d{1,2}),?\s+(\d{4})\b/gu)) {
    const mo = monthOf(x[1]!);
    if (mo) { const d = isoOf(+x[3]!, mo, +x[2]!); if (d) return d; }
  }
  for (const x of flat.matchAll(/\b(\d{1,2})(?:\s+de)?[\s/-]+(\p{L}{3,10})\.?(?:\s+del?)?[\s/-]+(\d{4}|\d{2})\b/gu)) {
    const mo = monthOf(x[2]!);
    if (mo) { const d = isoOf(+x[3]!, mo, +x[1]!); if (d) return d; }
  }
  m = /(?<![\d.,/])(\d{1,2})\/(\d{1,2})(?![\d/])/.exec(flat);
  if (m) {
    const y = +today.slice(0, 4);
    const d = isoOf(y, +m[2]!, +m[1]!);
    if (d) return d > addDays(today, 1) ? isoOf(y - 1, +m[2]!, +m[1]!) : d;
  }
  if (/\bhoy\b|\btoday\b/i.test(flat)) return today;
  if (/\bayer\b|\byesterday\b/i.test(flat)) return addDays(today, -1);
  return '';
}

/** "14:32", "9:05 p. m." → "21:05". */
export function findTime(flat: string): string {
  const m = /(?<![\d:])(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*([ap])\.?\s?m\b\.?)?/iu.exec(flat);
  if (!m) return '';
  let h = +m[1]!;
  const min = +m[2]!;
  const ap = m[3]?.toLowerCase();
  if (ap === 'p' && h < 12) h += 12;
  if (ap === 'a' && h === 12) h = 0;
  return h < 24 && min < 60 ? `${pad(h)}:${pad(min)}` : '';
}

function findLast4(flat: string): string {
  const pats = [
    /[*•xX·#]{2,}\s?-?(\d{4})\b/u,
    /(?:terminad[ao]|terminaci[oó]n|finalizad[ao]|que termina|termina|ending)\s+(?:en\s+|in\s+)?(\d{4})\b/iu,
    /\b(?:tarjeta|card|cuenta)\s+(?:(?!de\b|del\b|por\b)\p{L}+\s+){0,3}(?:#|No\.?\s?|n[uú]mero\s+)?(\d{4})\b(?![/.,:-]\d)/iu,
  ];
  for (const p of pats) { const m = p.exec(flat); if (m) return m[1]!; }
  return '';
}

const BANKS: [string, RegExp][] = [
  ['BAC', /\bBAC\b|credomatic/i],
  ['BCR', /\bBCR\b|banco de costa rica/i],
  ['Banco Nacional', /\bBNCR\b|\bBN\b|banco nacional/i],
  ['Promerica', /promerica/i],
  ['Davivienda', /davivienda/i],
  ['Scotiabank', /scotiabank/i],
  ['Lafise', /lafise/i],
  ['Banco Popular', /banco popular|\bBP\b/i],
];
/** Bank names as they appear in an account's name or institution ("Banco Nacional" is also "BN"). */
const bankAliases: Record<string, string[]> = { BAC: ['bac', 'credomatic'], BCR: ['bcr', 'banco de costa rica'], 'Banco Nacional': ['banco nacional', 'bncr', 'bn'], Promerica: ['promerica'], Davivienda: ['davivienda'], Scotiabank: ['scotiabank'], Lafise: ['lafise'], 'Banco Popular': ['banco popular', 'popular'] };

/** Text after a label like "Comercio:" up to the end of its line or cell. */
function field(text: string, labels: string): string {
  const m = new RegExp(String.raw`(?:^|\n|\s)(?:${labels})\s*:\s*\n?\s*([^\n]+)`, 'iu').exec(text);
  return m ? m[1]!.trim() : '';
}

const STOP = String.raw`(?=\s+(?:el|on|con|a\s+las|fecha|aut\p{L}*|ref\p{L}*|por|tarjeta|saldo|hoy|ayer|monto|cuenta|aprobad\p{L}*|realizad\p{L}*)\b|[.;,]\s|[.;,]?\s*\n|[.;]?$|\s+\d{1,2}[/-]\d)`;
const NOT_A_PLACE = /^(l[ií]nea|linea|su\s|la\s|el\s|un\s|una\s|cuenta|tarjeta|colones|d[oó]lares|\d)/iu;
const tidy = (s: string) => s.replace(/^[\s"'“”:,-]+|[\s"'“”:,.-]+$/g, '').replace(/\s+/g, ' ').slice(0, 60);

function findMerchant(text: string, flat: string, money: Money | null): string {
  const labelled = field(text, 'Comercio|Establecimiento|Merchant|Lugar|Negocio');
  if (labelled) return tidy(labelled);
  const after = money ? flat.slice(money.end) : '';
  const tries = [
    new RegExp(String.raw`^\s*(?:colones|d[oó]lares)?\s*,?\s*(?:en|at)\s+(?:el\s+)?(?:comercio\s+|establecimiento\s+)?(.+?)${STOP}`, 'iu').exec(after),
    new RegExp(String.raw`\b(?:compra|transacci[oó]n|cargo|consumo|pago|purchase)\s+(?:\p{L}+\s+){0,2}?(?:en|at)\s+(?:el\s+)?(?:comercio\s+)?(.+?)\s+(?:por|de|monto|for)\b`, 'iu').exec(flat),
    new RegExp(String.raw`\b(?:en|at)\s+(?:el\s+)?(?:comercio\s+|establecimiento\s+)(.+?)${STOP}`, 'iu').exec(flat),
  ];
  for (const m of tries) {
    const v = m ? tidy(m[1]!) : '';
    if (v && !NOT_A_PLACE.test(v) && !/[₡¢$]/.test(v)) return v;
  }
  if (/sinpe[\s-]*tp/i.test(flat)) return 'SINPE TP';
  return '';
}

const NAME = String.raw`\p{Lu}[\p{L}.'-]*(?:\s+\p{Lu}[\p{L}.'-]*){0,4}`;
function findPerson(flat: string, dir: 'in' | 'out'): string {
  const labelled = new RegExp(String.raw`(?:${dir === 'in' ? 'remitente|origen|ordenante|enviado por|de parte de' : 'destinatario|beneficiario|enviado a'})\s*:?\s*(${NAME})`, 'u').exec(flat)
    ?? new RegExp(String.raw`(?:${dir === 'in' ? 'Remitente|Origen|Ordenante' : 'Destinatario|Beneficiario'})\s*:?\s*(${NAME})`, 'iu').exec(flat);
  if (labelled) return tidy(labelled[1]!);
  const pats = dir === 'in'
    ? [new RegExp(String.raw`(${NAME})\s+(?:le|te)\s+(?:ha\s+)?(?:transfiri|transferido|envi|deposit)`, 'u'), new RegExp(String.raw`\bde\s+(${NAME})`, 'u')]
    : [new RegExp(String.raw`\ba\s+(?:favor\s+de\s+|nombre\s+de\s+)?(${NAME})`, 'u'), new RegExp(String.raw`\bpara\s+(${NAME})`, 'u')];
  for (const p of pats) {
    const m = p.exec(flat);
    const v = m ? tidy(m[1]!) : '';
    if (v && !/^(SINPE|BAC|BCR|BN|Banco|Usted|Su|Sus|Estimado|Hola|Colones|CRC|USD)\b/iu.test(v)) return v;
  }
  return '';
}

function findMemo(flat: string): string {
  const m = /(?:por concepto(?:\s+de)?|concepto|detalle|descripci[oó]n|motivo|asunto)\s*:?\s*(.+?)(?=,?\s+la cual|\.\s|\s+(?:ref\p{L}*|el\s+\d|a las|fecha|n[uú]mero de)\b|$)/iu.exec(flat);
  const v = m ? tidy(m[1]!) : '';
  return /^(de\s+)?(transferencia|sinpe)/i.test(v) ? '' : v;
}

const firstMatch = (flat: string, re: RegExp) => re.exec(flat)?.[1] ?? '';

// ── The parser ──────────────────────────────────────────────────────────────

/** Read a pasted alert. `today` (ISO) dates "hoy", "ayer" and "24/12". Nothing that looks like an amount → null. */
export function parseAlertText(raw: string, today: string): ParsedAlert | null {
  const text = clean(raw);
  const flat = text.replace(/\s+/g, ' ');
  if (!flat) return null;
  const money = findMoney(flat);
  if (!money) return null;

  const sinpe = /sinpe\s*m[oó]vil|\bsinpe\b(?![\s-]*tp)|\btransferencia\s+sinpe/iu.test(flat) && !/sinpe[\s-]*tp/i.test(flat);
  let dir: 'in' | 'out' | '' = '';
  if (sinpe) {
    if (/\b(?:le|te)\s+(?:ha\s+)?(?:transfiri[oó]|transferido|envi[oó]|enviado|deposit[oó])/iu.test(flat)) dir = 'in';
    else if (/\b(?:usted\s+(?:ha\s+)?(?:transfiri[oó]|transferido|envi[oó]|enviado)|enviaste|transferiste|has enviado|ha enviado|realiz[oó] una transferencia|envi[oó] una transferencia|transferencia\s+(?:enviada|realizada)|pago\s+sinpe|sinpe\s+m[oó]vil\s+enviado)/iu.test(flat)) dir = 'out';
    else if (/recib|acredit|a su favor|entrante|sinpe\s+m[oó]vil\s+recibido/iu.test(flat)) dir = 'in';
  }
  const pattern: AlertPattern = sinpe ? (dir === 'out' ? 'sinpe-out' : 'sinpe-in')
    : /comercio\s*:/i.test(text) && /monto\s*:/i.test(text) ? 'bac-email'
    : /dep[oó]sito|abono|acreditaci[oó]n|salario|planilla|transferencia recibida|ha recibido|recibiste/iu.test(flat) && !/compra|consumo|cargo/iu.test(flat) ? 'deposit'
    : /compra|transacci[oó]n|cargo|consumo|pago|d[eé]bito|purchase|retiro|devoluci[oó]n/iu.test(flat) || findLast4(flat) ? 'card' : 'unknown';

  const kind: AlertKind = pattern === 'sinpe-in' || pattern === 'deposit' ? 'income' : pattern === 'sinpe-out' ? 'expense'
    : /devoluci[oó]n|reversi[oó]n|reverso|anulaci[oó]n|reintegro|reembolso|refund/iu.test(flat) ? 'refund'
    : /\bretiro\b|withdrawal|cajero|\batm\b/iu.test(flat) ? 'withdrawal' : 'expense';

  const date = findDate(flat, today);
  const time = findTime(flat);
  const last4 = sinpe ? '' : findLast4(flat);
  const person = sinpe ? findPerson(flat, dir || 'in') : '';
  const memo = sinpe ? findMemo(flat) : '';
  const merchant = sinpe ? '' : findMerchant(text, flat, money);
  const bank = BANKS.find(([, re]) => re.test(flat))?.[0] ?? '';
  const reference = firstMatch(flat, /(?:referencia|ref\.?|comprobante|documento)\s*(?:n[uú]mero|no\.?|#)?\s*(?:de\s+)?:?\s*#?\s*(\d[\d-]{3,})/iu);
  const authorization = firstMatch(flat, /(?:autorizaci[oó]n|aut\.?|c[oó]digo de autorizaci[oó]n)\s*(?:n[uú]mero|no\.?|#)?\s*:?\s*(\d{4,})/iu);

  const found = ['amount', date && 'date', time && 'time', (merchant || person || memo) && (sinpe ? 'who' : 'place'), last4 && 'card', sinpe && 'sinpe', bank && 'bank'].filter(Boolean) as string[];
  const missing = [!date && 'date', sinpe ? !person && !memo && 'who' : kind !== 'withdrawal' && !merchant && 'place', !sinpe && !last4 && 'card'].filter(Boolean) as string[];
  const confidence = Math.min(1, 0.45 + (date ? 0.15 : 0) + (merchant || person || memo ? 0.2 : 0) + (last4 || sinpe ? 0.1 : 0) + (pattern !== 'unknown' && (!sinpe || dir) ? 0.1 : 0));
  return { pattern, bank, kind, amount: money.amount, currency: money.currency, date, time, merchant, person, memo, last4, reference, authorization, found, missing, confidence: Math.round(confidence * 100) / 100 };
}

// ── Into the form ───────────────────────────────────────────────────────────

/** What Add a movement should show. Only fields that were found are set; the person still checks and saves. */
export interface PasteFill {
  formKind: 'expense' | 'income' | 'refund' | 'transfer';
  amount: number;
  currency: 'CRC' | 'USD';
  date: string;
  description: string;
  /** The account it came from (spent, refund, withdrawal) or landed in (money in). */
  accountId?: string;
  /** A cash withdrawal: your cash account, when you have exactly one. */
  toAccountId?: string;
  categoryId?: string;
  notes: string;
  found: string[];
  missing: string[];
  confidence: number;
  /** A movement that looks like this one, already logged (same amount, a day either side). */
  duplicate?: Transaction;
  alert: ParsedAlert;
  /** Household: the card used, and who holds it (an extension card is its holder's). */
  cardLast4?: string;
  holder?: 'mine' | 'hers' | 'shared';
}

export interface PasteContext { accounts: Account[]; categories: Category[]; transactions: Transaction[]; today: string }

const SPEND_GROUPS = ['Fixed', 'Living', 'Discretionary', 'Debt Service'];

/** The account an alert from this bank most likely is: the one spending account that names it. */
function accountForBank(accounts: Account[], bank: string, currency: string): Account | undefined {
  const names = bankAliases[bank];
  if (!names) return undefined;
  const live = accounts.filter((a) => !a.archived && ['checking', 'credit_card', 'cash'].includes(a.type)
    && names.some((n) => new RegExp(String.raw`(^|[^a-z])${n}($|[^a-z])`).test(fold(`${a.institution} ${a.name}`))));
  const same = live.filter((a) => a.currency === currency);
  return same.length === 1 ? same[0] : live.length === 1 ? live[0] : undefined;
}

export function planPaste(p: ParsedAlert, ctx: PasteContext): PasteFill {
  const live = ctx.accounts.filter((a) => !a.archived);
  const sinpe = p.pattern === 'sinpe-in' || p.pattern === 'sinpe-out';
  const formKind: PasteFill['formKind'] = p.kind === 'withdrawal' ? 'transfer' : p.kind;
  const who = p.person ? merchantName(p.person) : '';
  const description = p.pattern === 'sinpe-in' ? (p.memo || (who ? `From ${who}` : 'SINPE Móvil'))
    : p.pattern === 'sinpe-out' ? (p.memo || (who ? `To ${who}` : 'SINPE Móvil'))
    : p.merchant ? merchantName(p.merchant) : p.kind === 'withdrawal' ? 'Cash withdrawal' : '';

  const account = p.last4 ? accountForCard(live, p.last4, p.currency) ?? live.find((a) => a.name.includes(p.last4))
    : sinpe ? sinpeAccount(live, p.currency)
    : p.bank ? accountForBank(live, p.bank, p.currency) : undefined;
  const cash = live.filter((a) => a.type === 'cash');
  const toAccountId = p.kind === 'withdrawal' && cash.length === 1 ? cash[0]!.id : undefined;

  // A refund is learned from the place's spending, so its category is the purchase's.
  const txKind: Transaction['kind'] = formKind === 'income' ? 'income' : 'expense';
  const groups = formKind === 'income' ? ['Income'] : formKind === 'refund' ? ['Fixed', 'Living', 'Discretionary'] : SPEND_GROUPS;
  const usable = (id?: string) => !!id && ctx.categories.some((c) => c.id === id && !c.archived && groups.includes(c.group));
  let categoryId: string | undefined;
  if (formKind !== 'transfer' && description) {
    const g = guessCategory(ctx.transactions, description, txKind) ?? (p.merchant ? guessCategory(ctx.transactions, p.merchant, txKind) : null);
    if (usable(g?.categoryId)) categoryId = g!.categoryId;
    else if (isSinpeTp(p.merchant)) categoryId = transportCategory(ctx.categories)?.id;
  }

  const date = p.date || ctx.today;
  const lo = addDays(date, -1), hi = addDays(date, 1);
  const duplicate = ctx.transactions.find((t) => t.kind !== 'adjustment' && t.date >= lo && t.date <= hi
    && (p.currency === 'USD' ? t.fx?.amount === p.amount || (t.currency === 'USD' && t.amount === p.amount) : t.currency === 'CRC' && !t.fx && t.amount === p.amount));

  const notes = ['From a pasted alert', p.bank, p.time && `at ${p.time}`, sinpe && who && (p.pattern === 'sinpe-in' ? `from ${who}` : `to ${who}`),
    p.authorization && `Aut. ${p.authorization}`, p.reference && `Ref. ${p.reference}`].filter(Boolean).join(' · ');
  const missing = [...p.missing.filter((m) => m !== 'card'), !account && 'account', formKind !== 'transfer' && !categoryId && 'category'].filter(Boolean) as string[];
  const confidence = Math.round(Math.min(1, p.confidence * 0.85 + (account ? 0.1 : 0) + (categoryId ? 0.05 : 0)) * 100) / 100;
  const card = p.last4 ? cardFor(live, p.last4, p.currency) : undefined;
  return { formKind, amount: p.amount, currency: p.currency, date, description, accountId: account?.id, toAccountId, categoryId, notes, found: p.found, missing, confidence, duplicate, alert: p,
    ...(card && /^\d{4}$/.test(p.last4) ? { cardLast4: p.last4, holder: card.holder } : {}) };
}

/** "BAC card alert", "SINPE Móvil money in"… for the line under the form. */
export function patternLabel(p: ParsedAlert): string {
  const bank = p.bank ? `${p.bank} ` : '';
  switch (p.pattern) {
    case 'sinpe-in': return 'SINPE Móvil money in';
    case 'sinpe-out': return 'SINPE Móvil sent';
    case 'bac-email': return 'BAC email alert';
    case 'deposit': return `${bank}deposit alert`;
    case 'card': return `${bank}${p.kind === 'refund' ? 'refund' : p.kind === 'withdrawal' ? 'cash withdrawal' : 'card'} alert`;
    default: return `${bank}alert`;
  }
}
