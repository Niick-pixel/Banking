import { describe, expect, it } from 'vitest';
import { monthlyFlows } from './ledger';
import { flowContextFor } from './rules';
import { cashFlowSankey, entriesOf, monthsBetween, previousRange, resolveRange, runQuery, spendingByDay, steadiness, sumFlows, toCsv, topN, type Labels } from './reportQuery';
import type { Transaction } from './schemas';
import { account, crc, debt, tx } from '../test/factories';

const accounts = [
  account('chk', 'checking', crc(1_000_000)),
  account('sav', 'goal_savings', crc(200_000)),
  account('card', 'credit_card', 0, { cardDueDay: 21 }),
  account('rec', 'receivable'),
];
const debts = [debt('gf', crc(300_000)), debt('bank', crc(1_000_000), { kind: 'bank' })];
const C = { accountId: 'chk' };
const cats: Record<string, { name: string; group: string }> = {
  salary: { name: 'Salary', group: 'Income' }, side: { name: 'Side jobs', group: 'Income' },
  groc: { name: 'Groceries', group: 'Living' }, rent: { name: 'Rent', group: 'Fixed' }, fun: { name: 'Fun', group: 'Discretionary' },
  int: { name: 'Interest', group: 'Debt Service' }, loan: { name: 'Loans', group: 'Debt Service' }, sv: { name: 'Savings', group: 'Savings' },
};
const labels: Labels = { category: (id) => cats[id], account: (id) => ({ name: id }) };
const spend = (date: string, amount: number, categoryId: string, description = '', from = C) => tx({ kind: 'expense', date, from, amount: crc(amount), categoryId, description });

const txs: Transaction[] = [
  tx({ kind: 'income', date: '2026-10-15', to: C, amount: crc(900_000), categoryId: 'salary' }),
  tx({ kind: 'income', date: '2026-11-15', to: C, amount: crc(900_000), categoryId: 'salary' }),
  tx({ kind: 'income', date: '2026-11-20', to: C, amount: crc(100_000), categoryId: 'side' }),
  spend('2026-10-01', 200_000, 'rent', 'Rent'),
  spend('2026-11-01', 200_000, 'rent', 'Rent'),
  spend('2026-10-05', 60_000, 'groc', 'Walmart'),
  spend('2026-11-07', 80_000, 'groc', 'WALMART Escazu'),
  spend('2026-11-08', 40_000, 'fun', 'Cinema', { accountId: 'card' }),
  // a refund on the card lowers Fun
  { ...tx({ kind: 'income', date: '2026-11-09', to: { accountId: 'card' }, amount: crc(10_000), categoryId: 'fun', description: 'Cinema refund' }), tags: ['refund'] } as Transaction,
  // paying the card: not living
  tx({ kind: 'transfer', date: '2026-11-21', from: C, to: { accountId: 'card' }, amount: crc(30_000) }),
  // a split purchase
  tx({ kind: 'expense', date: '2026-11-10', from: C, amount: crc(50_000), splits: [{ categoryId: 'groc', amount: crc(30_000) }, { categoryId: 'fun', amount: crc(20_000) }], description: 'PriceSmart' }),
  // loan payment with interest
  tx({ kind: 'debt_payment', date: '2026-11-25', from: C, amount: crc(100_000), debtId: 'bank', categoryId: 'loan', interestPortion: crc(15_000) }),
  // paying the girlfriend back
  tx({ kind: 'debt_payment', date: '2026-11-26', from: C, amount: crc(50_000), debtId: 'gf', categoryId: 'loan', interestPortion: 0 }),
  // savings deposit, and spending paid from savings
  tx({ kind: 'savings', direction: 'deposit', date: '2026-11-16', from: C, to: { accountId: 'sav' }, amount: crc(150_000), categoryId: 'sv' }),
  spend('2026-11-28', 25_000, 'fun', 'Concert', { accountId: 'sav' }),
  // lent to a friend, and she borrowed money from her
  { ...tx({ kind: 'transfer', date: '2026-11-12', from: C, to: { accountId: 'rec' }, amount: crc(20_000) }), lendingId: 'l1' } as Transaction,
  tx({ kind: 'debt_draw', date: '2026-11-13', to: C, amount: crc(40_000), debtId: 'gf' }),
  // an undated imported row
  { ...spend('2026-11-30', 5_000, 'groc', 'Feria'), dateEstimated: true } as Transaction,
];
const ctx = flowContextFor({ accounts, debts, transactions: txs });
const flows = monthlyFlows(txs, ctx);
const entries = entriesOf(txs, ctx);
const nov = { from: '2026-11', to: '2026-11' };

describe('entries match the month totals every screen shows', () => {
  for (const mk of ['2026-10', '2026-11']) {
    it(`${mk}: income and living rows add up to monthlyFlows`, () => {
      const f = flows.get(mk)!;
      const inc = entries.filter((e) => e.month === mk && e.kind === 'income').reduce((s, e) => s + e.amount, 0);
      const liv = entries.filter((e) => e.month === mk && e.kind === 'living').reduce((s, e) => s + e.amount, 0);
      expect(inc).toBe(f.income);
      expect(liv).toBe(f.expenses);
    });
  }
  it('a card payment is never a living row; a refund is a negative one; splits give one row per line', () => {
    expect(entries.some((e) => e.amount === crc(30_000) && e.date === '2026-11-21')).toBe(false);
    expect(entries.find((e) => e.description === 'Cinema refund')!.amount).toBe(-crc(10_000));
    expect(entries.filter((e) => e.description === 'PriceSmart').map((e) => e.categoryId)).toEqual(['groc', 'fun']);
    expect(entries.find((e) => e.costOfDebt)!.amount).toBe(crc(15_000));
  });
});

describe('queries', () => {
  it('split by category, biggest first, with a per-month breakdown', () => {
    const r = runQuery(entries, { range: { from: '2026-10', to: '2026-11' }, measure: 'living', split: 'category' }, labels);
    expect(r.rows[0]!.label).toBe('Rent');
    expect(r.rows[0]!.byMonth.get('2026-10')).toBe(crc(200_000));
    const groc = r.rows.find((x) => x.key === 'groc')!;
    expect(groc.total).toBe(crc(60_000 + 80_000 + 30_000 + 5_000));
    expect(r.total).toBe(flows.get('2026-10')!.expenses + flows.get('2026-11')!.expenses);
  });
  it('split by group and place; places merge spellings', () => {
    const g = runQuery(entries, { range: nov, measure: 'living', split: 'group' }, labels);
    expect(g.rows.find((x) => x.key === 'Discretionary')!.total).toBe(crc(40_000 - 10_000 + 20_000 + 25_000));
    const p = runQuery(entries, { range: { from: '2026-10', to: '2026-11' }, measure: 'living', split: 'place' }, labels);
    expect(p.rows.find((x) => x.key === 'walmart')!.count).toBe(1);
    expect(p.rows.find((x) => x.key === 'walmart escazu')!.count).toBe(1);
  });
  it('weekday leaves out rows with no real day; net = income − living', () => {
    const w = runQuery(entries, { range: nov, measure: 'living', split: 'weekday' }, labels);
    expect(w.total).toBe(flows.get('2026-11')!.expenses - crc(5_000));
    const n = runQuery(entries, { range: nov, measure: 'net', split: 'none' }, labels);
    expect(n.total).toBe(flows.get('2026-11')!.net);
  });
  it('filters narrow the rows', () => {
    const r = runQuery(entries, { range: nov, measure: 'living', split: 'none', filter: (e) => e.accountId === 'card' }, labels);
    expect(r.total).toBe(crc(30_000));
  });
  it('topN folds the tail into one row that keeps the total', () => {
    const r = runQuery(entries, { range: nov, measure: 'living', split: 'category' }, labels);
    const t = topN(r.rows, 1);
    expect(t).toHaveLength(2);
    expect(t.reduce((s, x) => s + x.total, 0)).toBe(r.total);
  });
});

describe('ranges', () => {
  it('live ranges move with today', () => {
    expect(resolveRange('last-6', '2026-12-19')).toEqual({ from: '2026-07', to: '2026-12' });
    expect(resolveRange('ytd', '2026-03-02')).toEqual({ from: '2026-01', to: '2026-03' });
    expect(resolveRange('last-year', '2026-03-02')).toEqual({ from: '2025-01', to: '2025-12' });
    expect(resolveRange('last-month', '2026-01-10')).toEqual({ from: '2025-12', to: '2025-12' });
    expect(resolveRange('all', '2026-12-19', '2025-11')).toEqual({ from: '2025-11', to: '2026-12' });
    expect(resolveRange('custom', '2026-12-19', undefined, { from: '2026-02', to: '2026-04' })).toEqual({ from: '2026-02', to: '2026-04' });
  });
  it('previous range has the same length', () => {
    expect(previousRange({ from: '2026-01', to: '2026-03' })).toEqual({ from: '2025-10', to: '2025-12' });
    expect(monthsBetween('2025-11', '2026-02')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
  });
});

describe('cash flow Sankey', () => {
  it('both sides add up to the same total, to the colón', () => {
    for (const r of [nov, { from: '2026-10', to: '2026-10' }, { from: '2026-10', to: '2026-11' }]) {
      const cf = cashFlowSankey(sumFlows(flows, r), entries, r, labels);
      const ins = cf.ins.reduce((s, x) => s + x.value, 0), outs = cf.outs.reduce((s, x) => s + x.value, 0);
      expect(ins).toBe(outs);
      expect(cf.total).toBe(ins);
      expect([...cf.ins, ...cf.outs].every((x) => x.value > 0)).toBe(true);
    }
  });
  it('shows income sources, borrowed money, living groups, savings, debt and what was left', () => {
    const cf = cashFlowSankey(sumFlows(flows, nov), entries, nov, labels);
    expect(cf.ins.map((x) => x.label)).toEqual(expect.arrayContaining(['Salary', 'Side jobs', 'Borrowed']));
    expect(cf.outs.map((x) => x.label)).toEqual(expect.arrayContaining(['Fixed', 'Living', 'Discretionary', 'Debt Service', 'Saved', 'Debt paid', 'Lent out']));
    expect(cf.outs.find((x) => x.label === 'Saved')!.value).toBe(crc(150_000 - 25_000));
  });
  it('a month that spends more than it earns takes the gap "From your balance"', () => {
    const r = { from: '2026-12', to: '2026-12' };
    const dec = [...txs, spend('2026-12-03', 70_000, 'groc', 'Super')];
    const fl = monthlyFlows(dec, flowContextFor({ accounts, debts, transactions: dec }));
    const cf = cashFlowSankey(sumFlows(fl, r), entriesOf(dec, ctx), r, labels);
    expect(cf.ins).toEqual([expect.objectContaining({ label: 'From your balance', value: crc(70_000) })]);
  });
});

describe('helpers', () => {
  it('steadiness: MAD ÷ median', () => {
    expect(steadiness([100, 100, 100]).label).toBe('Steady');
    expect(steadiness([100, 150, 60, 200]).label).toBe('Irregular');
  });
  it('spending by day: quartile levels and no-spend days', () => {
    const h = spendingByDay(entries, '2026-11-01', '2026-11-30');
    expect(h.days).toHaveLength(30);
    expect(h.days.find((d) => d.date === '2026-11-30')!.amount).toBe(0); // undated row left out
    expect(h.days.find((d) => d.date === '2026-11-01')!.level).toBe(4);
    expect(h.noSpend).toBe(30 - h.days.filter((d) => d.amount > 0).length);
  });
  it('csv quotes commas and quotes', () => {
    expect(toCsv([['a', 'b,c'], ['say "hi"', 1]])).toBe('a,"b,c"\n"say ""hi""",1');
  });
});
