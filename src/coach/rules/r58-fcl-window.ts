import { make, rule, crc } from './rule';
import { nextFclWindow, pensionSummary } from '../../domain/pension';
import { formatDateCR } from '../../lib/dates';

/**
 * R58 Your FCL can be taken out soon: a 5-year anniversary with your employer is within the next days
 * (Wealth → Pension & FCL). Says when and about how much, and that leaving it is fine too.
 */
export const R58 = rule({
  id: 'R58', name: 'FCL window coming up', trigger: 'Five years with your employer (FCL withdrawal) within the next days',
  defaults: { days: 60 }, labels: { days: 'Tell me this many days before' },
  evaluate(ctx, p) {
    const pen = ctx.pension;
    if (!pen?.startDate) return [];
    const w = nextFclWindow(pen.startDate, ctx.today);
    if (!w || w.days > p.days) return [];
    const s = pensionSummary(pen, ctx.today);
    const when = w.today ? 'today' : `on ${formatDateCR(w.date)}, in ${w.days} day${w.days === 1 ? '' : 's'}`;
    return [make({
      ruleId: 'R58', severity: 'info',
      title: w.today ? `Your FCL can be taken out today` : `Your FCL can be taken out in ${w.days} day${w.days === 1 ? '' : 's'}`,
      body: `You complete ${w.years} years with your employer ${when}. Your FCL should hold about ${crc(s.fclAtNext)}${pen.operator ? ` at ${pen.operator}` : ''}. Decide now what it's for: a debt, the emergency fund, or leave it growing.`,
      why: { formula: `start date + ${w.years} years`, inputs: { start: pen.startDate, window: w.date, estimate: crc(s.fclAtNext) }, threshold: `${p.days} days` },
      impactCRC: s.fclAtNext, actWithinDays: Math.max(1, w.days), confidence: 0.8,
      action: { label: 'Open Pension & FCL', kind: 'open', payload: { to: '/wealth/pension' } },
      dedupeKey: `R58:${w.date}`,
    })];
  },
});
