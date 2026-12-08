import { describe, expect, it } from 'vitest';
import { moneyHealth, weekStart } from './healthScore';

describe('moneyHealth', () => {
  it('scores 100 when every part is at or past its target', () => {
    const h = moneyHealth({ savingsRate: 0.25, savingsTarget: 0.2, budgetsTotal: 5, budgetsOver: 0, efMonths: 7, efTarget: 6, cardUtilization: 0.05 });
    expect(h.score).toBe(100);
    expect(h.label).toBe('Good');
  });
  it('leaves out parts without data instead of punishing them', () => {
    const h = moneyHealth({ savingsTarget: 0.2, budgetsTotal: 4, budgetsOver: 2, efTarget: 6 });
    expect(h.parts.map((p) => p.id)).toEqual(['budgets']);
    expect(h.score).toBe(50);
  });
  it('drops with high card use and overspending', () => {
    const h = moneyHealth({ savingsRate: 0.05, savingsTarget: 0.2, budgetsTotal: 4, budgetsOver: 3, efMonths: 1, efTarget: 6, cardUtilization: 0.85 });
    expect(h.score).toBeLessThan(45);
    expect(h.label).toBe('Needs work');
  });
  it('finds the Monday of a week', () => {
    expect(weekStart('2026-12-08')).toBe('2026-12-07');
    expect(weekStart('2026-12-13')).toBe('2026-12-07');
    expect(weekStart('2026-12-07')).toBe('2026-12-07');
  });
});
