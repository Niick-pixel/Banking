import { describe, expect, it } from 'vitest';
import { emptyFlow } from './ledger';
import { monthWins, rankMonths, reviewKey } from './review';
import type { BudgetRow } from './statements';

const flow = (month: string, o: Partial<ReturnType<typeof emptyFlow>>) => ({ ...emptyFlow(month), ...o });
const row = (id: string, actual: number, budget: number): BudgetRow => ({ categoryId: id, name: id, group: 'Living', cells: [{ month: '2026-05', budget, actual, ratio: actual / budget }], budgeted: 1, hit: actual <= budget ? 1 : 0, avgOver: 0, actual, budget });

describe('monthly review', () => {
  it('lists deterministic wins in a fixed order', () => {
    const w = monthWins({ flow: flow('2026-05', { income: 100_000_00, expenses: 60_000_00, saved: 25_000_00, loanPaid: 5_000_00, freeCash: 10_000_00 }), prevFlow: flow('2026-04', { expenses: 70_000_00 }), grid: [row('food', 50, 100), row('fun', 90, 100)], savingsTarget: 0.2, noSpendDays: 6, netWorthChange: 1 });
    expect(w.map((x) => x.key)).toEqual(['budget-all', 'saved', 'debt', 'less', 'free', 'nospend', 'nw']);
  });
  it('is honest when nothing went well', () => {
    const w = monthWins({ flow: flow('2026-05', { income: 100, expenses: 200, freeCash: -100 }), grid: [row('food', 150, 100)], savingsTarget: 0.2, noSpendDays: 0, netWorthChange: -5 });
    expect(w).toEqual([]);
  });
  it('ranks months by earned − spent and skips empty ones', () => {
    const r = rankMonths([flow('2026-01', { income: 10, expenses: 5 }), flow('2026-02', {}), flow('2026-03', { income: 10, expenses: 12 })]);
    expect(r.months).toHaveLength(2);
    expect(r.best?.month).toBe('2026-01');
    expect(r.worst?.month).toBe('2026-03');
    expect(reviewKey('year', '2026')).toBe('Y2026');
  });
});
