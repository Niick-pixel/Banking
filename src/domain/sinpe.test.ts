import { describe, expect, it } from 'vitest';
import { planAlert, merchantName, type BankAlert } from './bankalerts';
import { isSinpeTp, planSinpeIn, sinpeAccount, transportCategory, SINPE_IN, SINPE_OUT, type SinpeContext } from './sinpe';
import { TransactionSchema, type Category, type Lending } from './schemas';
import { account, crc, debt, tx } from '../test/factories';

// Fictional people and numbers throughout.
const chk = account('chk', 'checking', crc(500_000));
const rec = { ...account('rec', 'receivable'), isLiquid: false };
const cats = [{ id: 'pay', name: 'Salary', group: 'Income', archived: false }, { id: 'side', name: 'Side jobs', group: 'Income', archived: false }, { id: 'bus', name: 'Bus & transport', group: 'Living', archived: false }] as Category[];
const lending = (id: string, person: string, description = ''): Lending => ({ id, person, description, currency: 'CRC', lentOn: '2026-11-01', status: 'open', notes: '', createdAt: 0, updatedAt: 0 });
const lent = (lendingId: string, amount: number) => tx({ kind: 'transfer', date: '2026-11-01', from: { accountId: 'chk' }, to: { accountId: 'rec' }, amount, lendingId, description: 'Lent' });
const sinpe = (p: Partial<BankAlert> = {}): BankAlert => ({ id: 'sinpe:2026121500001', merchant: 'Sam cena', place: '8******1', at: '2026-12-15T09:05', brand: 'SINPE Móvil', last4: '', authorization: '', reference: '2026121500001', kind: SINPE_IN, currency: 'CRC', amount: crc(12_500), subject: '', ...p });
const ctx = (extra: Partial<SinpeContext> = {}): SinpeContext => ({
  accounts: [chk, rec], categories: cats, debts: [], today: '2026-12-15', now: 1,
  lendings: [lending('l-sam', 'Sam', 'Dinner'), lending('l-alex', 'Alex Mora', 'Concert tickets')],
  transactions: [lent('l-sam', crc(12_500)), lent('l-alex', crc(30_000))], ...extra,
});
const valid = (t: unknown) => expect(TransactionSchema.safeParse(t).error?.issues ?? []).toEqual([]);

describe('SINPE Móvil money in', () => {
  it('the memo names someone who owes exactly that: logged as their repayment', () => {
    const p = planSinpeIn(sinpe(), ctx());
    expect(p.action).toBe('log');
    if (p.action !== 'log') return;
    expect(p.tx).toMatchObject({ kind: 'transfer', from: { accountId: 'rec' }, to: { accountId: 'chk' }, amount: crc(12_500), lendingId: 'l-sam', date: '2026-12-15', description: 'Sam paid back' });
    expect(p.tx.tags).toEqual(expect.arrayContaining(['lending', 'bank-alert', 'sinpe']));
    expect(p.tx.notes).toContain('Ref. 2026121500001');
    valid(p.tx);
  });
  it('a part payment, or a name without the amount, waits for one tap with the person chosen', () => {
    const part = planSinpeIn(sinpe({ amount: crc(5_000) }), ctx());
    expect(part.action).toBe('choose');
    if (part.action !== 'choose') return;
    expect(part.suggested).toBe('lend:l-sam');
    expect(part.why).toContain('probably Sam paid back');
    for (const o of part.options) valid(o.tx);
  });
  it('matches by first name and by what it was for, as whole words', () => {
    const p = planSinpeIn(sinpe({ merchant: 'entradas concert', amount: crc(30_000) }), ctx());
    expect(p.action === 'choose' && p.suggested).toBe('lend:l-alex'); // exact amount + "concert"
    const q = planSinpeIn(sinpe({ merchant: 'Samsung', amount: crc(12_500) }), ctx());
    expect(q.action).toBe('choose'); // "Samsung" is not Sam, so not certain
  });
  it('no name, no exact amount, no history: nothing is chosen for you', () => {
    const p = planSinpeIn(sinpe({ merchant: 'Logo diseño', amount: crc(1_000) }), ctx());
    expect(p.action).toBe('choose');
    if (p.action === 'choose') { expect(p.suggested).toBeUndefined(); expect(p.why).toBe('“Logo diseño”: what was it?'); }
  });
  it('two people owing the same amount with no name: your call', () => {
    const p = planSinpeIn(sinpe({ merchant: '', amount: crc(10_000) }), ctx({ transactions: [lent('l-sam', crc(10_000)), lent('l-alex', crc(10_000))] }));
    expect(p.action).toBe('choose');
    if (p.action === 'choose') expect(p.why).toContain('No memo');
  });
  it('someone you owe sending money raises the debt, never income', () => {
    const gf = debt('gf', crc(100_000), { creditor: 'Robin - laptop payoff' });
    const p = planSinpeIn(sinpe({ merchant: 'de Robin', amount: crc(20_000) }), ctx({ lendings: [], transactions: [], debts: [gf] }));
    expect(p.action).toBe('choose');
    if (p.action !== 'choose') return;
    expect(p.suggested).toBe('debt:gf');
    const o = p.options.find((x) => x.id === 'debt:gf')!;
    expect(o.tx).toMatchObject({ kind: 'debt_draw', to: { accountId: 'chk' }, debtId: 'gf', description: 'From Robin' });
    expect(o.label).toContain('120,000');
    valid(o.tx);
  });
  it('otherwise it offers income, in the category your history suggests', () => {
    const history = [tx({ kind: 'income', date: '2026-11-20', to: { accountId: 'chk' }, amount: crc(8_000), categoryId: 'side', description: 'Diseño logo' })];
    const p = planSinpeIn(sinpe({ merchant: 'diseño logo', amount: crc(8_000) }), ctx({ lendings: [], transactions: history }));
    expect(p.action === 'choose' && p.suggested).toBe('income:side');
    if (p.action === 'choose') valid(p.options.find((o) => o.id === 'income:side')!.tx);
  });
  it('already logged by hand (same amount into that account within two days): not twice', () => {
    const mine = tx({ kind: 'income', date: '2026-12-14', to: { accountId: 'chk' }, amount: crc(12_500), categoryId: 'side', description: 'Sam' });
    expect(planSinpeIn(sinpe(), ctx({ transactions: [...ctx().transactions, mine] })).action).toBe('duplicate');
  });
  it('dollars only match dollar lendings', () => {
    const p = planSinpeIn(sinpe({ currency: 'USD', amount: 1_250_000 }), ctx({ accounts: [chk, rec, { ...account('usd', 'checking'), currency: 'USD' }] }));
    expect(p.action === 'choose' && p.options.some((o) => o.id.startsWith('lend:'))).toBe(false);
  });
});

describe('which account SINPE Móvil lands in', () => {
  it('the one you marked; else your only checking account in that currency', () => {
    const other = account('chk2', 'checking');
    expect(sinpeAccount([chk, other], 'CRC')).toBeUndefined();
    expect(sinpeAccount([chk, { ...other, sinpeMovil: true }], 'CRC')?.id).toBe('chk2');
    expect(sinpeAccount([chk, account('sav', 'savings')], 'CRC')?.id).toBe('chk');
    expect(planSinpeIn(sinpe(), ctx({ accounts: [chk, other, rec] }))).toEqual({ action: 'review', why: 'Which account is your SINPE Móvil number linked to?' });
  });
});

describe('through the alert planner', () => {
  it('SINPE Móvil goes to the SINPE planner; sending money waits for you', () => {
    const extras = { lendings: ctx().lendings, debts: [], today: '2026-12-15' };
    expect(planAlert(sinpe(), [chk, rec], ctx().transactions, cats, 1, extras).action).toBe('log');
    const out = planAlert(sinpe({ kind: SINPE_OUT, merchant: 'alquiler' }), [chk, rec], [], cats, 1, extras);
    expect(out).toMatchObject({ action: 'review', why: 'Sent by SINPE Móvil (“alquiler”): log who it went to.' });
  });
  it('SINPE-TP card charges are bus or train fares', () => {
    expect(isSinpeTp('SINPE TP')).toBe(true);
    expect(isSinpeTp('Sinpe-TP')).toBe(true);
    expect(isSinpeTp('SINPE MOVIL')).toBe(false);
    expect(merchantName('SINPE TP')).toBe('Bus / train fare');
    expect(transportCategory(cats)?.id).toBe('bus');
    const visa = { ...account('visa', 'checking'), cardLast4: '4321' };
    const fare = { id: 'bac:7:8', merchant: 'SINPE TP', place: 'SAN JOSE, Costa Rica', at: '2026-12-18T07:40', brand: 'VISA', last4: '4321', authorization: '7', reference: '8', kind: 'COMPRA', currency: 'CRC', amount: crc(650), subject: '' };
    const first = planAlert(fare, [visa], [], cats);
    expect(first).toMatchObject({ action: 'review', categoryId: 'bus', why: 'A bus or train fare (SINPE-TP): Bus & transport?' });
    // Once a few fares are filed, the next one is logged by itself.
    const filed = [1, 2, 3, 4].map((i) => tx({ kind: 'expense', date: `2026-12-1${i}`, from: { accountId: 'visa' }, amount: crc(650), categoryId: 'bus', description: 'Bus / train fare' }));
    const next = planAlert({ ...fare, id: 'bac:9:9', at: '2026-12-19T07:45' }, [visa], filed, cats);
    expect(next.action).toBe('log');
    if (next.action === 'log') { expect(next.tx).toMatchObject({ description: 'Bus / train fare', categoryId: 'bus' }); valid(next.tx); }
  });
});
