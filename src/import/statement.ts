/**
 * Bank statement import (v0.43): CSV (any bank, with a saved column mapping) and OFX/QFX. Every row gets
 * a stable reference (the bank's FITID, or a hash of date + amount + description + how many times that
 * same line appears in the file), so importing the same file twice adds nothing. Rows you already typed
 * in by hand are matched (same account, same amount, within 3 days) instead of added twice.
 */
import type { Account, Category, Transaction } from '../domain/schemas';
import { TransactionSchema } from '../domain/schemas';
import { legs } from '../domain/ledger';
import { applyRules, fold, type UserRule } from '../domain/userRules';
import { guessCategory } from '../coach/autocat';

export type DateFormat = 'ymd' | 'dmy' | 'mdy';
export interface ImportPreset {
  id: string;
  name: string;
  delimiter: ',' | ';' | '\t' | '|';
  /** Rows to skip before the header (bank name, account number…). */
  skip: number;
  hasHeader: boolean;
  dateCol: number;
  dateFormat: DateFormat;
  descCol: number;
  /** One signed amount column, or separate money-out / money-in columns. */
  amountMode: 'single' | 'split';
  amountCol: number;
  outCol: number;
  inCol: number;
  /** Single column: true when money out is negative (most banks). */
  outNegative: boolean;
  decimal: '.' | ',';
  accountId?: string;
}

export interface StatementRow { line: number; date: string; amount: number; description: string; ref: string }
export interface ParsedStatement { rows: StatementRow[]; errors: { line: number; text: string }[]; balance?: { amount: number; date: string }; currency?: string; format: 'csv' | 'ofx' }

// ── CSV ─────────────────────────────────────────────────────────────────────
export function detectDelimiter(text: string): ImportPreset['delimiter'] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 15);
  const score = (d: string) => { const counts = lines.map((l) => splitLine(l, d).length); const common = counts.sort((a, b) => b - a)[Math.floor(counts.length / 2)] ?? 1; return common > 1 ? common * 10 + counts.filter((c) => c === common).length : 0; };
  return ([';', ',', '\t', '|'] as const).map((d) => [d, score(d)] as const).sort((a, b) => b[1] - a[1])[0]![0];
}

function splitLine(line: string, d: string): string[] {
  const out: string[] = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true;
    else if (c === d) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

/** Rows of cells. Handles quotes, doubled quotes, and line breaks inside quotes. */
export function parseCSV(text: string, d: string = detectDelimiter(text)): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const lines: string[] = [];
  let buf = '', open = false;
  for (const raw of clean.split(/\r?\n/)) {
    buf = buf ? `${buf}\n${raw}` : raw;
    open = ((buf.match(/"/g)?.length ?? 0) % 2) === 1;
    if (!open) { if (buf.trim()) lines.push(buf); buf = ''; }
  }
  if (buf.trim()) lines.push(buf);
  return lines.map((l) => splitLine(l, d));
}

/** Money in céntimos (or cents). Accepts "₡1.234,50", "1,234.50", "(500)", "-500", "500-", "CRC 500". */
export function parseMoney(s: string, decimal: '.' | ','): number | null {
  let t = s.replace(/[₡$\s]|CRC|USD|colones/gi, '');
  if (!t || t === '-') return null;
  let neg = false;
  if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
  if (t.endsWith('-')) { neg = true; t = t.slice(0, -1); }
  if (t.startsWith('-')) { neg = !neg; t = t.slice(1); }
  if (t.startsWith('+')) t = t.slice(1);
  t = decimal === ',' ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  if (!/^\d*\.?\d+$/.test(t)) return null;
  const v = Math.round(Number(t) * 100);
  return neg ? -v : v;
}

const MON: Record<string, number> = { jan: 1, ene: 1, feb: 2, mar: 3, apr: 4, abr: 4, may: 5, jun: 6, jul: 7, aug: 8, ago: 8, sep: 9, set: 9, oct: 10, nov: 11, dec: 12, dic: 12 };
const pad = (n: number) => String(n).padStart(2, '0');

/** ISO date from a bank's date text, or null. Two-digit years are 20xx. */
export function parseDate(s: string, fmt: DateFormat): string | null {
  const t = s.trim().slice(0, 24);
  let y: number, m: number, d: number;
  let r = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(t);
  if (r) { y = +r[1]!; m = +r[2]!; d = +r[3]!; }
  else if ((r = /^(\d{1,2})[-/. ]([A-Za-z]{3})[a-z]*[-/. ](\d{2,4})/.exec(t))) { d = +r[1]!; m = MON[r[2]!.toLowerCase()] ?? 0; y = +r[3]!; }
  else if ((r = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(t))) {
    const a = +r[1]!, b = +r[2]!; y = +r[3]!;
    [d, m] = fmt === 'mdy' ? [b, a] : [a, b];
  } else if ((r = /^(\d{4})(\d{2})(\d{2})/.exec(t))) { y = +r[1]!; m = +r[2]!; d = +r[3]!; }
  else return null;
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const iso = `${y}-${pad(m)}-${pad(d)}`;
  return Number.isNaN(Date.parse(`${iso}T00:00:00Z`)) || new Date(`${iso}T00:00:00Z`).getUTCDate() !== d ? null : iso;
}

const HEAD = {
  date: /^(fecha|date|f\.? ?(contable|transacci[oó]n|movimiento)|posted|transaction date|fecha de (transacci[oó]n|movimiento))/,
  desc: /(descripci[oó]n|description|concepto|detalle|details|memo|payee|referencia|comercio|narrative)/,
  amount: /^(monto|amount|importe|valor|total)$/,
  out: /(d[eé]bito|debit|cargo|retiro|withdrawal|money out|salida)/,
  in: /(cr[eé]dito|credit|abono|dep[oó]sito|deposit|money in|entrada)/,
};

/** A first guess at the mapping from the header row, and the date order from the dates themselves. */
export function guessPreset(text: string, base: Partial<ImportPreset> = {}): ImportPreset {
  const delimiter = detectDelimiter(text);
  const grid = parseCSV(text, delimiter);
  let skip = 0;
  // The header is the first row with a date-like and an amount-like column name.
  for (let i = 0; i < Math.min(grid.length, 15); i++) {
    const r = grid[i]!.map((c) => fold(c));
    if (r.some((c) => HEAD.date.test(c)) && r.some((c) => HEAD.amount.test(c) || HEAD.out.test(c) || HEAD.in.test(c))) { skip = i; break; }
  }
  const head = (grid[skip] ?? []).map((c) => fold(c));
  const find = (re: RegExp) => head.findIndex((c) => re.test(c));
  const hasHeader = find(HEAD.date) >= 0;
  const dateCol = Math.max(0, find(HEAD.date));
  const descCol = find(HEAD.desc) >= 0 ? find(HEAD.desc) : Math.min(1, head.length - 1);
  const amountCol = find(HEAD.amount);
  const outCol = find(HEAD.out), inCol = find(HEAD.in);
  const amountMode = amountCol < 0 && outCol >= 0 && inCol >= 0 ? 'split' : 'single';
  const body = grid.slice(skip + (hasHeader ? 1 : 0));
  // Decimal mark: the separator that sits 2 digits from the end of the amounts.
  const sample = body.map((r) => r[amountMode === 'single' ? Math.max(0, amountCol < 0 ? head.length - 1 : amountCol) : outCol] ?? '').filter(Boolean).slice(0, 30);
  const commaDec = sample.filter((v) => /,\d{2}$/.test(v)).length, dotDec = sample.filter((v) => /\.\d{2}$/.test(v)).length;
  // Date order: any first part above 12 means day first; any second part above 12 means month first.
  const dates = body.map((r) => r[dateCol] ?? '').map((v) => /^(\d{1,2})[-/.](\d{1,2})[-/.]/.exec(v)).filter(Boolean) as RegExpExecArray[];
  const dateFormat: DateFormat = dates.some((x) => +x[2]! > 12) ? 'mdy' : 'dmy';
  return {
    id: '', name: '', delimiter, skip, hasHeader, dateCol, dateFormat, descCol, amountMode,
    amountCol: amountCol >= 0 ? amountCol : Math.max(0, head.length - 1), outCol: Math.max(0, outCol), inCol: Math.max(0, inCol),
    outNegative: true, decimal: commaDec > dotDec ? ',' : '.', ...base,
  };
}

/** Stable reference for a row that has no bank id: same line in the same file → same ref, every time. */
const refFor = (date: string, amount: number, desc: string, n: number) => `h:${date}|${amount}|${fold(desc).replace(/\s+/g, ' ')}|${n}`;

export function rowsFromCSV(text: string, p: ImportPreset): ParsedStatement {
  const grid = parseCSV(text, p.delimiter);
  const body = grid.slice(p.skip + (p.hasHeader ? 1 : 0));
  const rows: StatementRow[] = [], errors: ParsedStatement['errors'] = [];
  const seen = new Map<string, number>();
  body.forEach((r, i) => {
    const line = p.skip + (p.hasHeader ? 2 : 1) + i;
    if (r.every((c) => !c)) return;
    const date = parseDate(r[p.dateCol] ?? '', p.dateFormat);
    let amount: number | null;
    if (p.amountMode === 'single') { const v = parseMoney(r[p.amountCol] ?? '', p.decimal); amount = v === null ? null : p.outNegative ? v : -v; }
    else { const o = parseMoney(r[p.outCol] ?? '', p.decimal), n = parseMoney(r[p.inCol] ?? '', p.decimal); amount = o === null && n === null ? null : (n ? Math.abs(n) : 0) - (o ? Math.abs(o) : 0); }
    const description = (r[p.descCol] ?? '').replace(/\s+/g, ' ').trim();
    if (!date || amount === null) { if (r.filter(Boolean).length > 1) errors.push({ line, text: r.join(' · ').slice(0, 120) }); return; }
    if (amount === 0) return;
    const k = `${date}|${amount}|${fold(description)}`;
    const n = (seen.get(k) ?? 0) + 1; seen.set(k, n);
    rows.push({ line, date, amount, description, ref: refFor(date, amount, description, n) });
  });
  return { rows, errors, format: 'csv' };
}

// ── OFX / QFX ───────────────────────────────────────────────────────────────
const tag = (block: string, name: string) => new RegExp(`<${name}>([^<\\r\\n]*)`, 'i').exec(block)?.[1]?.trim() ?? '';

/** OFX 1.x (SGML, unclosed tags) and 2.x (XML) both work: values are read up to the next tag or line end. */
export function parseOFX(text: string): ParsedStatement {
  const rows: StatementRow[] = [], errors: ParsedStatement['errors'] = [];
  const blocks = text.split(/<STMTTRN>/i).slice(1).map((b) => b.split(/<\/STMTTRN>/i)[0]!);
  const seen = new Map<string, number>();
  blocks.forEach((b, i) => {
    const date = parseDate(tag(b, 'DTPOSTED'), 'ymd');
    const amount = parseMoney(tag(b, 'TRNAMT'), '.');
    const description = [tag(b, 'NAME'), tag(b, 'MEMO')].filter(Boolean).filter((x, j, a) => a.indexOf(x) === j).join(' — ');
    if (!date || amount === null) { errors.push({ line: i + 1, text: b.replace(/\s+/g, ' ').slice(0, 120) }); return; }
    const fit = tag(b, 'FITID');
    const k = `${date}|${amount}|${fold(description)}`;
    const n = (seen.get(k) ?? 0) + 1; seen.set(k, n);
    rows.push({ line: i + 1, date, amount, description, ref: fit ? `fit:${fit}` : refFor(date, amount, description, n) });
  });
  const lb = /<LEDGERBAL>([\s\S]*?)(<\/LEDGERBAL>|<AVAILBAL>|$)/i.exec(text)?.[1] ?? '';
  const bal = parseMoney(tag(lb, 'BALAMT'), '.'), bd = parseDate(tag(lb, 'DTASOF'), 'ymd');
  return { rows, errors, format: 'ofx', currency: tag(text, 'CURDEF') || undefined, ...(bal !== null && bd ? { balance: { amount: bal, date: bd } } : {}) };
}

export const isOFX = (text: string) => /<OFX>|OFXHEADER/i.test(text.slice(0, 2000));

// ── Matching ────────────────────────────────────────────────────────────────
export type RowStatus = 'new' | 'same' | 'match' | 'skip';
export interface PlannedRow { row: StatementRow; status: RowStatus; existing?: Transaction; why: string }

const dayGap = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;
const PAYMENT = /\b(pago|payment|abono a tarjeta|su pago|gracias)\b/i;

/**
 * Sort each row into: new (will be added), same (imported before: same reference), match (you already
 * logged it: same account and amount within 3 days, each logged movement used once), or skip.
 */
export function planRows(rows: StatementRow[], acc: Account, txs: Transaction[]): PlannedRow[] {
  const refs = new Map(txs.filter((t) => t.importRef).map((t) => [t.importRef!, t]));
  const onAcc = txs.filter((t) => !t.importRef).map((t) => ({ t, amt: legs(t).filter((l) => l.accountId === acc.id).reduce((s, l) => s + l.amount, 0) })).filter((x) => x.amt !== 0);
  const used = new Set<string>();
  return rows.map((row) => {
    const prev = refs.get(row.ref);
    if (prev) return { row, status: 'same' as const, existing: prev, why: 'Imported before' };
    const hit = onAcc.filter((x) => !used.has(x.t.id) && x.amt === row.amount && dayGap(x.t.date, row.date) <= 3).sort((a, b) => dayGap(a.t.date, row.date) - dayGap(b.t.date, row.date))[0];
    if (hit) { used.add(hit.t.id); return { row, status: 'match' as const, existing: hit.t, why: `You logged it on ${hit.t.date}` }; }
    if (acc.type === 'credit_card' && row.amount > 0 && PAYMENT.test(row.description)) return { row, status: 'skip' as const, why: 'A card payment: log it from the account that paid' };
    return { row, status: 'new' as const, why: '' };
  });
}

/** A catch-all spending category ("Other", "Otros", "Varios", "Misc"): where rows go that nothing recognises. */
export const isOtherSpending = (c: Category) => !c.archived && (c.group === 'Living' || c.group === 'Discretionary') && /^(other|otros?|varios|misc)/i.test(c.name.trim());

/** The movement a new row becomes: rules first, then the category you usually use for it, else "Other". */
export function rowToTx(row: StatementRow, ctx: { acc: Account; categories: Category[]; txs: Transaction[]; rules: UserRule[]; id: string; now: number }): Transaction {
  const { acc, categories } = ctx;
  const live = categories.filter((c) => !c.archived);
  const out = row.amount < 0;
  // Money back on a card is a refund: it belongs to a spending category, not income.
  const refund = !out && acc.type === 'credit_card';
  const spendy = out || refund;
  const g = guessCategory(ctx.txs, row.description, spendy ? 'expense' : 'income');
  const fallback = spendy
    ? live.find((c) => isOtherSpending(c)) ?? live.find((c) => c.group === 'Living') ?? live[0]
    : live.find((c) => c.group === 'Income' && /other|extra/i.test(c.name)) ?? live.find((c) => c.group === 'Income') ?? live[0];
  const categoryId = g && g.confidence >= 0.6 && live.some((c) => c.id === g.categoryId) ? g.categoryId : fallback?.id;
  const base = {
    id: ctx.id, date: row.date, dateEstimated: false, currency: acc.currency, description: row.description || (out ? 'Statement charge' : 'Statement credit'),
    tags: refund ? ['imported', 'refund'] : ['imported'], notes: '', importRef: row.ref, reviewed: false, createdAt: ctx.now, updatedAt: ctx.now,
  };
  const tx = TransactionSchema.parse(out
    ? { ...base, kind: 'expense', from: { accountId: acc.id }, amount: -row.amount, categoryId }
    : { ...base, kind: 'income', to: { accountId: acc.id }, amount: row.amount, categoryId });
  return TransactionSchema.parse(applyRules(tx, ctx.rules, { onlyImport: true }).tx);
}
