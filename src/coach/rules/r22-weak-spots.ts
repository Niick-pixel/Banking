import { weakSpots } from '../../domain/weakspots';
import { crc, make, rule } from './rule';

/** R22 Weak spots: the overspending finder (docs/WEAK_SPOTS.md) found a type of purchase well above normal or budget. */
export const R22 = rule({
  id: 'R22', name: 'Weak spot', trigger: 'A spending area scores ≥ 3 points (over target, growing, every month, many small buys, payday/weekend splurges)',
  defaults: {},
  evaluate(ctx) {
    const r = weakSpots({ transactions: ctx.transactions, categories: ctx.categories, budgets: ctx.budgets, today: ctx.today, flows: ctx.flows });
    const weak = r.areas.filter((a) => a.level === 'weak' && a.excess > 0).slice(0, 2);
    return weak.map((a, i) => make({
      ruleId: 'R22', severity: i === 0 ? 'warning' : 'heads_up', title: `Weak spot: ${a.label} (${crc(a.recent)}/month)`,
      body: ctx.say(`${a.reasons.map((x) => x.text).join('. ')}. Back to ${crc(a.target)}/month saves ${crc(a.excess)}/month, ${crc(a.saveYear)} a year.`,
        `${a.label} has been creeping up. Bringing it back to ${crc(a.target)}/month would free up ${crc(a.excess)} every month.`),
      why: { formula: 'points from: over target, growth, months over, small buys, payday/weekend share, share of spending; × how essential it is', inputs: { recent: crc(a.recent), target: crc(a.target), normal: crc(a.normal), points: String(a.points), score: a.score.toFixed(1) }, threshold: 'score ≥ 3' },
      impactCRC: a.excess, actWithinDays: 14, confidence: 0.75,
      action: { label: 'Open weak spots', kind: 'open', payload: { to: '/weak-spots', categoryId: a.categoryIds.length === 1 ? a.categoryIds[0] : undefined } },
      topic: a.label,
      series: { label: `${a.label} per month`, months: a.months.map((m) => ({ month: m.month, value: m.amount })), upIsBad: true },
      dedupeKey: `R22:${a.areaId}:${ctx.month}`,
    }));
  },
});
