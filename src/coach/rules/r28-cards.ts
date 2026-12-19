/**
 * Card rules (v0.42). R28 card utilisation before the statement closes · R29 card payment not covered ·
 * R30 interest charged on a card · R31 Tasa Cero load.
 */
import type { Account } from '../../domain/schemas';
import { addDays, diffDays, type Ctx } from '../context';
import type { Insight } from '../types';
import { crc, ddmm, make, pct, rule } from './rule';

const INTEREST_RE = /inter[eé]s|interest|cargo financiero|finance charge|comisi[oó]n por mora|late fee/i;

/** The next date (today or later) that falls on `day` of a month, clamped to the month's end. */
export function nextDay(today: string, day: number): string {
  for (let k = 0; k < 2; k++) {
    const t = new Date(`${today.slice(0, 7)}-01T00:00:00Z`); t.setUTCMonth(t.getUTCMonth() + k);
    const y = t.getUTCFullYear(), m = t.getUTCMonth() + 1;
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const iso = `${y}-${String(m).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
    if (iso >= today) return iso;
  }
  return addDays(today, 30);
}
const owedOn = (ctx: Ctx, a: Account) => Math.max(0, -(ctx.known.get(a.id) ?? ctx.balances.get(a.id)?.total ?? 0));
const cards = (ctx: Ctx) => ctx.accounts.filter((a) => a.type === 'credit_card' && !a.archived && a.currency === 'CRC');

export const R28 = rule({
  id: 'R28', name: 'Card utilisation', trigger: 'A card over 30 % of its limit within 5 days of the statement closing',
  defaults: { max: 0.3, days: 5 }, labels: { max: 'Flag above (share of limit)', days: 'Days before the statement' },
  evaluate(ctx, p) {
    const out: Insight[] = [];
    for (const a of cards(ctx)) {
      if (!a.cardLimit || !a.cardStatementDay) continue;
      const owed = owedOn(ctx, a), use = owed / a.cardLimit;
      const close = nextDay(ctx.today, a.cardStatementDay);
      const left = diffDays(ctx.today, close);
      if (use <= p.max || left > p.days) continue;
      const pay = owed - Math.floor(a.cardLimit * p.max);
      out.push(make({
        ruleId: 'R28', severity: 'heads_up', title: `${a.name} is at ${pct(use)} of its limit; the statement closes ${ddmm(close)}`,
        body: ctx.say(`Paying ${crc(pay)} before ${ddmm(close)} brings it under ${pct(p.max)}, which is what credit bureaus (SUGEF) like to see.`, `A payment of ${crc(pay)} before the statement closes keeps the reported use under ${pct(p.max)} — good for your credit record.`),
        why: { formula: 'owed ÷ credit limit', inputs: { owed: crc(owed), limit: crc(a.cardLimit), closes: close }, threshold: `> ${pct(p.max)}, ≤ ${p.days} days before closing` },
        impactCRC: pay, actWithinDays: left, confidence: 0.8,
        action: { label: 'Pay the card', kind: 'open', payload: { to: '/debts' } },
        dedupeKey: `R28:${a.id}:${close}`,
      }));
    }
    return out;
  },
});

export const R29 = rule({
  id: 'R29', name: 'Card payment not covered', trigger: 'A card due within 7 days owes more than your spending accounts hold',
  defaults: { days: 7 }, labels: { days: 'Days before the due date' },
  evaluate(ctx, p) {
    const out: Insight[] = [];
    for (const a of cards(ctx)) {
      if (!a.cardDueDay) continue;
      const owed = owedOn(ctx, a);
      const due = nextDay(ctx.today, a.cardDueDay);
      const left = diffDays(ctx.today, due);
      if (!owed || left > p.days || owed <= ctx.spendable) continue;
      const gap = owed - Math.max(0, ctx.spendable);
      out.push(make({
        ruleId: 'R29', severity: 'warning', title: `${a.name}: ${crc(owed)} due ${ddmm(due)}, ${crc(gap)} more than you have to spend`,
        body: ctx.say('Paying less than the full balance starts interest on everything. Move money from savings on purpose, or pay as much as you can and stop using the card.', 'If the full amount isn’t there, moving the difference from savings now avoids interest. Otherwise pay what you can and pause the card.'),
        why: { formula: 'card owed − (checking + cash − money set aside for others)', inputs: { owed: crc(owed), spendable: crc(ctx.spendable), due }, threshold: `owed > spendable, ≤ ${p.days} days before due` },
        impactCRC: gap, actWithinDays: left, confidence: 0.85,
        action: { label: 'See the forecast', kind: 'open', payload: { to: '/coach#forecast' } },
        dedupeKey: `R29:${a.id}:${due}`,
      }));
    }
    return out;
  },
});

export const R30 = rule({
  id: 'R30', name: 'Interest charged', trigger: 'Interest or late fees charged on a card this month',
  defaults: {},
  evaluate(ctx) {
    const out: Insight[] = [];
    const ids = new Set(cards(ctx).map((a) => a.id));
    const by = new Map<string, number>();
    for (const t of ctx.monthTxs) {
      if (t.kind !== 'expense' || !ids.has(t.from.accountId) || t.currency !== 'CRC') continue;
      const cat = t.categoryId ? ctx.cat.get(t.categoryId)?.name ?? '' : '';
      if (INTEREST_RE.test(t.description) || INTEREST_RE.test(cat)) by.set(t.from.accountId, (by.get(t.from.accountId) ?? 0) + t.amount);
    }
    for (const [id, amt] of by) {
      const a = ctx.acc.get(id)!;
      out.push(make({
        ruleId: 'R30', severity: 'warning', title: `${a.name} charged ${crc(amt)} in interest or fees this month`,
        body: ctx.say(`That's about ${crc(amt * 12)} a year for nothing. Paying the full statement balance by the due date makes it zero.`, `Paying the full statement by the due date brings this to zero — about ${crc(amt * 12)} a year back in your pocket.`),
        why: { formula: 'card charges whose description or category says interest / fee', inputs: { thisMonth: crc(amt), yearly: crc(amt * 12) }, threshold: '> ₡0' },
        impactCRC: amt * 12, actWithinDays: 20, confidence: 0.9,
        action: { label: 'See the charges', kind: 'open', payload: { to: `/transactions?month=${ctx.month}` } },
        dedupeKey: `R30:${id}:${ctx.month}`,
      }));
    }
    return out;
  },
});

export const R31 = rule({
  id: 'R31', name: 'Tasa Cero load', trigger: 'Installments over 15 % of income, or a third plan opened while two are running',
  defaults: { share: 0.15, plans: 3 }, labels: { share: 'Flag above (share of income)', plans: 'Plans at once' },
  evaluate(ctx, p) {
    const active = (ctx.installments ?? []).filter((x) => x.status === 'active' && x.currency === 'CRC' && x.purchaseDate <= ctx.today && addDays(x.firstChargeDate, x.months * 31) >= ctx.today);
    if (!active.length) return [];
    const monthly = active.reduce((s, x) => s + Math.round(x.total / x.months), 0);
    const share = ctx.avgMonthlyIncome > 0 ? monthly / ctx.avgMonthlyIncome : 0;
    const newOne = active.some((x) => x.purchaseDate.slice(0, 7) === ctx.month);
    if (share <= p.share && !(active.length >= p.plans && newOne)) return [];
    return [make({
      ruleId: 'R31', severity: share > p.share ? 'warning' : 'heads_up',
      title: share > p.share ? `Tasa Cero cuotas take ${pct(share)} of your income (${crc(monthly)}/month)` : `${active.length} Tasa Cero plans running at once`,
      body: ctx.say('Zero interest still fills next year’s months. Hold new plans until one finishes.', 'Each plan is small, but together they reserve part of every paycheck. Letting one finish first keeps room to breathe.'),
      why: { formula: 'sum of active cuotas ÷ usual monthly income', inputs: { plans: active.length, cuotas: crc(monthly), income: crc(ctx.avgMonthlyIncome) }, threshold: `> ${pct(p.share)}, or ${p.plans}+ plans with one new this month` },
      impactCRC: monthly, actWithinDays: 30, confidence: 0.9,
      action: { label: 'Open Tasa Cero', kind: 'open', payload: { to: '/tasa-cero' } },
      dedupeKey: `R31:${ctx.month}`,
    })];
  },
});
