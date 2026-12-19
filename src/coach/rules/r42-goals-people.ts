/**
 * Goals, people, inventory & challenge rules (v0.42). R42 goal slipping · R43 lent money overdue ·
 * R48 emergency fund not refilled · R49 low-margin sale · R50 challenge check-in.
 */
import { legs } from '../../domain/ledger';
import { lendingStatus } from '../../domain/lending';
import { sales } from '../../domain/inventory';
import { endOf, progressOf } from '../challenges';
import { addDays, diffDays, shiftMonth } from '../context';
import type { Insight } from '../types';
import { crc, ddmm, make, pct, rule } from './rule';

const EMERGENCY_RE = /emergenc|imprevist|colch[oó]n|cushion|rainy/i;
const monthsBetween = (a: string, b: string) => Math.max(1, (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7)));

export const R42 = rule({
  id: 'R42', name: 'Goal slipping', trigger: 'At the last 3 months’ pace, a goal finishes after its date',
  defaults: {},
  evaluate(ctx) {
    const out: Insight[] = [];
    const from = `${shiftMonth(ctx.month, -3)}-01`, to = `${ctx.month}-01`;
    for (const g of ctx.goals) {
      if (g.archived || g.boughtAt || !g.targetDate || g.targetDate <= ctx.today || g.currency !== 'CRC') continue;
      if (!g.potId && !g.accountId) continue;
      const b = g.accountId ? ctx.balances.get(g.accountId) : ctx.balances.get(ctx.pots.find((x) => x.id === g.potId)?.accountId ?? '');
      const saved = g.potId ? b?.pots.get(g.potId) ?? 0 : b?.total ?? 0;
      if (saved >= g.target) continue;
      let added = 0;
      for (const t of ctx.past) {
        if (t.date < from || t.date >= to) continue;
        for (const lg of legs(t)) if (g.potId ? lg.potId === g.potId : lg.accountId === g.accountId) added += lg.amount;
      }
      const pace = Math.max(0, added / 3);
      const left = monthsBetween(ctx.month, g.targetDate.slice(0, 7));
      const projected = saved + pace * left;
      if (projected >= g.target) continue;
      const need = Math.ceil((g.target - saved) / left);
      const finish = pace > 0 ? shiftMonth(ctx.month, Math.ceil((g.target - saved) / pace)) : null;
      out.push(make({
        ruleId: 'R42', severity: 'heads_up', title: `${g.name}: at this pace you'd reach it ${finish ? `in ${finish}` : 'never'}, not by ${g.targetDate.slice(0, 7)}`,
        body: ctx.say(`It needs ${crc(need)} a month from now on (you've been adding ${crc(pace)}). Raise the amount or move the date.`, `To arrive on time it needs about ${crc(need)} a month. Moving the date is fine too — it's your goal.`),
        why: { formula: 'saved + (last 3 months added ÷ 3) × months left vs target', inputs: { saved: crc(saved), pace: `${crc(pace)}/month`, target: crc(g.target), monthsLeft: left }, threshold: 'projection < target by its date' },
        impactCRC: g.target - projected, actWithinDays: 30, confidence: 0.8,
        action: { label: 'Open Goals', kind: 'open', payload: { to: '/goals' } },
        dedupeKey: `R42:${g.id}:${ctx.month}`,
      }));
    }
    return out;
  },
});

export const R43 = rule({
  id: 'R43', name: 'Lent money overdue', trigger: 'Money you lent is past its due date, or nothing came back in 60 days',
  defaults: { quiet: 60 }, labels: { quiet: 'Days without a repayment' },
  evaluate(ctx, p) {
    const out: Insight[] = [];
    const rec = ctx.accounts.find((a) => a.type === 'receivable' && !a.archived)?.id;
    for (const l of ctx.lendings ?? []) {
      if (l.status !== 'open') continue;
      const s = lendingStatus(l, ctx.past, rec, ctx.today);
      if (s.owed <= 0) continue;
      const last = s.lastRepaid ?? l.lentOn;
      const overdue = !!l.dueDate && l.dueDate < ctx.today;
      const quiet = diffDays(last, ctx.today) > p.quiet;
      if (!overdue && !quiet) continue;
      out.push(make({
        ruleId: 'R43', severity: overdue ? 'heads_up' : 'info', title: overdue ? `${l.person} owes you ${crc(s.owed)}, due ${ddmm(l.dueDate!)}` : `Nothing back from ${l.person} in ${diffDays(last, ctx.today)} days (${crc(s.owed)} owed)`,
        body: ctx.say('A short, friendly reminder with the amount and a date usually does it. Or settle it against something you owe them.', 'A kind note with the amount often helps both of you keep track.'),
        why: { formula: 'lent − repaid, with the due date and the last repayment', inputs: { owed: crc(s.owed), due: l.dueDate ?? '—', lastBack: last }, threshold: overdue ? 'past due' : `> ${p.quiet} days quiet` },
        impactCRC: s.owed, actWithinDays: overdue ? 3 : 14, confidence: 0.9,
        action: { label: 'Open People', kind: 'open', payload: { to: '/debts' } },
        dedupeKey: `R43:${l.id}:${overdue ? 'due' : 'quiet'}:${ctx.month}`,
      }));
    }
    return out;
  },
});

export const R48 = rule({
  id: 'R48', name: 'Emergency fund not refilled', trigger: 'Money left the emergency fund 14+ days ago and nothing went back',
  defaults: { days: 14 }, labels: { days: 'Days to wait' },
  evaluate(ctx, p) {
    const pots = ctx.pots.filter((x) => !x.archived && EMERGENCY_RE.test(x.name)).map((x) => x.id);
    const accts = ctx.accounts.filter((a) => !a.archived && EMERGENCY_RE.test(a.name)).map((a) => a.id);
    if (!pots.length && !accts.length) return [];
    const inFund = (lg: { accountId: string; potId?: string }) => (lg.potId ? pots.includes(lg.potId) : accts.includes(lg.accountId));
    const since = addDays(ctx.today, -120);
    let out = 0, back = 0, lastOut = '';
    for (const t of [...ctx.past].sort((a, b) => a.date.localeCompare(b.date))) {
      if (t.date < since || t.kind === 'adjustment') continue;
      for (const lg of legs(t)) {
        if (!inFund(lg)) continue;
        if (lg.amount < 0) { out += -lg.amount; lastOut = t.date; back = 0; } else if (lastOut) back += lg.amount;
      }
    }
    if (!lastOut || diffDays(lastOut, ctx.today) < p.days || back >= out) return [];
    const gap = out - back;
    return [make({
      ruleId: 'R48', severity: 'heads_up', title: `${crc(gap)} taken from the emergency fund on ${ddmm(lastOut)} hasn't gone back yet`,
      body: ctx.say(`Set a refill: ${crc(Math.ceil(gap / 3))} a month for 3 months puts it back.`, `It did its job. A small monthly refill gets it ready for next time.`),
      why: { formula: 'taken out − put back since the last withdrawal', inputs: { out: crc(out), back: crc(back), since: lastOut }, threshold: `${p.days}+ days without a full refill` },
      impactCRC: gap, actWithinDays: 14, confidence: 0.8,
      action: { label: 'Set a refill plan', kind: 'open', payload: { to: '/calendar', recurring: { name: 'Refill emergency fund', kind: 'savings', amount: Math.ceil(gap / 3), day: 15 } } },
      dedupeKey: `R48:${lastOut}`,
    })];
  },
});

export const R49 = rule({
  id: 'R49', name: 'Low-margin sale', trigger: 'A product sold below its own minimum margin (last 30 days)',
  defaults: { days: 30 }, labels: { days: 'Look back (days)' },
  evaluate(ctx, p) {
    const ps = new Map((ctx.products ?? []).map((x) => [x.id, x]));
    if (!ps.size) return [];
    const since = addDays(ctx.today, -p.days);
    const bad = sales(ctx.past.filter((t) => t.date >= since), ps).filter((s) => s.product?.marginMin !== undefined && s.revenue > 0 && s.profit / s.revenue < s.product.marginMin!);
    const by = new Map<string, typeof bad>();
    for (const s of bad) by.set(s.product!.id, [...(by.get(s.product!.id) ?? []), s]);
    return [...by].slice(0, 3).map(([id, rows]) => {
      const pr = ps.get(id)!;
      const rev = rows.reduce((s, r) => s + r.revenue, 0), prof = rows.reduce((s, r) => s + r.profit, 0);
      const target = Math.round(((pr.unitCost + pr.shipping) / (1 - pr.marginMin!)) / 100) * 100;
      return make({
        ruleId: 'R49', severity: 'info', title: `${pr.name} sold at ${pct(prof / rev)} margin, under its ${pct(pr.marginMin!)} minimum`,
        body: ctx.say(`At its cost, the minimum price is ${crc(target)}. Raise the price or check the cost.`, `Its minimum price at today’s cost would be ${crc(target)}. Worth a look before the next sale.`),
        why: { formula: '(revenue − cost) ÷ revenue on its sales', inputs: { sales: rows.length, revenue: crc(rev), profit: crc(prof) }, threshold: `< ${pct(pr.marginMin!)}` },
        impactCRC: Math.max(0, rev * pr.marginMin! - prof), actWithinDays: 30, confidence: 0.85,
        action: { label: 'Open the product', kind: 'open', payload: { to: '/inventory' } },
        dedupeKey: `R49:${id}:${ctx.month}`,
      });
    });
  },
});

export const R50 = rule({
  id: 'R50', name: 'Challenge check-in', trigger: 'Halfway through a challenge: on pace or off',
  defaults: {},
  evaluate(ctx) {
    const out: Insight[] = [];
    for (const c of ctx.challenges ?? []) {
      if (c.status !== 'active') continue;
      const pr = progressOf(c, ctx.past, ctx.cat, ctx.today);
      const half = pr.elapsed >= Math.ceil(c.days / 2) && ctx.today <= endOf(c);
      if (pr.status !== 'active' || !half) continue;
      out.push(make({
        ruleId: 'R50', severity: pr.onPace ? 'win' : 'heads_up', title: pr.onPace ? `Halfway through "${c.title}" and on pace` : `"${c.title}" is slipping at the halfway mark`,
        body: pr.onPace ? ctx.say(`${pr.line}. ${pr.streak} days in a row. Keep going.`, `${pr.line} — a ${pr.streak}-day streak. Nice.`) : ctx.say(`${pr.line}. Adjust the goal or recommit for the second half.`, `${pr.line}. Halfway is a fine moment to reset.`),
        why: { formula: 'counted from your movements since the start', inputs: { progress: pct(pr.progress), streak: `${pr.streak} days`, daysLeft: pr.daysLeft }, threshold: 'halfway' },
        impactCRC: 0, actWithinDays: 7, confidence: 1,
        action: { label: 'Open Challenges', kind: 'open', payload: { to: '/coach/challenges' } },
        dedupeKey: `R50:${c.id}:half`,
      }));
    }
    return out;
  },
});
