import { describe, expect, it } from 'vitest';
import { repairImpact, repairProposals, applied } from './repair';
import { flowContextFor } from './rules';
import { account, crc, debt, tx } from '../test/factories';
import type { Category } from './schemas';

const cat = (id: string, name: string, group: Category['group']): Category => ({ id, name, group, discretionary: false, sortOrder: 0, archived: false, createdAt: 0, updatedAt: 0 });
const checking = account('checking', 'checking', crc(1_000_000));
const visa = account('visa', 'credit_card', 0);
const accounts = [checking, visa];
const her = debt('her', crc(500_000), { creditor: 'Girlfriend - laptop', kind: 'family', categoryId: 'loan-her' });
const categories = [cat('loan-her', 'Loan repayment - Girlfriend', 'Debt Service'), cat('food', 'Food', 'Living'), cat('cardpay', 'Credit card payment', 'Debt Service'), cat('gift', 'Gift from girlfriend', 'Income')];
const C = { accountId: 'checking' };
const txs = [
  tx({ id: 'a', kind: 'expense', date: '2026-11-10', from: C, amount: crc(100_000), categoryId: 'loan-her' }),
  tx({ id: 'b', kind: 'expense', date: '2026-11-11', from: C, amount: crc(40_000), categoryId: 'food' }),
  tx({ id: 'c', kind: 'expense', date: '2026-11-12', from: C, amount: crc(60_000), categoryId: 'cardpay', description: 'Visa payment' }),
  tx({ id: 'd', kind: 'income', date: '2026-11-13', to: C, amount: crc(90_000), categoryId: 'gift' }),
];
const inp = { accounts, pots: [], categories, transactions: txs, debts: [her] };
const ctx = flowContextFor({ accounts, debts: [her], transactions: txs });

describe('data repair', () => {
  const ps = repairProposals(inp, ctx);
  it('finds the old mistakes, and leaves real spending alone', () => {
    expect(ps.map((p) => `${p.group}:${p.before.id}`).sort()).toEqual(['card-spent:c', 'person-income:d', 'person-spent:a']);
    expect(ps.find((p) => p.before.id === 'd')!.confident).toBe(false);
  });
  it('shows what changes before you approve it', () => {
    const sure = ps.filter((p) => p.confident);
    const imp = repairImpact(inp, sure, ctx);
    const nov = imp.months.find((m) => m.month === '2026-11')!;
    expect(nov.before.expenses).toBe(crc(200_000));
    expect(nov.after.expenses).toBe(crc(40_000));
    expect(imp.people).toEqual([{ name: 'Girlfriend', before: crc(500_000), after: crc(400_000) }]);
  });
  it('replaces movements in place (same id, nothing duplicated)', () => {
    const after = applied(txs, ps);
    expect(after).toHaveLength(4);
    expect(after.find((t) => t.id === 'a')!.kind).toBe('debt_payment');
    expect(after.find((t) => t.id === 'd')!.kind).toBe('debt_draw');
  });
});
