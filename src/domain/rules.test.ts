import { describe, expect, it } from 'vitest';
import { averageLiving, debtStatus, monthlyFlows } from './ledger';
import { cardDebtSplit, classify, dueDateOf, flowContextFor, makeToCRC, ruleContextOf } from './rules';
import { account, crc, debt, tx } from '../test/factories';

const checking = account('checking', 'checking', crc(1_000_000));
const visa = account('visa', 'credit_card', -crc(500_000), { cardDueDay: 21 }); // owed ₡500k when tracking started
const lent = account('lent', 'receivable');
const savings = account('savings', 'goal_savings');
const usdCard = account('usd', 'credit_card', 0, { currency: 'USD' });
const accounts = [checking, visa, lent, savings, usdCard];
const her = debt('her', crc(500_000), { kind: 'family' });
const bank = debt('bank', crc(1_000_000), { kind: 'bank' });
const C = { accountId: 'checking' }, V = { accountId: 'visa' }, HERS = { accountId: 'savings', potId: 'hers' };
const ctxFor = (txs: Parameters<typeof monthlyFlows>[0], rates = [{ date: '2026-11-01', sell: 50_000 }]) =>
  flowContextFor({ accounts, debts: [her, bank], rates, transactions: txs });

describe('the rule book: one type per movement', () => {
  const ctx = ruleContextOf(ctxFor([]));
  it('paying her back is money with a person, never spending', () => {
    expect(classify(tx({ kind: 'debt_payment', date: '2026-11-01', from: C, amount: crc(100_000), debtId: 'her', categoryId: 'x', interestPortion: 0 }), ctx)).toBe('person');
    expect(classify(tx({ kind: 'debt_draw', date: '2026-11-01', to: C, amount: crc(20_000), debtId: 'her' }), ctx)).toBe('person');
  });
  it('a bank loan payment is a loan', () => {
    expect(classify(tx({ kind: 'debt_payment', date: '2026-11-01', from: C, amount: crc(1), debtId: 'bank', categoryId: 'x', interestPortion: 0 }), ctx)).toBe('loan');
  });
  it('paying a card is a card payment, even without the old tag', () => {
    expect(classify(tx({ kind: 'transfer', date: '2026-11-01', from: C, to: V, amount: crc(1) }), ctx)).toBe('card_payment');
  });
  it('lending, stock, fees and corrections', () => {
    expect(classify(tx({ kind: 'transfer', date: '2026-11-01', from: C, to: { accountId: 'lent' }, amount: crc(1) }), ctx)).toBe('lent');
    expect(classify({ ...tx({ kind: 'expense', date: '2026-11-01', from: C, amount: crc(1), categoryId: 'x' }), tags: ['investment'] }, ctx)).toBe('stock');
    expect(classify({ ...tx({ kind: 'expense', date: '2026-11-01', from: V, amount: crc(1), categoryId: 'x' }), tags: ['card-charge'] }, ctx)).toBe('cost_of_debt');
    expect(classify(tx({ kind: 'adjustment', date: '2026-11-01', side: C, signedAmount: 5, reason: 'x' }), ctx)).toBe('correction');
  });
});

describe('dollars are converted, not dropped', () => {
  it('uses the movement’s own rate, else the closest earlier BCCR rate', () => {
    const { toCRC } = makeToCRC([{ date: '2026-11-01', sell: 50_000 }, { date: '2026-11-10', sell: 51_000 }]);
    expect(toCRC(1000, { currency: 'USD', date: '2026-11-05' })).toBe(500_000); // $10 → ₡5,000
    expect(toCRC(1000, { currency: 'USD', date: '2026-11-12' })).toBe(510_000);
    expect(toCRC(1000, { currency: 'USD', date: '2026-10-01' })).toBe(500_000); // before any rate: the first known
    expect(makeToCRC([]).toCRC(1000, { currency: 'USD', date: '2026-11-05' })).toBeUndefined();
  });
  it('a purchase on a dollar card counts as living costs in colones', () => {
    const txs = [{ ...tx({ kind: 'expense', date: '2026-11-03', from: { accountId: 'usd' }, amount: 1000, categoryId: 'food' }), currency: 'USD' as const }];
    expect(monthlyFlows(txs, ctxFor(txs)).get('2026-11')!.expenses).toBe(500_000);
  });
  it('without any rate it is reported, not silently lost', () => {
    const txs = [{ ...tx({ kind: 'expense', date: '2026-11-03', from: { accountId: 'usd' }, amount: 1000, categoryId: 'food' }), currency: 'USD' as const }];
    expect(monthlyFlows(txs, ctxFor(txs, [])).get('2026-11')!.unconverted).toBe(1);
  });
});

describe('cards: the bank pays the oldest balance first', () => {
  it('due on the 21st of the next month', () => {
    expect(dueDateOf('2026-11')).toBe('2026-12-21');
    expect(dueDateOf('2026-12')).toBe('2027-01-21');
    expect(dueDateOf('2027-01', 31)).toBe('2027-02-28');
  });

  it('what you owed when you started is old debt; a payment pays it first', () => {
    const txs = [
      tx({ kind: 'expense', date: '2026-11-05', from: V, amount: crc(100_000), categoryId: 'food' }),
      tx({ id: 'p1', kind: 'transfer', date: '2026-11-20', from: C, to: V, amount: crc(150_000) }),
    ];
    const s = cardDebtSplit(accounts, txs).byTx.get('p1')!;
    expect(s.old).toBe(crc(150_000));
    expect(s.preApp).toBe(crc(150_000));
    expect(s.recent).toBe(0);
  });

  it('a purchase unpaid after its due date becomes old debt', () => {
    const fresh = account('fresh', 'credit_card', 0);
    const F = { accountId: 'fresh' };
    const txs = [
      tx({ kind: 'expense', date: '2026-10-05', from: F, amount: crc(80_000), categoryId: 'food' }),
      tx({ id: 'onTime', kind: 'transfer', date: '2026-11-15', from: C, to: F, amount: crc(30_000) }), // before Nov 21: recent
      tx({ id: 'late', kind: 'transfer', date: '2026-11-25', from: C, to: F, amount: crc(30_000) }),   // after Nov 21: old
    ];
    const r = cardDebtSplit([fresh, checking], txs);
    expect(r.byTx.get('onTime')).toEqual({ recent: crc(30_000), old: 0, preApp: 0 });
    expect(r.byTx.get('late')).toEqual({ recent: 0, old: crc(30_000), preApp: 0 });
    expect(r.months.find((m) => m.month === '2026-11')!.oldEnd).toBe(crc(20_000));
  });
});

describe('month totals (the metric dictionary)', () => {
  it('paying her back: never living costs; free cash falls once', () => {
    const txs = [
      tx({ kind: 'income', date: '2026-11-15', to: C, amount: crc(500_000), categoryId: 'salary' }),
      tx({ kind: 'expense', date: '2026-11-16', from: C, amount: crc(50_000), categoryId: 'food' }),
      tx({ kind: 'debt_payment', date: '2026-11-17', from: C, amount: crc(100_000), debtId: 'her', categoryId: 'loan-her', interestPortion: 0 }),
    ];
    const f = monthlyFlows(txs, ctxFor(txs)).get('2026-11')!;
    expect(f.expenses).toBe(crc(50_000));
    expect(f.peoplePaid).toBe(crc(100_000));
    expect(f.oldDebtPaid).toBe(0); // people are their own line
    expect(f.freeCash).toBe(crc(350_000));
  });

  it('money she gave you raises what you owe her, and is not income', () => {
    const txs = [tx({ kind: 'debt_draw', date: '2026-11-10', to: C, amount: crc(90_000), debtId: 'her' })];
    const f = monthlyFlows(txs, ctxFor(txs)).get('2026-11')!;
    expect(f.income).toBe(0);
    expect(f.peopleReceived).toBe(crc(90_000));
    expect(debtStatus(her, txs).balance).toBe(crc(590_000));
  });

  it('paying old card debt is not living costs; a card purchase is counted once', () => {
    const fresh = account('fresh', 'credit_card', 0);
    const F = { accountId: 'fresh' };
    const all = [fresh, checking];
    const txs = [
      tx({ kind: 'expense', date: '2026-10-05', from: F, amount: crc(80_000), categoryId: 'food' }),
      tx({ kind: 'transfer', date: '2026-11-25', from: C, to: F, amount: crc(80_000) }), // late: old debt
    ];
    const flows = monthlyFlows(txs, flowContextFor({ accounts: all, transactions: txs }));
    expect(flows.get('2026-10')!.expenses).toBe(crc(80_000));
    expect(flows.get('2026-10')!.freeCash).toBe(-crc(80_000));
    const nov = flows.get('2026-11')!;
    expect(nov.expenses).toBe(0);
    expect(nov.cardPaidOld).toBe(crc(80_000)); // shown as old debt paid
    expect(nov.freeCash).toBe(0);              // but not subtracted again
  });

  it('paying debt from before you tracked the card does use your free cash', () => {
    const txs = [tx({ kind: 'transfer', date: '2026-11-10', from: C, to: V, amount: crc(100_000) })];
    const f = monthlyFlows(txs, ctxFor(txs)).get('2026-11')!;
    expect(f.oldDebtPaid).toBe(crc(100_000));
    expect(f.freeCash).toBe(-crc(100_000));
  });

  it('paying her from the Hers fund was already counted when it was saved', () => {
    const txs = [
      tx({ kind: 'savings', direction: 'deposit', date: '2026-11-05', from: C, to: HERS, amount: crc(100_000), categoryId: 'sav-hers' }),
      tx({ kind: 'debt_payment', date: '2026-11-20', from: HERS, amount: crc(100_000), debtId: 'her', categoryId: 'loan-her', interestPortion: 0 }),
    ];
    const f = monthlyFlows(txs, ctxFor(txs)).get('2026-11')!;
    expect(f.expenses).toBe(0);
    expect(f.freeCash).toBe(-crc(100_000));
  });

  it('average living costs: the 3 months before', () => {
    const txs = ['2026-08', '2026-09', '2026-10', '2026-11'].map((m, i) => tx({ kind: 'expense', date: `${m}-10`, from: C, amount: crc(100_000 * (i + 1)), categoryId: 'food' }));
    expect(averageLiving(monthlyFlows(txs, ctxFor(txs)), '2026-11')).toBe(crc(200_000));
  });

  it('a "Credit card payment" expense from your account is paying old card debt, not living costs', () => {
    const txs = [
      tx({ kind: 'expense', date: '2026-11-05', from: C, amount: crc(150_000), categoryId: 'ccpay' }),
      tx({ kind: 'expense', date: '2026-11-06', from: C, amount: crc(30_000), categoryId: 'food' }),
    ];
    const ctx = flowContextFor({ accounts, categories: [{ id: 'ccpay', name: 'Credit card payment' }, { id: 'food', name: 'Food' }], transactions: txs });
    expect(classify(txs[0]!, ruleContextOf(ctx))).toBe('card_payment');
    const f = monthlyFlows(txs, ctx).get('2026-11')!;
    expect(f.expenses).toBe(crc(30_000));
    expect(f.oldDebtPaid).toBe(crc(150_000));
    expect(f.freeCash).toBe(-crc(180_000)); // the money still left your account
  });
});
