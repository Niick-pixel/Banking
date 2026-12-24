import { describe, expect, it } from 'vitest';
import { findDate, findTime, parseAlertText, parseNumber, patternLabel, planPaste, type ParsedAlert } from './pastealert';
import type { Category } from './schemas';
import { account, crc, tx } from '../test/factories';

// Every name, place, number and card below is made up.
const TODAY = '2026-12-24';
const parse = (s: string) => parseAlertText(s, TODAY)!;

describe('amounts as Costa Rican banks write them', () => {
  it('reads both decimal styles, thousands and whole numbers', () => {
    expect(parseNumber('12.345,67')).toBe(1_234_567);
    expect(parseNumber('12,345.67')).toBe(1_234_567);
    expect(parseNumber('12.345')).toBe(1_234_500);
    expect(parseNumber('12,345')).toBe(1_234_500);
    expect(parseNumber('1.234.567,00')).toBe(123_456_700);
    expect(parseNumber('5000')).toBe(500_000);
    expect(parseNumber('12.5')).toBe(1250);
    expect(parseNumber('12,34')).toBe(1234);
  });
  it('refuses what is not one number', () => {
    expect(parseNumber('1.2.3')).toBeNull();
    expect(parseNumber('12,3456')).toBeNull();
    expect(parseNumber('0')).toBeNull();
    expect(parseNumber('abc')).toBeNull();
  });
  it('finds the currency from ₡, ¢, CRC, colones, $, US$, USD and dólares', () => {
    expect(parse('Compra por ₡12.345,00 en TIENDA UNO')).toMatchObject({ amount: 1_234_500, currency: 'CRC' });
    expect(parse('Compra por ¢8.900 en TIENDA UNO')).toMatchObject({ amount: 890_000, currency: 'CRC' });
    expect(parse('Monto: CRC 23,450.50')).toMatchObject({ amount: 2_345_050, currency: 'CRC' });
    expect(parse('Pago de 15.000,00 colones en LAVANDERIA AZUL')).toMatchObject({ amount: 1_500_000, currency: 'CRC' });
    expect(parse('Purchase of $12.34 at CAFE PRUEBA')).toMatchObject({ amount: 1234, currency: 'USD' });
    expect(parse('Compra por US$ 40.00 en HOTEL FICTICIO')).toMatchObject({ amount: 4000, currency: 'USD' });
    expect(parse('Monto: USD 11.06')).toMatchObject({ amount: 1106, currency: 'USD' });
    expect(parse('le transfirió 40.00 dólares')).toMatchObject({ amount: 4000, currency: 'USD' });
  });
  it('skips the balance and the limit', () => {
    expect(parse('Saldo disponible ₡250.000,00. Compra por ₡3.500,00 en SODA LA PRUEBA').amount).toBe(350_000);
  });
  it('no amount: nothing parsed', () => {
    expect(parseAlertText('Hola, ¿cómo estás? Nos vemos mañana.', TODAY)).toBeNull();
    expect(parseAlertText('', TODAY)).toBeNull();
  });
});

describe('dates and times', () => {
  it('reads the usual date shapes', () => {
    expect(findDate('el 15/12/2026 a las 09:05', TODAY)).toBe('2026-12-15');
    expect(findDate('Fecha: 03-11-26', TODAY)).toBe('2026-11-03');
    expect(findDate('2026-12-01T10:00', TODAY)).toBe('2026-12-01');
    expect(findDate('Fecha: Dic 9, 2026, 18:05', TODAY)).toBe('2026-12-09');
    expect(findDate('Dec 9, 2026', TODAY)).toBe('2026-12-09');
    expect(findDate('el 24 de diciembre de 2026', TODAY)).toBe('2026-12-24');
    expect(findDate('24-DIC-2026', TODAY)).toBe('2026-12-24');
    expect(findDate('el 7 set 2026', TODAY)).toBe('2026-09-07');
  });
  it('a day without a year is this year, or last year if that would be in the future', () => {
    expect(findDate('Compra 20/12 ₡1.000', TODAY)).toBe('2026-12-20');
    expect(findDate('Compra 30/12 ₡1.000', TODAY)).toBe('2025-12-30');
    expect(findDate('compra hoy', TODAY)).toBe(TODAY);
    expect(findDate('compra de ayer', TODAY)).toBe('2026-12-23');
  });
  it('does not read an amount as a date, and refuses impossible days', () => {
    expect(findDate('por ₡12.345,00', TODAY)).toBe('');
    expect(findDate('31/02/2026', TODAY)).toBe('');
  });
  it('reads 24-hour and a.m./p.m. times', () => {
    expect(findTime('a las 14:32')).toBe('14:32');
    expect(findTime('9:05 p. m.')).toBe('21:05');
    expect(findTime('12:10 am')).toBe('00:10');
    expect(findTime('sin hora')).toBe('');
  });
});

describe('alert wordings', () => {
  it('BAC email body (copied table)', () => {
    const p = parse('Hola ANA PRUEBA\nA continuación le detallamos la transacción realizada:\n| Comercio: | DLC* COMIDA EJEMPLO |\n| Ciudad y país: | SAN JOSE, Costa Rica |\n| Fecha: | Jun 11, 2026, 15:47 |\n| VISA: | ************1234 |\n| Autorización: | 111222 |\n| Referencia: | 333444555 |\n| Tipo de Transacción: | COMPRA |\n| Monto: | USD 11.06 |');
    expect(p).toMatchObject({ pattern: 'bac-email', kind: 'expense', amount: 1106, currency: 'USD', date: '2026-06-11', time: '15:47', merchant: 'DLC* COMIDA EJEMPLO', last4: '1234', authorization: '111222', reference: '333444555' });
    expect(p.missing).toEqual([]);
    expect(p.confidence).toBe(1);
  });
  it('BAC email pasted as HTML', () => {
    const p = parse('<table><tr><td>Comercio:</td><td>SUPER &amp; MAS CENTRO</td></tr><tr><td>Fecha:</td><td>Dec 9, 2026, 18:05</td></tr><tr><td>MASTER</td><td>************0000</td></tr><tr><td>Monto:</td><td>CRC 23,450.50</td></tr></table>');
    expect(p).toMatchObject({ pattern: 'bac-email', merchant: 'SUPER & MAS CENTRO', amount: 2_345_050, date: '2026-12-09', last4: '0000' });
  });
  it('BCR-style SMS', () => {
    const p = parse('BCR: Compra aprobada por ₡12.345,00 en SUPER LA ESQUINA con tarjeta ****1234 el 20/12/2026 13:05.');
    expect(p).toMatchObject({ pattern: 'card', bank: 'BCR', kind: 'expense', amount: 1_234_500, merchant: 'SUPER LA ESQUINA', last4: '1234', date: '2026-12-20', time: '13:05' });
  });
  it('Banco Nacional-style notification', () => {
    const p = parse('Banco Nacional informa: Transacción en FARMACIA EJEMPLO por CRC 7,850.00 con su tarjeta terminada en 0000 el 22-12-2026 a las 08:15.');
    expect(p).toMatchObject({ bank: 'Banco Nacional', merchant: 'FARMACIA EJEMPLO', amount: 785_000, currency: 'CRC', last4: '0000', date: '2026-12-22', time: '08:15' });
  });
  it('Promerica-style, dollars', () => {
    const p = parse('Promerica: Se realizó una compra con su tarjeta VISA 1234 por $25.99 en TIENDA DIGITAL PRUEBA el 21/12/2026.');
    expect(p).toMatchObject({ bank: 'Promerica', amount: 2599, currency: 'USD', merchant: 'TIENDA DIGITAL PRUEBA', last4: '1234' });
  });
  it('Davivienda-style, online purchase', () => {
    const p = parse('Davivienda: Compra en línea por ₡4.990,00 en STREAMING FICTICIO. Tarjeta XXXX1234. 23/12/2026 22:40');
    expect(p).toMatchObject({ bank: 'Davivienda', merchant: 'STREAMING FICTICIO', amount: 499_000, last4: '1234', date: '2026-12-23', time: '22:40' });
  });
  it('a merchant before the amount', () => {
    expect(parse('Compra en PANADERIA DEMO por ₡2.100').merchant).toBe('PANADERIA DEMO');
  });
  it('refunds and cash withdrawals', () => {
    expect(parse('Devolución por ₡5.000,00 en TIENDA UNO, tarjeta ****1234').kind).toBe('refund');
    const w = parse('Retiro de efectivo en cajero por ₡20.000 tarjeta ****1234 hoy');
    expect(w).toMatchObject({ kind: 'withdrawal', amount: 2_000_000, date: TODAY });
    expect(w.missing).not.toContain('place');
  });
  it('a bus or train fare (SINPE-TP) is a card charge, not SINPE Móvil', () => {
    const p = parse('Compra por ₡650,00 en SINPE TP tarjeta ****4321 18/12/2026 07:40');
    expect(p).toMatchObject({ pattern: 'card', merchant: 'SINPE TP', kind: 'expense' });
  });
  it('SINPE Móvil received: who, memo, reference', () => {
    const p = parse('SINPE Móvil: JUAN PRUEBA SOLANO le transfirió ₡5.000,00 por concepto de almuerzo. Ref. 2026122400001111 el 24/12/2026 12:30');
    expect(p).toMatchObject({ pattern: 'sinpe-in', kind: 'income', amount: 500_000, person: 'JUAN PRUEBA SOLANO', memo: 'almuerzo', reference: '2026122400001111', date: TODAY, time: '12:30' });
    expect(p.missing).toEqual([]);
  });
  it('SINPE Móvil received, BAC email sentence (no sender, a memo)', () => {
    const p = parse('BAC le comunica que recibió una transferencia SINPE MOVIL con el número de referencia 2026121512345000011112222 a su número de teléfono 8******1 por un monto de 12,500.00 Colones por concepto Sam, cena y taxi, la cual se aplicó correctamente el 15/12/2026 a las 09:05.');
    expect(p).toMatchObject({ pattern: 'sinpe-in', amount: 1_250_000, currency: 'CRC', memo: 'Sam, cena y taxi', date: '2026-12-15', time: '09:05', last4: '' });
  });
  it('SINPE Móvil received in dollars, phrased "recibiste … de"', () => {
    expect(parse('Recibiste $40.00 de MARIA EJEMPLO por SINPE Móvil')).toMatchObject({ pattern: 'sinpe-in', amount: 4000, currency: 'USD', person: 'MARIA EJEMPLO' });
  });
  it('SINPE Móvil sent', () => {
    const p = parse('Usted transfirió ₡15.000 a CARLOS FICTICIO por SINPE Móvil. Detalle: alquiler. 01/12/2026');
    expect(p).toMatchObject({ pattern: 'sinpe-out', kind: 'expense', amount: 1_500_000, person: 'CARLOS FICTICIO', memo: 'alquiler', date: '2026-12-01' });
  });
  it('says what is missing and is less sure', () => {
    const p = parse('Compra por ₡1.000');
    expect(p.missing).toEqual(['date', 'place', 'card']);
    expect(p.confidence).toBeLessThan(0.7);
    expect(patternLabel(p)).toBe('card alert');
  });
});

describe('into the form', () => {
  const visa = { ...account('visa', 'credit_card'), name: 'BAC Visa', cardLast4: '1234' };
  const visaUsd = { ...account('visa-usd', 'credit_card'), currency: 'USD' as const, cardLast4: '1234' };
  const checking = { ...account('chk', 'checking'), name: 'BCR checking', institution: 'BCR', sinpeMovil: true };
  const wallet = account('cash', 'cash');
  const accounts = [visa, visaUsd, checking, wallet];
  const cats = [
    { id: 'food', name: 'Groceries', group: 'Living', archived: false },
    { id: 'bus', name: 'Bus', group: 'Living', archived: false },
    { id: 'pay', name: 'Side jobs', group: 'Income', archived: false },
  ] as Category[];
  const history = [1, 2, 3, 4].map((i) => tx({ kind: 'expense', date: `2026-11-0${i}`, from: { accountId: 'visa' }, amount: crc(10_000 + i), categoryId: 'food', description: 'Super La Esquina' }));
  const ctx = { accounts, categories: cats, transactions: history, today: TODAY };
  const plan = (s: string) => planPaste(parse(s), ctx);

  it('a card purchase: account by last 4, category from history, a tidy name', () => {
    const f = plan('Compra por ₡12.345,00 en SUPER LA ESQUINA tarjeta ****1234 el 20/12/2026 13:05. Aut. 998877');
    expect(f).toMatchObject({ formKind: 'expense', amount: 1_234_500, currency: 'CRC', date: '2026-12-20', description: 'Super La Esquina', accountId: 'visa', categoryId: 'food' });
    expect(f.notes).toBe('From a pasted alert · at 13:05 · Aut. 998877');
    expect(f.missing).toEqual([]);
    expect(f.duplicate).toBeUndefined();
  });
  it('dollars go to the dollar side of the same card', () => {
    expect(plan('Compra por $9.99 en APP FICTICIA tarjeta ****1234').accountId).toBe('visa-usd');
  });
  it('the bank alone finds the account when only one names it', () => {
    expect(plan('BCR: Compra por ₡3.000 en SODA DEMO 20/12/2026').accountId).toBe('chk');
  });
  it('an unknown card leaves the account to you', () => {
    const f = plan('Compra por ₡3.000 en SODA DEMO tarjeta ****9999 20/12/2026');
    expect(f.accountId).toBeUndefined();
    expect(f.missing).toContain('account');
  });
  it('SINPE Móvil in lands in your SINPE account as income', () => {
    const f = plan('SINPE Móvil: ANA DEMO le transfirió ₡5.000 el 24/12/2026');
    expect(f).toMatchObject({ formKind: 'income', accountId: 'chk', description: 'From Ana Demo', date: TODAY });
    expect(f.notes).toContain('from Ana Demo');
  });
  it('SINPE Móvil sent comes out of your SINPE account', () => {
    expect(plan('Usted envió ₡2.000 a LUIS DEMO por SINPE Móvil hoy')).toMatchObject({ formKind: 'expense', accountId: 'chk', description: 'To Luis Demo' });
  });
  it('a fare picks your transport category the first time', () => {
    const f = plan('Compra por ₡650 en SINPE TP tarjeta ****1234 hoy');
    expect(f).toMatchObject({ description: 'Bus / train fare', categoryId: 'bus' });
  });
  it('a withdrawal is a move to your only cash account', () => {
    expect(plan('Retiro ATM por ₡20.000 tarjeta ****1234 hoy')).toMatchObject({ formKind: 'transfer', accountId: 'visa', toAccountId: 'cash', description: 'Cash withdrawal' });
  });
  it('no date in the alert: today, and it says so', () => {
    const f = plan('Compra por ₡3.000 en SODA DEMO tarjeta ****1234');
    expect(f.date).toBe(TODAY);
    expect(f.missing).toContain('date');
  });
  it('warns when the same amount is already logged a day either side', () => {
    const mine = tx({ kind: 'expense', date: '2026-12-19', from: { accountId: 'visa' }, amount: crc(12_345), categoryId: 'food', description: 'super' });
    const f = planPaste(parse('Compra por ₡12.345,00 en SUPER LA ESQUINA tarjeta ****1234 el 20/12/2026'), { ...ctx, transactions: [...history, mine] });
    expect(f.duplicate?.id).toBe(mine.id);
  });
  it('archived accounts and categories are never picked', () => {
    const f = planPaste(parse('Compra por ₡12.345,00 en SUPER LA ESQUINA tarjeta ****1234'), { ...ctx, accounts: [{ ...visa, archived: true }], categories: cats.map((c) => ({ ...c, archived: true })) });
    expect(f.accountId).toBeUndefined();
    expect(f.categoryId).toBeUndefined();
  });
  it('the parsed alert travels with the fill', () => {
    const p: ParsedAlert = parse('Compra por ₡1.000 en X DEMO');
    expect(planPaste(p, ctx).alert).toBe(p);
  });
});
