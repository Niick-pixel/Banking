// All statement text here is made up for the tests: fictional people, shops and card numbers.
import { describe, expect, it } from 'vitest';
import { layoutLines, parseCardStatement, sortStatement } from './pdfstatement';
import type { Account, Transaction } from './schemas';

const row = (date: string, desc: string, crc = '', usd = '') => `${date.padEnd(12)}${desc.padEnd(34)}${crc.padStart(16)}${usd.padStart(14)}`;

const BAC = [
  'BAC Credomatic                      Estado de cuenta',
  'Tarjeta: XXXX-XXXX-XXXX-4821        Titular: CLIENTE DE PRUEBA',
  'Periodo del 16/11/2026 al 15/12/2026',
  'Fecha de corte: 15/12/2026',
  row('Fecha', 'Concepto', 'Colones', 'Dólares'),
  row('18/11/2026', 'SUPER LA ESQUINA ESCAZU', '25,400.00'),
  row('20-NOV-26', 'GASOLINERA EL CRUCE', '32,000.50'),
  row('22/11/2026', 'STREAMFLIX.COM', '', '15.99'),
  row('01/12/2026', 'SU PAGO GRACIAS', '-150,000.00'),
  row('03/12/2026', 'DEVOLUCION TIENDA ROPA', '8,500.00-'),
  row('05/12/2026', 'COMISION POR RETIRO', '1,200.00'),
  'TARJETA ADICIONAL ****7310  NOMBRE DE PRUEBA',
  row('06/12/2026', 'FARMACIA CENTRAL', '12,750.00'),
  row('07/12/2026', 'SUPER LA ESQUINA ESCAZU', '25,400.00'),
  row('07/12/2026', 'SUPER LA ESQUINA ESCAZU', '25,400.00'),
  'SALDO AL CORTE                                              161,000.50         15.99',
  'Pago mínimo                                                  20,000.00',
];

describe('parseCardStatement (BAC layout)', () => {
  const st = parseCardStatement(BAC);
  it('finds the bank, the period and the cards', () => {
    expect(st.bank).toBe('BAC Credomatic');
    expect(st.period).toEqual({ from: '2026-11-16', to: '2026-12-15' });
    expect(st.cards).toEqual(['4821', '7310']);
  });
  it('reads each movement, with its currency by column', () => {
    expect(st.rows.map((r) => [r.date, r.description, r.amount, r.currency])).toEqual([
      ['2026-11-18', 'SUPER LA ESQUINA ESCAZU', -2_540_000, 'CRC'],
      ['2026-11-20', 'GASOLINERA EL CRUCE', -3_200_050, 'CRC'],
      ['2026-11-22', 'STREAMFLIX.COM', -1599, 'USD'],
      ['2026-12-01', 'SU PAGO GRACIAS', 15_000_000, 'CRC'],
      ['2026-12-03', 'DEVOLUCION TIENDA ROPA', 850_000, 'CRC'],
      ['2026-12-05', 'COMISION POR RETIRO', -120_000, 'CRC'],
      ['2026-12-06', 'FARMACIA CENTRAL', -1_275_000, 'CRC'],
      ['2026-12-07', 'SUPER LA ESQUINA ESCAZU', -2_540_000, 'CRC'],
      ['2026-12-07', 'SUPER LA ESQUINA ESCAZU', -2_540_000, 'CRC'],
    ]);
  });
  it('tags rows with the card that made them', () => {
    expect(st.rows.slice(0, 6).every((r) => r.last4 === '4821')).toBe(true);
    expect(st.rows.slice(6).every((r) => r.last4 === '7310')).toBe(true);
  });
  it('gives the same line twice two different refs, and the same refs every time', () => {
    const [a, b] = st.rows.slice(7);
    expect(a!.ref).not.toBe(b!.ref);
    expect(parseCardStatement(BAC).rows.map((r) => r.ref)).toEqual(st.rows.map((r) => r.ref));
  });
  it('reads the balance at the cut-off per currency and leaves totals out', () => {
    expect(st.balances).toEqual({ CRC: 16_100_050, USD: 1599 });
    expect(st.rows.some((r) => /saldo|m[ií]nimo/i.test(r.description))).toBe(false);
  });
});

describe('parseCardStatement (other layouts)', () => {
  it('reads explicit ₡ and US$ markers without column headings, and dates without a year', () => {
    const st = parseCardStatement([
      'Fecha de corte 10/01/2027',
      '28/12  UBER TRIP SAN JOSE        ₡4,350.00',
      '02/01  APP STORE                 US$2.99',
      '05/01  PAGO RECIBIDO             ₡50,000.00',
    ]);
    expect(st.rows.map((r) => [r.date, r.amount, r.currency])).toEqual([
      ['2026-12-28', -435_000, 'CRC'], ['2027-01-02', -299, 'USD'], ['2027-01-05', 5_000_000, 'CRC'],
    ]);
  });
  it('handles 1.234,56 amounts, Debits / Credits columns, a posting date and a reference number', () => {
    const r = (d: string, desc: string, deb = '', cred = '', bal = '') => `${d.padEnd(24)}${desc.padEnd(30)}${deb.padStart(14)}${cred.padStart(14)}${bal.padStart(14)}`;
    const st = parseCardStatement([
      'Banco Nacional de Costa Rica',
      'Movimientos en colones',
      r('Fecha', 'Descripción', 'Débitos', 'Créditos', 'Saldo'),
      r('03/11/26 04/11/26', '123456 CAFETERIA LA PLAZA', '3.250,00', '', '96.750,00'),
      r('09/11/26', 'ABONO SALARIO', '', '450.000,00', '546.750,00'),
      r('12-11-26', 'CARGO POR MEMBRESIA', '15.000,00', '', '531.750,00'),
    ]);
    expect(st.bank).toBe('Banco Nacional');
    expect(st.rows.map((x) => [x.date, x.description, x.amount, x.currency])).toEqual([
      ['2026-11-03', 'CAFETERIA LA PLAZA', -325_000, 'CRC'],
      ['2026-11-09', 'ABONO SALARIO', 45_000_000, 'CRC'],
      ['2026-11-12', 'CARGO POR MEMBRESIA', -1_500_000, 'CRC'],
    ]);
  });
  it('reads (1,000.00) and CR as credits, and keeps lines it cannot read aside', () => {
    const st = parseCardStatement([
      '14/10/2026 REVERSION CARGO DUPLICADO (1,000.00)',
      '15/10/2026 AJUSTE A FAVOR 500.00 CR',
      '16/10/2026 LINEA SIN MONTO PARA REVISAR',
    ]);
    expect(st.rows.map((x) => x.amount)).toEqual([100_000, 50_000]);
    expect(st.skipped).toHaveLength(1);
  });
});

describe('layoutLines', () => {
  it('joins items on one baseline in x order and keeps column positions', () => {
    const lines = layoutLines([
      { str: '15.99', x: 300, y: 700, w: 20 }, { str: '05/12/2026', x: 40, y: 700.8, w: 40 }, { str: 'STREAMFLIX', x: 100, y: 700, w: 50 },
      { str: 'Fecha', x: 40, y: 720, w: 20 }, { str: 'Dólares', x: 295, y: 720, w: 30 },
    ], 4.5);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^\s*Fecha\s+Dólares$/);
    expect(lines[1]!.indexOf('15.99')).toBe(Math.round(300 / 4.5));
    expect(lines[1]).toContain('05/12/2026');
  });
});

// ── Sorting ────────────────────────────────────────────────────────────────
const T = { createdAt: 0, updatedAt: 0 };
const acc = (id: string, currency: 'CRC' | 'USD', extra: Partial<Account> = {}): Account => ({ id, name: id, type: 'credit_card', currency, openingBalance: 0, openingDate: '2026-01-01', isLiquid: false, archived: false, ...T, ...extra } as Account);
const exp = (id: string, accountId: string, date: string, amount: number, description: string, currency = 'CRC'): Transaction => ({ id, kind: 'expense', date, dateEstimated: false, currency, amount, description, from: { accountId }, categoryId: 'food', tags: [], notes: '', reviewed: true, ...T } as unknown as Transaction);

describe('sortStatement', () => {
  const card = acc('card', 'CRC', { cardLast4: '4821', extraCards: [{ last4: '7310', holder: 'hers', name: 'Ana' }] });
  const cardUsd = acc('card-usd', 'USD', { cardLast4: '4821' });
  const txs = [
    exp('t1', 'card', '2026-11-19', 2_540_000, 'Super La Esquina'), // logged a day late: matched
    exp('t2', 'card', '2026-10-01', 3_000_000, 'Gasolinera El Cruce'),
    exp('t3', 'card', '2026-10-02', 1_000_000, 'Farmacia Central'),
    exp('t4', 'card', '2026-12-10', 999_00, 'Almuerzo que no está en el estado'),
  ];
  const st = parseCardStatement(BAC);

  it('matches what you logged, sorts the rest into new and check, and lists what the statement lacks', () => {
    const s = sortStatement(st, { account: card, accounts: [card, cardUsd], txs, rate: 500 });
    const by = (d: string) => s.rows.filter((r) => r.row.description === d);
    expect(by('SUPER LA ESQUINA ESCAZU').map((r) => r.group)).toEqual(['matched', 'check', 'check']);
    expect(by('GASOLINERA EL CRUCE')[0]!.group).toBe('new');
    expect(by('COMISION POR RETIRO')[0]!.reasons).toContain('A fee or interest');
    expect(by('FARMACIA CENTRAL')[0]!.group).toBe('new');
    expect(by('SU PAGO GRACIAS')[0]!.plan.status).toBe('skip');
    expect(s.missing.map((t) => t.id)).toEqual(['t4']);
  });
  it('sends dollar rows to the dollar side of the card, and extension-card rows to the card with their holder', () => {
    const s = sortStatement(st, { account: card, accounts: [card, cardUsd], txs, rate: 500 });
    const flix = s.rows.find((r) => r.row.description === 'STREAMFLIX.COM')!;
    expect(flix.account.id).toBe('card-usd');
    expect(flix.converted).toBeUndefined();
    const farm = s.rows.find((r) => r.row.description === 'FARMACIA CENTRAL')!;
    expect(farm.account.id).toBe('card');
    expect(farm.holder).toBe('Ana');
  });
  it('converts a dollar row on a colones-only card and flags it', () => {
    const s = sortStatement(st, { account: card, accounts: [card], txs, rate: 500 });
    const flix = s.rows.find((r) => r.row.description === 'STREAMFLIX.COM')!;
    expect(flix.stmt.amount).toBe(-1599 * 500);
    expect(flix.group).toBe('check');
    expect(flix.reasons[0]).toMatch(/dollars/);
  });
  it('flags a charge far above what you usually spend at a place', () => {
    const many = [...txs, exp('t5', 'card', '2026-09-01', 1_000_000, 'Super La Esquina'), exp('t6', 'card', '2026-08-01', 900_000, 'Super La Esquina')].filter((t) => t.id !== 't1');
    const big = parseCardStatement(['15/12/2026 SUPER LA ESQUINA ESCAZU 95,000.00']);
    const s = sortStatement(big, { account: card, accounts: [card], txs: many });
    expect(s.rows[0]!.reasons).toContain('Much more than you usually spend there');
  });
});
