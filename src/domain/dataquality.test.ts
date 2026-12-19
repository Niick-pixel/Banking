/** Phase 5: your own rules, review queue, reconcile, since-last-run, statement import, finder. */
import { describe, expect, it } from 'vitest';
import { account, crc, tx } from '../test/factories';
import { applyRules, badPattern, describeRule, previewRules, splitAmount, textMatch, type UserRule } from './userRules';
import { reconcileRows, reconSummary, initialTicks, reviewQueue, sinceLastRun } from './dataquality';
import { EMPTY_FILTER, findTxs } from './finder';
import { guessPreset, isOFX, parseCSV, parseDate, parseMoney, parseOFX, planRows, rowsFromCSV, rowToTx } from '../import/statement';
import type { Category, RecurringRule, Transaction } from './schemas';

const rule = (id: string, extra: Partial<UserRule>): UserRule => ({ id, name: id, active: true, match: 'all', triggers: [], actions: [], stop: false, onImport: true, createdAt: 0, ...extra });
const cats: Category[] = [
  { id: 'food', name: 'Food / Dining out', group: 'Living', archived: false, createdAt: 0, updatedAt: 0 } as Category,
  { id: 'groc', name: 'Groceries', group: 'Living', archived: false, createdAt: 0, updatedAt: 0 } as Category,
  { id: 'other', name: 'Other', group: 'Living', archived: false, createdAt: 0, updatedAt: 0 } as Category,
  { id: 'xinc', name: 'Other extra income', group: 'Income', archived: false, createdAt: 0, updatedAt: 0 } as Category,
];

describe('your rules', () => {
  const uber = tx({ kind: 'expense', date: '2026-11-07', from: { accountId: 'chk' }, amount: crc(4_500), categoryId: 'other', description: 'UBER *EATS 4410' });

  it('text match is accent- and case-insensitive; bad patterns fail safely', () => {
    expect(textMatch('Café Britt', 'contains', 'cafe')).toBe(true);
    expect(textMatch('AUTOMERCADO ESCAZU', 'starts', 'automercado')).toBe(true);
    expect(textMatch('x', 'regex', '([')).toBe(false);
    expect(textMatch('TIENDA DIDIER', 'contains', 'didi')).toBe(true);
    expect(textMatch('TIENDA DIDIER', 'word', 'didi')).toBe(false);
    expect(textMatch('UBER *EATS 4410', 'word', 'uber')).toBe(true);
    expect(textMatch('Pago a.m. (x)', 'word', 'a.m.')).toBe(true);
    expect(badPattern('([')).not.toBeNull();
    expect(badPattern('uber|didi')).toBeNull();
  });

  it('runs top to bottom; later rules see earlier changes; stop halts the rest', () => {
    const rules = [
      rule('a', { triggers: [{ field: 'description', op: 'contains', value: 'uber eats' }], actions: [{ type: 'category', categoryId: 'food' }] }),
      rule('b', { triggers: [{ field: 'description', op: 'contains', value: 'uber' }], actions: [{ type: 'category', categoryId: 'food' }, { type: 'tag', tag: 'delivery' }], stop: true }),
      rule('c', { triggers: [{ field: 'category', value: 'food' }], actions: [{ type: 'tag', tag: 'never' }] }),
    ];
    const r = applyRules(uber, rules);
    expect(r.fired).toEqual(['b']); // 'a' needs the words in order ("UBER *EATS" doesn't contain "uber eats")
    expect(r.tx.kind === 'expense' && r.tx.categoryId).toBe('food');
    expect(r.tx.tags).toEqual(['delivery']);
  });

  it('running twice equals running once', () => {
    const rules = [
      rule('a', { match: 'any', triggers: [{ field: 'description', op: 'contains', value: 'uber' }, { field: 'amount', op: 'gt', value: crc(100_000) }], actions: [{ type: 'tag', tag: 'delivery' }, { type: 'note', text: 'app' }, { type: 'unneeded' }, { type: 'rename', description: 'Uber Eats' }] }),
      rule('b', { triggers: [{ field: 'weekday', days: [6] }], actions: [{ type: 'split', lines: [{ categoryId: 'food', pct: 70 }, { categoryId: 'groc', pct: 30 }] }] }),
    ];
    const once = applyRules(uber, rules);
    const twice = applyRules(once.tx, rules);
    expect(twice.changed).toBe(false);
    expect(twice.tx).toEqual(once.tx);
    expect(once.tx.description).toBe('Uber Eats');
    const splits = once.tx.kind === 'expense' ? once.tx.splits! : [];
    expect(splits.map((s) => s.amount)).toEqual([crc(3_150), crc(1_350)]); // 2026-11-07 is a Saturday
    expect(splits.reduce((s, x) => s + x.amount, 0)).toBe(uber.kind === 'expense' ? uber.amount : 0);
  });

  it('splits add up exactly; preview lists only changes; describe reads well', () => {
    expect(splitAmount(100, [1, 1, 1])).toEqual([33, 33, 34]);
    const rules = [rule('a', { triggers: [{ field: 'description', op: 'contains', value: 'uber' }], actions: [{ type: 'category', categoryId: 'food' }] })];
    const other = tx({ kind: 'expense', date: '2026-11-08', from: { accountId: 'chk' }, amount: crc(900), categoryId: 'groc', description: 'Super' });
    expect(previewRules([uber, other], rules)).toHaveLength(1);
    expect(describeRule(rules[0]!, { account: (x) => x, category: (x) => x })).toBe('When description contains “uber”: category → food');
    expect(applyRules(uber, [{ ...rules[0]!, active: false }]).changed).toBe(false);
  });
});

describe('review queue', () => {
  it('lists imported, alert and auto-posted movements not yet reviewed, plus uncategorized; oldest first', () => {
    const mine = tx({ kind: 'expense', date: '2026-11-01', from: { accountId: 'chk' }, amount: 100, categoryId: 'groc' });
    const imp = { ...tx({ kind: 'expense', date: '2026-11-05', from: { accountId: 'chk' }, amount: 100, categoryId: 'groc' }), importRef: 'h:1', reviewed: false } as Transaction;
    const alert = { ...tx({ kind: 'expense', date: '2026-11-03', from: { accountId: 'chk' }, amount: 100, categoryId: 'groc' }), tags: ['bank-alert'], reviewed: false } as Transaction;
    const done = { ...imp, id: 'done', reviewed: true } as Transaction;
    const q = reviewQueue([mine, imp, alert, done]);
    expect(q.map((x) => x.reason)).toEqual(['alert', 'imported']);
  });
});

describe('reconcile', () => {
  const chk = account('chk', 'checking', crc(100_000));
  const a = tx({ kind: 'expense', date: '2026-11-02', from: { accountId: 'chk' }, amount: crc(20_000), categoryId: 'groc' });
  const b = tx({ kind: 'income', date: '2026-11-15', to: { accountId: 'chk' }, amount: crc(50_000), categoryId: 'xinc' });
  const c = tx({ kind: 'expense', date: '2026-11-29', from: { accountId: 'chk' }, amount: crc(5_000), categoryId: 'groc' });
  const later = tx({ kind: 'expense', date: '2026-12-02', from: { accountId: 'chk' }, amount: crc(1_000), categoryId: 'groc' });

  it('cleared balance must equal the statement before it can finish', () => {
    const rows = reconcileRows(chk, [a, b, c, later], '2026-11-30');
    expect(rows).toHaveLength(3);
    const ticks = initialTicks(rows);
    expect(reconSummary(chk, rows, ticks, crc(130_000)).canFinish).toBe(false);
    ticks.add(a.id); ticks.add(b.id);
    const s = reconSummary(chk, rows, ticks, crc(130_000));
    expect(s).toMatchObject({ cleared: crc(130_000), diff: 0, canFinish: true, unticked: 1 });
  });

  it('an earlier reconcile locks its rows in', () => {
    const rows = reconcileRows({ ...chk, reconciledThrough: '2026-11-10' }, [a, b, c], '2026-11-30');
    expect(rows[0]!.locked).toBe(true);
    expect(reconSummary(chk, rows, initialTicks(rows), crc(80_000)).canFinish).toBe(true);
  });
});

describe('since last time', () => {
  const r: RecurringRule = { id: 'net', name: 'Internet', template: { kind: 'expense', from: { accountId: 'chk' }, amount: crc(24_900), categoryId: 'other' }, schedule: { type: 'monthly', day: 5 }, mode: 'remind', startDate: '2026-01-01', skipped: ['2026-10-05'], informational: false, active: true, createdAt: 0, updatedAt: 0 };
  it('shows what waits, what was posted, what was skipped and what is coming', () => {
    const posted = { ...tx({ kind: 'expense', date: '2026-09-05', from: { accountId: 'chk' }, amount: crc(25_000), categoryId: 'other' }), id: 'rec:net:2026-09-05', recurringId: 'net' } as Transaction;
    const items = sinceLastRun([r], [posted], '2026-08-31', '2026-12-01', 7);
    expect(items.map((i) => `${i.date}:${i.status}`)).toEqual(['2026-11-05:pending', '2026-09-05:posted', '2026-10-05:skipped', '2026-12-05:upcoming']);
    expect(items[1]!.amount).toBe(crc(25_000));
  });
});

describe('statement import', () => {
  const chk = account('chk', 'checking');
  const csv = `Banco Ejemplo,Cuenta 123\n\nFecha;Descripción;Débito;Crédito\n03/11/2026;SUPER LA ESQUINA;12.500,00;\n04/11/2026;"PAGO, SALARIO";;450.000,00\n04/11/2026;SODA TICA;3.000,00;\n04/11/2026;SODA TICA;3.000,00;\n31/11/2026;BAD DATE;1,00;\n`;

  it('reads money, dates and CSV quirks', () => {
    expect(parseMoney('₡1.234,50', ',')).toBe(123_450);
    expect(parseMoney('(1,234.50)', '.')).toBe(-123_450);
    expect(parseMoney('500-', '.')).toBe(-50_000);
    expect(parseDate('2026-11-03', 'dmy')).toBe('2026-11-03');
    expect(parseDate('03/11/26', 'dmy')).toBe('2026-11-03');
    expect(parseDate('11/03/2026', 'mdy')).toBe('2026-11-03');
    expect(parseDate('3-Nov-2026', 'dmy')).toBe('2026-11-03');
    expect(parseDate('30/02/2026', 'dmy')).toBeNull();
    expect(parseCSV('a,"b, c","d ""q"""\n')).toEqual([['a', 'b, c', 'd "q"']]);
  });

  it('guesses the mapping, keeps duplicate lines apart, reports bad rows', () => {
    const p = guessPreset(csv);
    expect(p).toMatchObject({ delimiter: ';', skip: 1, hasHeader: true, dateCol: 0, descCol: 1, amountMode: 'split', outCol: 2, inCol: 3, decimal: ',', dateFormat: 'dmy' });
    const s = rowsFromCSV(csv, p);
    expect(s.rows.map((r) => r.amount)).toEqual([-1_250_000, 45_000_000, -300_000, -300_000]);
    expect(new Set(s.rows.map((r) => r.ref)).size).toBe(4);
    expect(s.errors).toHaveLength(1);
  });

  it('the same file twice gives 0 new rows; hand-logged movements match', () => {
    const p = guessPreset(csv);
    const rows = rowsFromCSV(csv, p).rows;
    const handLogged = tx({ kind: 'expense', date: '2026-11-02', from: { accountId: 'chk' }, amount: crc(12_500), categoryId: 'groc', description: 'super' });
    const first = planRows(rows, chk, [handLogged]);
    expect(first.map((x) => x.status)).toEqual(['match', 'new', 'new', 'new']);
    const added = first.filter((x) => x.status === 'new').map((x, i) => rowToTx(x.row, { acc: chk, categories: cats, txs: [handLogged], rules: [], id: `n${i}`, now: 0 }));
    expect(added[0]!.kind).toBe('income');
    expect(added.every((t) => t.reviewed === false && t.importRef)).toBe(true);
    const second = planRows(rowsFromCSV(csv, p).rows, chk, [handLogged, ...added]);
    expect(second.filter((x) => x.status === 'new')).toHaveLength(0);
  });

  it('rules run on import and the usual category is reused', () => {
    const history = tx({ kind: 'expense', date: '2026-10-01', from: { accountId: 'chk' }, amount: 100, categoryId: 'food', description: 'SODA TICA' });
    const row = { line: 1, date: '2026-11-04', amount: -300_000, description: 'SODA TICA', ref: 'h:x' };
    const t1 = rowToTx(row, { acc: chk, categories: cats, txs: [history, { ...history, id: 'h2' }, { ...history, id: 'h3' }], rules: [], id: 'a', now: 0 });
    expect(t1.kind === 'expense' && t1.categoryId).toBe('food');
    const t2 = rowToTx(row, { acc: chk, categories: cats, txs: [], rules: [rule('r', { triggers: [{ field: 'description', op: 'contains', value: 'soda' }], actions: [{ type: 'tag', tag: 'soda' }] })], id: 'b', now: 0 });
    expect(t2.kind === 'expense' && t2.categoryId).toBe('other');
    expect(t2.tags).toContain('soda');
  });

  it('reads OFX, with FITIDs and the ledger balance', () => {
    const ofx = `OFXHEADER:100\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>CRC\n<BANKTRANLIST>\n<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261103120000<TRNAMT>-12500.00<FITID>A1<NAME>SUPER</STMTTRN>\n<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261104<TRNAMT>450000<FITID>A2<NAME>SALARIO<MEMO>QUINCENA</STMTTRN>\n</BANKTRANLIST><LEDGERBAL><BALAMT>437500.00<DTASOF>20261130</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
    expect(isOFX(ofx)).toBe(true);
    const s = parseOFX(ofx);
    expect(s.rows.map((r) => [r.date, r.amount, r.ref])).toEqual([['2026-11-03', -1_250_000, 'fit:A1'], ['2026-11-04', 45_000_000, 'fit:A2']]);
    expect(s.rows[1]!.description).toBe('SALARIO — QUINCENA');
    expect(s.balance).toEqual({ amount: 43_750_000, date: '2026-11-30' });
    expect(s.currency).toBe('CRC');
  });

  it('a payment on a card statement is skipped, not imported as income', () => {
    const card = account('card', 'credit_card');
    const plan = planRows([{ line: 1, date: '2026-11-10', amount: 5_000_000, description: 'SU PAGO GRACIAS', ref: 'x' }], card, []);
    expect(plan[0]!.status).toBe('skip');
  });
});

describe('finder', () => {
  it('combines text, amount, account and flags', () => {
    const a = { ...tx({ kind: 'expense', date: '2026-11-01', from: { accountId: 'chk' }, amount: crc(5_000), categoryId: 'groc', description: 'Automercado' }), reviewed: false, importRef: 'h' } as Transaction;
    const b = tx({ kind: 'expense', date: '2026-11-02', from: { accountId: 'card' }, amount: crc(50_000), categoryId: 'food', description: 'Restaurante' });
    expect(findTxs([a, b], { ...EMPTY_FILTER, q: 'automer' }).map((t) => t.id)).toEqual([a.id]);
    expect(findTxs([a, b], { ...EMPTY_FILTER, min: crc(10_000) }).map((t) => t.id)).toEqual([b.id]);
    expect(findTxs([a, b], { ...EMPTY_FILTER, flags: ['to_review'] }).map((t) => t.id)).toEqual([a.id]);
    expect(findTxs([a, b], { ...EMPTY_FILTER, accountIds: ['card'] }).map((t) => t.id)).toEqual([b.id]);
    expect(findTxs([a, b], { ...EMPTY_FILTER, q: 'restaurante comida' }, () => 'comida')).toHaveLength(1);
  });
});
