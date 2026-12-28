/**
 * Card statement PDF import (v0.63). The PDF's text is read in the browser (src/import/pdftext.ts) and
 * laid out as lines of text with the columns kept in place (`layoutLines`). Everything here is pure:
 * text lines in, statement rows out (`parseCardStatement`), then each row is sorted against what you
 * already logged (`sortStatement`): already in the app, new, or worth a look, plus what the app has that
 * the statement doesn't.
 *
 * Built for BAC Credomatic's card statements (dates like 05/12/2026 or 05-DIC-26, colones and dollar
 * columns, extension cards listed under their own last 4 digits) and the plainer layouts of the other
 * Costa Rican banks (one amount column, or Debits / Credits columns, 1,234.56 or 1.234,56).
 */
import type { Account, Transaction } from './schemas';
import { legs } from './ledger';
import { fold } from './userRules';
import { cardFor } from './household';
import { parseDate, planRows, type PlannedRow, type StatementRow } from '../import/statement';
import { merchantTokens } from '../coach/rules/r04-impulse-cluster';

export type Cur = 'CRC' | 'USD';

// ── Text layout ─────────────────────────────────────────────────────────────
/** One run of text on a PDF page: its words and where it starts (PDF points, y grows upward). */
export interface TextItem { str: string; x: number; y: number; w: number; page?: number }

/**
 * Lines of text with the columns kept in place: items on the same baseline are joined left to right,
 * each starting at the character column its x position gives. So a dollar amount stays under the
 * "Dólares" heading even when the colones column is empty on that line.
 */
export function layoutLines(items: TextItem[], charW?: number): string[] {
  const live = items.filter((i) => i.str.trim());
  // One character column ≈ the typical width of a letter in this file.
  const widths = live.filter((i) => i.w > 0 && i.str.length >= 3).map((i) => i.w / i.str.length).sort((a, b) => a - b);
  charW ??= Math.max(2.5, Math.min(8, widths[Math.floor(widths.length / 2)] ?? 4.5));
  const pages = [...new Set(live.map((i) => i.page ?? 1))].sort((a, b) => a - b);
  const out: string[] = [];
  for (const p of pages) {
    const rows: { y: number; items: TextItem[] }[] = [];
    for (const it of live.filter((i) => (i.page ?? 1) === p).sort((a, b) => b.y - a.y)) {
      const row = rows.find((r) => Math.abs(r.y - it.y) <= 2.5);
      if (row) row.items.push(it); else rows.push({ y: it.y, items: [it] });
    }
    for (const r of rows) {
      let line = '';
      for (const it of r.items.sort((a, b) => a.x - b.x)) {
        const col = Math.round(it.x / charW);
        const gap = line && !line.endsWith(' ') && !it.str.startsWith(' ') ? 1 : 0;
        line = line.padEnd(Math.max(col, line.length + gap)) + it.str;
      }
      out.push(line.replace(/\s+$/, ''));
    }
  }
  return out;
}

// ── Parsing ─────────────────────────────────────────────────────────────────
export interface PdfRow {
  /** 1-based line in the laid-out text. */
  line: number;
  date: string;
  description: string;
  /** Signed like a movement: a charge is negative, a payment or refund positive. Minor units. */
  amount: number;
  /** As printed; undefined when the statement doesn't say (then it's the account's). */
  currency?: Cur;
  /** The card that made it, when the statement lists cards separately (extension cards). */
  last4?: string;
  ref: string;
}
export interface PdfStatement {
  rows: PdfRow[];
  /** Lines that start with a date but couldn't be read as a movement. */
  skipped: { line: number; text: string }[];
  bank?: string;
  period?: { from?: string; to: string };
  /** Every card number the statement shows (last 4), main card first. */
  cards: string[];
  /** The balance at the cut-off, per currency, as owed (positive). */
  balances: Partial<Record<Cur, number>>;
}

const MONTHS = 'ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic|jan|apr|aug|dec';
const DATE_AT = new RegExp(`^\\s*(\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[ /.-]?(?:${MONTHS})[a-z]*\\.?[ /.-]?\\d{2,4}|\\d{1,2}[/.-]\\d{1,2}(?![/.\\d-])|\\d{1,2}[ /.-]?(?:${MONTHS})\\b)`, 'i');
const DATE_ANY = new RegExp(`(\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}|\\d{1,2}[ /.-]?(?:${MONTHS})[a-z]*\\.?[ /.-]?\\d{2,4})`, 'gi');
const CARD = /(?:[*xX•#]{2,}[\s-]*){1,3}(\d{4})(?!\d)|(?:\d{4}[\s-]){3}(\d{4})(?!\d)|\b(?:tarjeta|card|terminaci[oó]n|termina en)\b[^\d]{0,20}(\d{4})(?!\d)/i;
const SKIP = /^(saldo|total|pago m[ií]nimo|pago de contado|pago minimo|l[ií]mite|disponible|fecha|subtotal|sub-total|resumen)/i;
const CREDIT_WORDS = /\b(su pago|pago recibido|gracias por su pago|pago tarjeta|abono|devoluci[oó]n|reversi[oó]n|reembolso|nota de cr[eé]dito|reintegro|payment|refund)\b/i;
const BANKS: [RegExp, string][] = [[/credomatic|\bbac\b/i, 'BAC Credomatic'], [/banco de costa rica|\bbcr\b/i, 'BCR'], [/banco nacional|\bbn\b/i, 'Banco Nacional'], [/promerica/i, 'Promerica'], [/davivienda/i, 'Davivienda'], [/scotiabank/i, 'Scotiabank']];

type ColKind = Cur | 'amount' | 'debit' | 'credit' | 'balance';
interface Col { kind: ColKind; at: number }

/** Column headings on a line: where "Colones", "Dólares", "Monto", "Débitos", "Créditos", "Saldo" sit. */
function headerCols(line: string): Col[] | null {
  const f = fold(line);
  if (!/(fecha|date)/.test(f) && !/(colones|dolares)/.test(f)) return null;
  const found: Col[] = [];
  const add = (re: RegExp, kind: ColKind) => { for (const m of f.matchAll(re)) found.push({ kind, at: m.index! + m[0].length / 2 }); };
  add(/\b(colones|monto en colones|crc)\b|₡/g, 'CRC');
  add(/\b(dolares|monto en dolares|usd)\b|us\$/g, 'USD');
  add(/\b(monto|importe|valor)\b(?! en)/g, 'amount');
  add(/\b(debitos?|cargos?|consumos?)\b/g, 'debit');
  add(/\b(creditos?|abonos?|pagos?)\b/g, 'credit');
  add(/\bsaldo\b/g, 'balance');
  const kinds = new Set(found.map((c) => c.kind));
  // A heading row has at least two money columns, or one plus "fecha".
  if (kinds.size >= 2 || (kinds.size === 1 && /(fecha|date)/.test(f) && !kinds.has('balance'))) return found.sort((a, b) => a.at - b.at);
  return null;
}

interface Money { value: number; cur?: Cur; start: number; end: number }

function amountsIn(text: string, offset: number, decimal: '.' | ','): Money[] {
  const num = decimal === '.' ? String.raw`\d{1,3}(?:,\d{3})+\.\d{2}|\d+\.\d{2}` : String.raw`\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2}`;
  const re = new RegExp(String.raw`(?<![\w.,/])(US\$|USD|CRC|₡|¢|\$)?\s?(\(|-)?\s?(US\$|USD|CRC|₡|¢|\$)?\s?(${num})(\))?(-)?(?:\s?(CR)\b)?(?![\w,/]|\.\d)`, 'g');
  const out: Money[] = [];
  for (const m of text.matchAll(re)) {
    const sym = m[1] ?? m[3];
    const digits = decimal === '.' ? m[4]!.replace(/,/g, '') : m[4]!.replace(/\./g, '').replace(',', '.');
    let v = Math.round(Number(digits) * 100);
    if (m[2] || m[5] || m[6] || m[7]) v = -v;
    const cur: Cur | undefined = !sym ? undefined : /us|\$/i.test(sym) ? 'USD' : 'CRC';
    out.push({ value: v, cur, start: offset + m.index!, end: offset + m.index! + m[0].length });
  }
  return out;
}

/** "1,234.56" or "1.234,56": whichever ending the document's amounts use more. */
function decimalOf(lines: string[]): '.' | ',' {
  let dot = 0, comma = 0;
  for (const l of lines) { dot += l.match(/\d\.\d{2}(?!\d)/g)?.length ?? 0; comma += l.match(/\d,\d{2}(?!\d)/g)?.length ?? 0; }
  return comma > dot ? ',' : '.';
}

const curOfSection = (f: string): Cur | undefined =>
  /(movimientos|detalle|transacciones|consumos).{0,30}(dolares|us\$|usd)/.test(f) ? 'USD' : /(movimientos|detalle|transacciones|consumos).{0,30}(colones|crc)/.test(f) ? 'CRC' : undefined;

/** Read a date that may lack the year: the statement's cut-off gives it (December rows on a January statement are last year's). */
function dateOf(tok: string, cut?: string): string | null {
  const t = tok.trim().replace(/\./g, (m, i: number, s: string) => (/[a-z]/i.test(s[i - 1] ?? '') ? '' : m));
  const named = new RegExp(`^(\\d{1,2})[ /.-]?(${MONTHS})[a-z]*[ /.-]?(\\d{2,4})?$`, 'i').exec(t);
  const numeric = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/.exec(t);
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return parseDate(t, 'ymd');
  const r = named ?? numeric;
  if (!r) return null;
  const [d, m] = [r[1]!, r[2]!];
  if (r[3]) return parseDate(`${d}-${m}-${r[3]}`, 'dmy');
  const y = cut ? +cut.slice(0, 4) : new Date().getUTCFullYear();
  const probe = parseDate(`${d}-${m}-${y}`, 'dmy');
  return probe && cut && probe > cut ? parseDate(`${d}-${m}-${y - 1}`, 'dmy') : probe;
}

/**
 * Statement text lines → movement rows. Charges come out negative (money out of the card), payments
 * and refunds positive. Lines that aren't movements (headings, totals, balances, page footers) are left out.
 */
export function parseCardStatement(lines: string[]): PdfStatement {
  const all = lines.join('\n');
  const bank = BANKS.find(([re]) => re.test(all))?.[1];
  const decimal = decimalOf(lines);
  const cards: string[] = [];
  const balances: PdfStatement['balances'] = {};
  const skipped: PdfStatement['skipped'] = [];
  const rows: PdfRow[] = [];

  // The period first, so dates without a year can be read.
  let period: PdfStatement['period'];
  for (const l of lines) {
    const f = fold(l);
    const ds = [...l.matchAll(DATE_ANY)].map((m) => dateOf(m[1]!)).filter(Boolean) as string[];
    if (/(periodo|del .* al )/.test(f) && ds.length >= 2 && !period) period = { from: ds[0]!, to: ds[1]! };
    else if (/(fecha de corte|corte al|fecha corte|cut-?off|statement date)/.test(f) && ds.length) period = { from: period?.from, to: ds[0]! };
  }

  let cols: Col[] | null = null;
  let section: Cur | undefined;
  let card: string | undefined;
  const seen = new Map<string, number>();

  lines.forEach((raw, i) => {
    const line = raw.replace(/\u00a0/g, ' ');
    const f = fold(line);
    const dm = DATE_AT.exec(line);
    if (!dm) {
      const h = headerCols(line);
      if (h) { cols = h; return; }
      const sc = curOfSection(f);
      if (sc) section = sc;
      const c = CARD.exec(line);
      if (c) { card = c[1] ?? c[2] ?? c[3]; if (!cards.includes(card!)) cards.push(card!); }
      // The balance at the cut-off, per currency.
      if (/(saldo (al corte|actual|total|a la fecha)|nuevo saldo|total adeudado|saldo final|balance)/.test(f)) {
        for (const m of amountsIn(line, 0, decimal)) {
          const cur = m.cur ?? colAt(cols, m) ?? section;
          if (cur === 'CRC' || cur === 'USD') balances[cur] ??= Math.abs(m.value);
        }
      }
      return;
    }
    const date = dateOf(dm[1]!, period?.to);
    let rest = line.slice(dm.index + dm[0].length);
    let at = dm.index + dm[0].length;
    // A second date (the day it was posted) and a reference number come before the description.
    const second = DATE_AT.exec(rest);
    if (second && second.index < 4) { at += second.index + second[0].length; rest = rest.slice(second.index + second[0].length); }
    const refm = /^\s+(\d{5,})(?=\s)/.exec(rest);
    if (refm) { at += refm[0].length; rest = rest.slice(refm[0].length); }
    const money = amountsIn(rest, at, decimal);
    if (!date || !money.length) { if (line.trim().length > 12) skipped.push({ line: i + 1, text: line.trim().slice(0, 120) }); return; }
    const description = line.slice(at, money[0]!.start).replace(/\s+/g, ' ').trim();
    if (SKIP.test(description) || !description) return;
    // Which numbers are this line's amounts: by column when the statement has headings, else the first.
    let picked: { m: Money; kind: ColKind | undefined }[] = money.map((m) => ({ m, kind: m.cur ?? colAt(cols, m) }));
    if (cols) picked = picked.filter((p) => p.kind !== 'balance');
    else if (picked.length > 1 && !picked.some((p) => p.m.cur)) picked = picked.slice(0, 1);
    for (const { m, kind } of picked) {
      if (!m.value) continue;
      const cur: Cur | undefined = kind === 'CRC' || kind === 'USD' ? kind : section;
      // On the statement a charge is positive; credits are negative, in the credit column, or plainly a payment or refund.
      const credit = kind === 'credit' || m.value < 0 || CREDIT_WORDS.test(description);
      const amount = credit ? Math.abs(m.value) : -Math.abs(m.value);
      const k = `${date}|${amount}|${cur ?? ''}|${card ?? ''}|${fold(description)}`;
      const n = (seen.get(k) ?? 0) + 1; seen.set(k, n);
      rows.push({ line: i + 1, date, description, amount, ...(cur ? { currency: cur } : {}), ...(card ? { last4: card } : {}), ref: `pdf:${k.replace(/\s+/g, ' ')}|${n}` });
    }
  });
  return { rows, skipped, cards, balances, ...(bank ? { bank } : {}), ...(period ? { period } : {}) };
}

function colAt(cols: Col[] | null, m: Money): ColKind | undefined {
  if (!cols?.length) return undefined;
  const mid = (m.start + m.end) / 2;
  return [...cols].sort((a, b) => Math.abs(a.at - mid) - Math.abs(b.at - mid))[0]!.kind;
}

// ── Sorting against the ledger ──────────────────────────────────────────────
export type Group = 'matched' | 'new' | 'check';
export interface SortedRow {
  row: PdfRow;
  /** The account the movement belongs to (by card number and currency, else the one you chose). */
  account: Account;
  /** The row as the import flow sees it: in the account's currency. */
  stmt: StatementRow;
  plan: PlannedRow;
  group: Group;
  /** Why a row is worth a look (empty for the others). */
  reasons: string[];
  /** Set when the row is in another currency than its account and was converted. */
  converted?: { from: Cur; amount: number };
  holder?: string;
}
export interface SortedStatement { rows: SortedRow[]; missing: Transaction[]; accounts: Account[]; from: string; to: string }

const FEE = /\b(comisi[oó]n|cargo por|membres[ií]a|anualidad|intereses?|moratorio|mora|seguro|penalidad|sobregiro|fee|interest|cargo administrativo)\b/i;

/**
 * Sort the statement's rows. Matched: you already logged it (same account and amount, within 3 days) or
 * imported it before. New: rows to add. Check: new rows that look unusual — a shop you've never used, in
 * another currency, a fee or interest, charged twice the same day, or far more than you usually spend there. Missing: movements in
 * the app on these accounts, in the statement's dates, that the statement doesn't show.
 */
export function sortStatement(st: PdfStatement, ctx: { account: Account; accounts: Account[]; txs: Transaction[]; rate?: number }): SortedStatement {
  const { account } = ctx;
  const sorted: Omit<SortedRow, 'plan' | 'group' | 'reasons'>[] = st.rows.map((row) => {
    const cur = row.currency ?? account.currency as Cur;
    // Extension cards and the other-currency side of a two-currency card are their own accounts.
    const byCard = row.last4 ? cardFor(ctx.accounts, row.last4, cur) : undefined;
    const sibling = cur !== account.currency && account.cardLast4 ? cardFor(ctx.accounts, account.cardLast4, cur) : undefined;
    const acc = [byCard?.account, sibling?.account].find((a) => a && a.currency === cur) ?? (byCard?.account.currency === account.currency ? byCard.account : account);
    let amount = row.amount, converted: SortedRow['converted'];
    if (cur !== acc.currency) {
      const r = ctx.rate || 0;
      amount = !r ? 0 : acc.currency === 'CRC' ? Math.round(row.amount * r) : Math.round(row.amount / r);
      converted = { from: cur, amount: row.amount };
    }
    return { row, account: acc, stmt: { line: row.line, date: row.date, amount, description: row.description, ref: row.ref }, ...(converted ? { converted } : {}), ...(byCard && byCard.holder !== 'mine' ? { holder: byCard.extra?.name ?? byCard.holder } : {}) };
  });

  // Match per account with the import flow's own rules, so a PDF and a CSV of the same month agree.
  const plans = new Map<SortedRow['row'], PlannedRow>();
  for (const acc of new Set(sorted.map((s) => s.account))) {
    const mine = sorted.filter((s) => s.account === acc);
    planRows(mine.map((s) => s.stmt), acc, ctx.txs).forEach((p, i) => plans.set(mine[i]!.row, p));
  }

  const spentAt = new Map<string, { n: number; max: number }>();
  for (const t of ctx.txs) {
    if (t.kind !== 'expense') continue;
    for (const w of merchantTokens(t.description)) { const s = spentAt.get(w) ?? { n: 0, max: 0 }; s.n++; s.max = Math.max(s.max, t.amount); spentAt.set(w, s); }
  }

  const rows: SortedRow[] = sorted.map((s) => {
    const plan = plans.get(s.row)!;
    if (plan.status === 'match' || plan.status === 'same') return { ...s, plan, group: 'matched' as const, reasons: [] };
    const reasons: string[] = [];
    if (plan.status === 'new') {
      const out = s.row.amount < 0;
      const words = merchantTokens(s.row.description);
      const hist = words.map((w) => spentAt.get(w)).filter(Boolean) as { n: number; max: number }[];
      if (s.converted) reasons.push(`In ${s.converted.from === 'USD' ? 'dollars' : 'colones'}${ctx.rate ? ', converted at today’s rate' : ': no rate to convert it'}`);
      else if ((s.row.currency ?? account.currency) !== account.currency) reasons.push(`In ${s.row.currency === 'USD' ? 'dollars' : 'colones'}`);
      if (out && st.rows.some((o) => o !== s.row && o.date === s.row.date && o.amount === s.row.amount && fold(o.description) === fold(s.row.description))) reasons.push('Charged twice the same day');
      if (FEE.test(s.row.description)) reasons.push('A fee or interest');
      else if (out && words.length && !hist.length) reasons.push('A place you haven’t used before');
      else if (out && hist.length) {
        const max = Math.max(...hist.map((h) => h.max));
        if (s.stmt.amount && -s.stmt.amount > max * 2 && -s.stmt.amount > 2_000_00 && hist.reduce((a, h) => a + h.n, 0) >= 2) reasons.push('Much more than you usually spend there');
      }
    }
    return { ...s, plan, group: reasons.length ? 'check' as const : 'new' as const, reasons };
  });

  const dates = st.rows.map((r) => r.date).sort();
  const from = st.period?.from ?? dates[0] ?? st.period?.to ?? '';
  const to = st.period?.to ?? dates[dates.length - 1] ?? '';
  const accounts = [...new Set(rows.map((r) => r.account))];
  const ids = new Set(accounts.map((a) => a.id));
  const used = new Set(rows.map((r) => r.plan.existing?.id).filter(Boolean));
  const missing = !from ? [] : ctx.txs.filter((t) => t.date >= from && t.date <= to && !used.has(t.id) && t.kind !== 'adjustment'
    && legs(t).some((l) => ids.has(l.accountId) && l.amount !== 0)).sort((a, b) => a.date.localeCompare(b.date));
  return { rows, missing, accounts, from, to };
}
