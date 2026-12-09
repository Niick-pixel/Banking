import { describe, expect, it } from 'vitest';
import { merchantName, planAlert, type BankAlert } from './bankalerts';
import { TransactionSchema, type Category } from './schemas';
import { account, crc, tx } from '../test/factories';

const visa = { ...account('visa', 'credit_card'), name: 'BAC Visa', cardLast4: '1234' };
const visaUsd = { ...account('visa-usd', 'credit_card'), currency: 'USD' as const, cardLast4: '1234' };
const cats = [{ id: 'food', name: 'Groceries', group: 'Living', archived: false }, { id: 'fun', name: 'Eating out', group: 'Discretionary', archived: false }] as Category[];
const alert = (p: Partial<BankAlert> = {}): BankAlert => ({ id: 'bac:1:2', merchant: 'SUPER EJEMPLO CENTRO', place: 'SAN JOSE, Costa Rica', at: '2026-12-09T18:05', brand: 'VISA', last4: '1234', authorization: '1', reference: '2', kind: 'COMPRA', currency: 'CRC', amount: crc(23_450), subject: '', ...p });
const history = [1, 2, 3, 4].map((i) => tx({ kind: 'expense', date: `2026-11-0${i}`, from: { accountId: 'visa' }, amount: crc(10_000 + i), categoryId: 'food', description: 'Super Ejemplo Centro' }));

describe('BAC alerts → movements', () => {
  it('a known place on a known card is logged for you, as a valid movement', () => {
    const p = planAlert(alert(), [visa, visaUsd], history, cats);
    expect(p.action).toBe('log');
    if (p.action !== 'log') return;
    expect(p.tx).toMatchObject({ kind: 'expense', date: '2026-12-09', amount: crc(23_450), from: { accountId: 'visa' }, categoryId: 'food', description: 'Super Ejemplo Centro' });
    expect(TransactionSchema.safeParse(p.tx).success).toBe(true);
  });
  it('dollar charges go to the dollar side of the same card', () => {
    const p = planAlert(alert({ currency: 'USD', amount: 1106, merchant: 'NEW PLACE' }), [visa, visaUsd], [], cats);
    expect(p.action).toBe('review');
    expect(p.action === 'review' && p.account?.id).toBe('visa-usd');
  });
  it('already logged by hand → not logged twice', () => {
    const mine = tx({ kind: 'expense', date: '2026-12-08', from: { accountId: 'visa' }, amount: crc(23_450), categoryId: 'food', description: 'super' });
    expect(planAlert(alert(), [visa], [...history, mine], cats).action).toBe('duplicate');
  });
  it('unknown card, new place, refunds and cash withdrawals wait for you', () => {
    expect(planAlert(alert({ last4: '9999' }), [visa], history, cats)).toMatchObject({ action: 'review', why: 'Which account is VISA ••9999?' });
    expect(planAlert(alert({ merchant: 'SOMEWHERE NEW' }), [visa], history, cats).action).toBe('review');
    expect(planAlert(alert({ kind: 'DEVOLUCION' }), [visa], history, cats).action).toBe('review');
    expect(planAlert(alert({ kind: 'RETIRO' }), [visa], history, cats).action).toBe('review');
  });
  it('merchant names read like people write them', () => {
    expect(merchantName('DLC* COMIDA EJEMPLO')).toBe('Comida Ejemplo');
    expect(merchantName('TIENDA DE PRUEBA')).toBe('Tienda De Prueba');
  });
});
