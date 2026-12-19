/** R36 Review queue (v0.43): movements that came in on their own (statements, bank alerts, auto-posts) wait for a look. */
import { reviewQueue } from '../../domain/dataquality';
import { diffDays } from '../context';
import { make, rule } from './rule';

export const R36 = rule({
  id: 'R36', name: 'To review piling up', trigger: '> 10 movements to review, or any waiting longer than 14 days',
  defaults: { count: 10, days: 14 }, labels: { count: 'More than (items)', days: 'Or waiting longer than (days)' },
  evaluate(ctx, p) {
    const q = reviewQueue(ctx.past).filter((x) => x.reason !== 'uncategorized'); // R18 covers those
    if (!q.length) return [];
    const oldest = diffDays(q[0]!.tx.date, ctx.today);
    if (q.length <= p.count && oldest <= p.days) return [];
    return [make({
      ruleId: 'R36', severity: 'info', title: `${q.length} movement${q.length > 1 ? 's' : ''} to review`,
      body: ctx.say(`The oldest has waited ${oldest} days. A quick pass keeps categories and reports right.`, `They came in on their own. A look now (the oldest is ${oldest} days old) keeps your numbers true.`),
      why: { formula: 'imported, bank-alert or auto-posted movements not yet reviewed', inputs: { waiting: q.length, oldestDays: oldest }, threshold: `> ${p.count}, or older than ${p.days} days` },
      impactCRC: 0, actWithinDays: 7, confidence: 1,
      action: { label: 'Review them', kind: 'open', payload: { to: '/review-queue' } },
      dedupeKey: `R36:${ctx.month}`,
    })];
  },
});
