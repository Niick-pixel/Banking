import { describe, expect, it } from 'vitest';
import { assigned, debtOrder, defaultCandidate, effectOf, proposeSplit, setLine, windfallCandidates, windfallMoves, type WindfallInput } from './windfallplan';
import { TransactionSchema, type Category, type Debt, type Transaction } from './schemas';

const inp = (over: Partial<WindfallInput> = {}): WindfallInput => ({
  amount: 800_000_00,
  debts: [
    { id: 'loan', name: 'Banco Ficticio loan', kind: 'debt', balance: 300_000_00, annualRateBps: 1800 },
    { id: 'card', name: 'Visa Demo', kind: 'card', balance: 150_000_00, annualRateBps: 4800 },
    { id: 'tia', name: 'Tía Ana', kind: 'family', balance: 100_000_00, annualRateBps: 0 },
  ],
  cushion: { label: 'Emergency fund', balance: 240_000_00, monthlyEssentials: 200_000_00, targetMonths: 3, to: { accountId: 'sav', potId: 'ef' } },
  goals: [{ id: 'g1', name: 'Laptop', target: 500_000_00, saved: 100_000_00, to: { accountId: 'sav', potId: 'lap' } }],
  funPct: 0.15,
  ...over,
});

describe('aguinaldo split', () => {
  it('pays debts highest rate first, family loans last among debts', () => {
    expect(debtOrder(inp().debts).map((d) => d.id)).toEqual(['card', 'loan', 'tia']);
  });
  it('sets the capped fun share apart first, then fills needs in order, and always adds up', () => {
    const lines = proposeSplit(inp());
    const by = Object.fromEntries(lines.map((l) => [l.id, l.amount]));
    expect(by.fun).toBe(120_000_00); // 15 % of 800k
    expect(by['debt:card']).toBe(150_000_00);
    expect(by['debt:loan']).toBe(300_000_00);
    expect(by['debt:tia']).toBe(100_000_00);
    expect(by.cushion).toBe(130_000_00); // what's left: 800 − 120 − 550
    expect(by['goal:g1']).toBe(0);
    expect(assigned(lines)).toBe(800_000_00);
  });
  it('sends what is left after every need to the cushion', () => {
    const lines = proposeSplit(inp({ amount: 2_000_000_00 }));
    const by = Object.fromEntries(lines.map((l) => [l.id, l.amount]));
    expect(by['goal:g1']).toBe(400_000_00);
    expect(assigned(lines)).toBe(2_000_000_00);
    expect(by.cushion).toBe(2_000_000_00 - 300_000_00 - 550_000_00 - 400_000_00);
  });
  it('keeps adjustments inside the windfall and inside each line’s maximum', () => {
    const lines = proposeSplit(inp());
    const more = setLine(lines, 'debt:card', 999_000_00, 800_000_00);
    expect(more.find((l) => l.id === 'debt:card')!.amount).toBe(150_000_00); // can't pay past the balance
    const fewer = setLine(lines, 'debt:loan', 100_000_00, 800_000_00);
    expect(assigned(fewer)).toBe(600_000_00); // 200k left without a job
    const goal = setLine(fewer, 'goal:g1', 999_000_00, 800_000_00);
    expect(goal.find((l) => l.id === 'goal:g1')!.amount).toBe(200_000_00); // only what's left
    expect(assigned(goal)).toBe(800_000_00);
  });
  it('says what each line does in plain words', () => {
    const lines = proposeSplit(inp());
    const ctx = { monthlyEssentials: 200_000_00, total: 800_000_00, funPct: 0.15 };
    expect(effectOf(lines.find((l) => l.id === 'debt:card')!, ctx).text).toBe('Paid off. Saves about ₡6,000 interest a month.');
    expect(effectOf(lines.find((l) => l.id === 'cushion')!, ctx).text).toBe('Goes from 1.2 to 1.9 months of essentials.');
    const part = setLine(lines, 'debt:loan', 100_000_00, 800_000_00).find((l) => l.id === 'debt:loan')!;
    expect(effectOf(part, ctx).text).toBe('Goes from ₡300,000 to ₡200,000, saving about ₡1,500 interest a month.');
    expect(effectOf({ ...lines.find((l) => l.id === 'fun')!, amount: 200_000_00 }, ctx).tone).toBe('warn');
  });
});

const base = { dateEstimated: false, currency: 'CRC' as const, tags: [], notes: '', createdAt: 0, updatedAt: 0 };
const inc = (id: string, date: string, amount: number, description = ''): Transaction => ({ ...base, id, date, kind: 'income', to: { accountId: 'chk' }, amount, categoryId: 'c-inc', description });

describe('finding the windfall', () => {
  const txs = [
    ...Array.from({ length: 10 }, (_, i) => inc(`q${i}`, `2026-0${(i % 9) + 1}-15`, 400_000_00, 'Quincena')),
    inc('ag', '2026-12-12', 790_000_00, 'Aguinaldo 2026'),
    inc('big', '2026-11-02', 900_000_00, 'Venta de carro'),
    inc('q-dec', '2026-12-15', 400_000_00, 'Quincena'),
  ];
  const named = (t: Extract<Transaction, { kind: 'income' }>) => /aguinaldo/i.test(t.description);
  it('picks named and unusually large incomes, and starts with the largest in December', () => {
    const c = windfallCandidates(txs, '2026-12-20', named);
    expect(c.map((x) => x.txId)).toEqual(['ag', 'big']);
    expect(defaultCandidate(c)?.txId).toBe('ag');
    expect(defaultCandidate(c.filter((x) => x.txId !== 'ag'))?.txId).toBe('big');
  });
});

describe('doing it', () => {
  const cats: Category[] = [
    { id: 'c-card', name: 'Credit card payment', group: 'Debt Service' },
    { id: 'c-loan', name: 'Loan payment', group: 'Debt Service' },
    { id: 'c-sav', name: 'Savings - Mine', group: 'Savings' },
  ].map((c) => ({ ...c, sortOrder: 0, archived: false, createdAt: 0, updatedAt: 0 }) as Category);
  const debt = (id: string, creditor: string, kind: Debt['kind']): Debt => ({ id, creditor, kind, currency: 'CRC', originalAmount: 1_000_000_00, annualRateBps: 0, startDate: '2026-01-01', status: 'active', checklist: {}, notes: '', adjustments: [], createdAt: 0, updatedAt: 0 });
  it('builds valid card payments, debt payments and fund moves, all linked, and nothing for fun', () => {
    let n = 0;
    const lines = proposeSplit(inp());
    const { txs, skipped } = windfallMoves(lines, {
      fromAccountId: 'chk', date: '2026-12-20', now: 1, linkId: 'L', newId: () => `id${n++}`, categories: cats, pots: [{ id: 'ef', accountId: 'sav', name: 'EF', owner: 'mine', archived: false, createdAt: 0, updatedAt: 0 } as never],
      flowCtx: { accountType: (id) => (id === 'sav' ? 'savings' : id === 'card' ? 'credit_card' : 'checking') }, debts: [debt('loan', 'Banco Ficticio', 'bank'), debt('tia', 'Tía Ana', 'family')],
    });
    expect(skipped).toEqual([]);
    for (const t of txs) expect(() => TransactionSchema.parse(t)).not.toThrow();
    expect(txs.map((t) => t.kind)).toEqual(['transfer', 'debt_payment', 'debt_payment', 'savings']);
    expect(txs[0]).toMatchObject({ to: { accountId: 'card' }, categoryId: 'c-card', amount: 150_000_00 });
    expect(txs[0]!.tags).toContain('card-payment');
    expect(txs[3]).toMatchObject({ direction: 'deposit', to: { accountId: 'sav', potId: 'ef' }, categoryId: 'c-sav', amount: 130_000_00 });
    expect(txs.every((t) => t.linkId === 'L' && t.tags.includes('windfall'))).toBe(true);
    expect(txs.reduce((s, t) => s + ('amount' in t ? t.amount : 0), 0)).toBe(800_000_00 - 120_000_00);
  });
});

describe('v0.62: a fair first proposal', () => {
  const base = { funPct: 0, goals: [], cushion: { label: 'Cushion', balance: 10_000_00, monthlyEssentials: 400_000_00, targetMonths: 3, to: { accountId: 'sav' } } } as const;
  it('fills one month of cushion first, then the costliest debt; a card with no rate counts as a usual card', () => {
    const lines = proposeSplit({ ...base, amount: 900_000_00, debts: [
      { id: 'car', name: 'Car loan', kind: 'debt', balance: 3_000_000_00, annualRateBps: 1150 },
      { id: 'visa', name: 'Visa', kind: 'card', balance: 300_000_00, annualRateBps: 0 },
    ] } as never);
    const by = Object.fromEntries(lines.map((l) => [l.id, l]));
    expect(by.cushion!.amount).toBe(390_000_00); // up to one month: 400k − 10k
    expect(by['debt:visa']!.amount).toBe(300_000_00); // the card goes first (about 48 %)
    expect(by['debt:visa']!.rateGuessed).toBe(true);
    expect(by['debt:car']!.amount).toBe(210_000_00);
    expect(lines.reduce((s, l) => s + l.amount, 0)).toBe(900_000_00);
  });
});
