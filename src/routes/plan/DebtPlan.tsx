/**
 * Payoff plan (v0.41): every debt and card balance in one plan. Pay all minimums, then send what's
 * extra to one debt at a time — highest rate first (avalanche, least interest) or smallest balance
 * first (snowball, quickest wins). Shows the debt-free date, interest, and the order.
 */
import { useMemo } from 'react';
import { Area, AreaChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useLedger } from '../../app/data';
import { usePref } from '../../app/prefs';
import { Glass, Pill, Segmented } from '../../design/components';
import { InfoTip } from '../../design/components/InfoTip';
import { PageHeader } from '../../ui/Sheet';
import { debtStatus } from '../../domain/ledger';
import { cardMinimum, debtPlan, type PlanDebt, type PlanKind } from '../../domain/planning';
import { shiftMk } from '../../domain/reportQuery';
import { parseAmountInput } from '../../lib/money';
import { todayISO } from '../../lib/dates';
import { crc, Empty, mLabel, mLong, short, Stat, usePalette } from '../reports/kit';

const KIND_LABEL: Record<PlanKind, string> = { avalanche: 'Highest rate first', snowball: 'Smallest balance first', minimums: 'Minimums only' };
const STEPS = [0, 10_000_00, 25_000_00, 50_000_00, 100_000_00, 200_000_00];

export default function DebtPlan() {
  const l = useLedger();
  const pal = usePalette();
  const today = todayISO();
  const thisMk = today.slice(0, 7);
  const [cfg, setCfg] = usePref('debtPlan');
  const set = (patch: Partial<typeof cfg>) => void setCfg({ ...cfg, ...patch });

  const all = useMemo(() => {
    const out: (PlanDebt & { source: 'debt' | 'card'; rateKnown: boolean; minKnown: boolean })[] = [];
    for (const d of l.debts) {
      if (d.status !== 'active') continue;
      const bal = l.toCRC(debtStatus(d, l.transactions).balance, d.currency);
      if (bal <= 0) continue;
      const min = d.plannedMonthlyPayment ? l.toCRC(d.plannedMonthlyPayment, d.currency) : cardMinimum(bal);
      out.push({ id: d.id, name: d.creditor, balance: bal, annualRateBps: d.annualRateBps, minPayment: Math.min(min, bal), source: 'debt', rateKnown: true, minKnown: !!d.plannedMonthlyPayment });
    }
    for (const a of l.accounts) {
      if (a.type !== 'credit_card' || a.archived) continue;
      const owed = -l.toCRC(l.balances.get(a.id)?.total ?? 0, a.currency);
      if (owed <= 0) continue;
      out.push({ id: a.id, name: a.name, balance: owed, annualRateBps: a.cardAnnualRateBps ?? 0, minPayment: cardMinimum(owed), source: 'card', rateKnown: a.cardAnnualRateBps !== undefined, minKnown: false });
    }
    return out;
  }, [l.debts, l.accounts, l.transactions, l.balances, l.toCRC]);

  const debts = all.filter((d) => !cfg.skip.includes(d.id));
  const mins = debts.reduce((s, d) => s + d.minPayment, 0);
  const budget = mins + cfg.extra;
  const kind: PlanKind = cfg.kind === 'minimums' ? 'avalanche' : cfg.kind;
  const plans = useMemo(() => ({
    avalanche: debtPlan(debts, budget, 'avalanche'), snowball: debtPlan(debts, budget, 'snowball'), minimums: debtPlan(debts, 0, 'minimums'),
  }), [debts.map((d) => d.id).join(), budget]); // eslint-disable-line react-hooks/exhaustive-deps
  const plan = plans[kind];
  const other = plans[kind === 'avalanche' ? 'snowball' : 'avalanche'];
  const freeMk = plan.months === null ? null : shiftMk(thisMk, plan.months);
  const total = debts.reduce((s, d) => s + d.balance, 0);
  const step = Math.max(1, Math.ceil(plan.track.length / 60));
  const chart = plan.track.filter((_, i) => i % step === 0 || i === plan.track.length - 1).map((t) => ({ x: mLabel(shiftMk(thisMk, t.m)), ...Object.fromEntries(Object.entries(t.byDebt).map(([k, v]) => [k, v / 100])) }));
  const name = (id: string) => all.find((d) => d.id === id)?.name ?? id;

  return (
    <div className="fit">
      <PageHeader title="Payoff plan" sub="Every loan and card in one plan: minimums on all, everything extra to one debt at a time.">
        <span className="rq-range no-print"><Segmented label="Order" value={kind} onChange={(v) => set({ kind: v })} options={[{ value: 'avalanche', label: 'Highest rate first' }, { value: 'snowball', label: 'Smallest first' }]} /></span>
      </PageHeader>
      <div className="scroll-box fill" tabIndex={0} aria-label="Payoff plan">
        <div className="rq-page">
          {!all.length ? <Glass strong pad={16}><Empty>No debts or card balances to pay off. 🎉</Empty></Glass> : <>
            <Glass strong pad={16} className="rep-card">
              <div className="rq-stats">
                <Stat label="Debt-free" value={freeMk ? mLong(freeMk) : 'Not at this pace'} note={plan.months !== null ? `${plan.months} months from now` : 'The payments don’t cover the interest'} tone={freeMk ? 'rgb(var(--win))' : 'rgb(var(--loss))'} />
                <Stat label="Owed now" value={crc(total)} note={`${debts.length} debt${debts.length === 1 ? '' : 's'}`} />
                <Stat label="Paying each month" value={crc(budget)} note={`${crc(mins)} minimums + ${crc(cfg.extra)} extra`} />
                <Stat label="Interest on the way" value={crc(plan.totalInterest)} note={plans.minimums.months !== null || plans.minimums.totalInterest > plan.totalInterest ? `${crc(Math.max(0, plans.minimums.totalInterest - plan.totalInterest))} less than minimums only` : undefined} />
              </div>
              <div className="pl-extra no-print">
                <label className="field-label" htmlFor="dp-extra">Extra each month, on top of the minimums</label>
                <div className="pl-extra-row">
                  {STEPS.map((v) => <button key={v} className={`rq-step ${cfg.extra === v ? 'on' : ''}`} onClick={() => set({ extra: v })}>{v ? `+${short(v)}` : 'None'}</button>)}
                  <input id="dp-extra" className="input" inputMode="decimal" placeholder="Other ₡" defaultValue={STEPS.includes(cfg.extra) ? '' : String(cfg.extra / 100)} key={cfg.extra}
                    onBlur={(e) => { const v = e.target.value.trim() ? parseAmountInput(e.target.value, 'CRC') : null; if (v !== null && v >= 0) set({ extra: v }); }} />
                </div>
              </div>
            </Glass>

            <Glass strong pad={16} className="rep-card">
              <div className="rep-head"><h2 className="card-h">Compare <InfoTip text="Highest rate first (avalanche) always pays the least interest. Smallest balance first (snowball) clears whole debts sooner, which many people find easier to stick with. Minimums only is the cost of doing nothing extra." /></h2></div>
              <table className="rq-table">
                <thead><tr><th>Method</th><th className="r">Debt-free</th><th className="r">Months</th><th className="r">Interest</th></tr></thead>
                <tbody>{(['avalanche', 'snowball', 'minimums'] as PlanKind[]).map((k) => { const p = plans[k]; return (
                  <tr key={k} className={k === kind ? 'pl-on' : ''}><td>{k === kind ? <b>{KIND_LABEL[k]}</b> : KIND_LABEL[k]}{k === kind && <> <Pill tone="income">your plan</Pill></>}</td>
                    <td className="r">{p.months === null ? 'Never' : mLong(shiftMk(thisMk, p.months))}</td><td className="r">{p.months ?? '—'}</td><td className="r money">{crc(p.totalInterest)}</td></tr>); })}</tbody>
              </table>
              {other.totalInterest !== plan.totalInterest && <p className="small faint" style={{ margin: '8px 0 0' }}>{kind === 'avalanche' ? `Smallest-first would cost ${crc(other.totalInterest - plan.totalInterest)} more in interest.` : `Highest-rate-first would save ${crc(plan.totalInterest - other.totalInterest)} in interest.`}</p>}
            </Glass>

            <Glass strong pad={16} className="rep-card">
              <div className="rep-head"><h2 className="card-h">Order and payoff dates</h2></div>
              <div className="rq-table-wrap">
                <table className="rq-table">
                  <thead><tr><th>#</th><th>Debt</th><th className="r">Owed</th><th className="r">Rate</th><th className="r">Minimum</th><th className="r">Paid off</th><th>In plan</th></tr></thead>
                  <tbody>
                    {plan.order.map((id, i) => { const d = debts.find((x) => x.id === id)!; const pm = plan.payoffMonth[id]; return (
                      <tr key={id}><td>{i + 1}</td><td><b>{d.name}</b>{d.source === 'card' && <span className="small faint"> · card</span>}</td>
                        <td className="r money">{crc(d.balance)}</td>
                        <td className="r">{d.rateKnown ? `${(d.annualRateBps / 100).toFixed(d.annualRateBps % 100 ? 1 : 0)}%` : <span className="faint" title="Add the card's yearly rate in Accounts for an exact plan">0% ?</span>}</td>
                        <td className="r money">{crc(d.minPayment)}{!d.minKnown && <span className="faint" title="Estimated: 3 % of the balance, at least ₡5 000"> *</span>}</td>
                        <td className="r">{pm ? mLong(shiftMk(thisMk, pm)) : '—'}</td>
                        <td><input type="checkbox" checked aria-label={`Include ${d.name}`} onChange={() => set({ skip: [...cfg.skip, id] })} /></td></tr>); })}
                    {all.filter((d) => cfg.skip.includes(d.id)).map((d) => (
                      <tr key={d.id} className="faint"><td /><td>{d.name}</td><td className="r money">{crc(d.balance)}</td><td /><td /><td className="r">left out</td>
                        <td><input type="checkbox" checked={false} aria-label={`Include ${d.name}`} onChange={() => set({ skip: cfg.skip.filter((x) => x !== d.id) })} /></td></tr>))}
                  </tbody>
                </table>
              </div>
              <p className="small faint" style={{ margin: '8px 0 0' }}>* Estimated minimum (3 % of the balance, at least ₡5 000). Set a planned payment on the debt for an exact plan. Dollar debts are converted at today's rate.</p>
            </Glass>

            {chart.length > 1 && (
              <Glass strong pad={16} className="rep-card">
                <div className="rep-head"><h2 className="card-h">Balance over time</h2></div>
                <div style={{ height: 260 }}>
                  <ResponsiveContainer>
                    <AreaChart data={chart} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                      <CartesianGrid stroke={pal.grid} vertical={false} />
                      <XAxis dataKey="x" tick={{ fill: pal.axis, fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={24} />
                      <YAxis tick={{ fill: pal.axis, fontSize: 11 }} axisLine={false} tickLine={false} width={50} tickFormatter={(v: number) => short(v * 100)} />
                      <Tooltip formatter={(v: number, n: string) => [crc(v * 100), name(n)]} />
                      <Legend formatter={(n: string) => name(n)} wrapperStyle={{ fontSize: 11 }} />
                      {plan.order.map((id, i) => <Area key={id} dataKey={id} stackId="d" stroke={pal.series[i % pal.series.length]} fill={pal.series[i % pal.series.length]} fillOpacity={0.45} isAnimationActive={false} />)}
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </Glass>
            )}
          </>}
        </div>
      </div>
    </div>
  );
}
