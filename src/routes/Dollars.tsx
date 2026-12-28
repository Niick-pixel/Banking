/**
 * Wealth → Dollars: how much of what you have and owe is in dollars, the net, and what a move in the rate does
 * to your net worth and to each month. The rate's last 12 months from the rates saved on this device, with the
 * source and date of the latest one. Math in domain/dollars.ts.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { onLedger, useLedger } from '../app/data';
import { Glass, Segmented } from '../design/components';
import { InfoTip } from '../design/components/InfoTip';
import { PageHeader } from '../ui/Sheet';
import { debtStatus } from '../domain/ledger';
import { planProgress } from '../domain/installments';
import { averageUsdFlow, dollarPosition, moveEffect, moveWords, rateTrend, usdFlowsByMonth, type HoldKind, type OweKind } from '../domain/dollars';
import { monthsToAverage } from '../domain/whatif';
import { shortDay, sourceWords } from '../fx/rateLabel';
import { formatMoney } from '../lib/money';
import { todayISO } from '../lib/dates';
import { usePalette } from './reports/kit';
import './plan/whatif.css';

const crc = (n: number) => formatMoney(Math.round(n), 'CRC', { decimals: 0 });
const usd = (n: number) => formatMoney(Math.round(n), 'USD', { decimals: 0 });
const rate = (c: number) => `₡${(c / 100).toFixed(2)}`;
const HOLD: Record<HoldKind, string> = { account: 'Account', fund: 'Fund or savings', investment: 'Investment', lent: 'Lent out' };
const OWE: Record<OweKind, string> = { card: 'Card, dollar side', debt: 'Loan', 'tasa-cero': 'Tasa Cero still to bill' };
const MS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export default function Dollars() {
  const l = useLedger();
  const today = todayISO();
  const pal = usePalette();
  const [delta, setDelta] = useState<'10' | '25' | '50'>('10');
  const d = Number(delta);

  const data = useMemo(() => onLedger(l, `dollars:${today}`, () => {
    const pos = dollarPosition({
      accounts: l.accounts, balance: (id) => l.balances.get(id)?.total ?? 0,
      debts: l.debts.filter((x) => x.status === 'active').map((x) => ({ id: x.id, name: x.creditor, currency: x.currency, balance: Math.max(0, debtStatus(x, l.transactions).balance) })),
      pending: l.installments.filter((p) => p.status === 'active').map((p) => ({ id: p.id, name: p.description, currency: p.currency, amount: planProgress(p, today).pending })),
    });
    const months = monthsToAverage(l.flows.keys(), today.slice(0, 7), 6);
    const flow = averageUsdFlow(usdFlowsByMonth(l.transactions, l.flowCtx, months));
    const trend = rateTrend(l.rates, today, 12);
    return { pos, flow, trend };
  }), [l, today]);
  const { pos, flow, trend } = data;
  const now = Math.round(l.toCRC(100_00, 'USD') / 100); // céntimos per $1
  const words = moveWords(pos.net, flow.net, d);
  const chart = trend.points.map((p) => ({ x: p.date, sell: p.sell / 100, buy: p.buy / 100 }));
  const latest = trend.latest;
  const hasAny = pos.held.length || pos.owed.length || flow.income || flow.living || flow.payments;

  return (
    <div className="fit">
      <PageHeader title="Dollars" sub="What you hold and owe in dollars, and what the exchange rate does to you." />
      <div className="scroll-box fill wi-scroll" tabIndex={0} aria-label="Dollars">
        <div className="wi-page">
          <div className="kpi-row">
            <section className="home-card lg-card kpi">
              <div className="kpi-top"><span className="kpi-label">Held in dollars</span></div>
              <div className="kpi-val money">{usd(pos.heldTotal)}</div>
              <div className="kpi-sub">≈ {crc(moveEffect(pos.heldTotal, now))} · {pos.held.length} place{pos.held.length === 1 ? '' : 's'}</div>
            </section>
            <section className="home-card lg-card kpi">
              <div className="kpi-top"><span className="kpi-label">Owed in dollars</span></div>
              <div className="kpi-val money">{usd(pos.owedTotal)}</div>
              <div className="kpi-sub">≈ {crc(moveEffect(pos.owedTotal, now))} · cards, loans, Tasa Cero</div>
            </section>
            <section className="home-card lg-card kpi">
              <div className="kpi-top"><span className="kpi-label">Net in dollars</span><InfoTip text="Held minus owed. Positive: a higher dollar makes you richer in colones. Negative: you owe more dollars than you hold, so a higher dollar makes your debts heavier." /></div>
              <div className="kpi-val money" style={{ color: pos.net < 0 ? 'var(--expense)' : undefined }}>{pos.net < 0 ? '−' : ''}{usd(Math.abs(pos.net))}</div>
              <div className="kpi-sub">{pos.net > 0 ? 'You gain when the dollar rises' : pos.net < 0 ? 'You lose when the dollar rises' : 'Balanced'}</div>
            </section>
            <section className="home-card lg-card kpi">
              <div className="kpi-top"><span className="kpi-label">Rate now</span></div>
              <div className="kpi-val money">{now ? rate(now) : '—'}</div>
              <div className="kpi-sub">{latest ? <>{sourceWords(latest.source, 'sell')}, {shortDay(latest.date, today)}</> : 'No rate saved yet'}</div>
            </section>
          </div>

          <div className="dl-two dl-top">
            <Glass strong pad={16} className="rep-card">
              <div className="rep-head"><h2 className="card-h">If the rate moves</h2><Segmented label="Size of the move" value={delta} onChange={setDelta} options={[{ value: '10', label: '₡10' }, { value: '25', label: '₡25' }, { value: '50', label: '₡50' }]} /></div>
              {!hasAny ? <p className="small muted" style={{ margin: 0 }}>Nothing of yours is in dollars, so the rate doesn't touch you. Dollar accounts, cards and loans show up here once you add them.</p> : (
                <ul className="dl-words" aria-label="What the rate does">
                  <li className={`tone-${words.tone}`}>{words.worth}</li>
                  <li>{words.month}</li>
                </ul>
              )}
              <dl className="dl-flow" aria-label="A usual month in dollars">
                <dt>Income in dollars</dt><dd className="money">{usd(flow.income)}</dd>
                <dt>Spent in dollars</dt><dd className="money">{usd(flow.living)}</dd>
                <dt>Debt payments in dollars</dt><dd className="money">{usd(flow.payments)}</dd>
                <dt className="total">Net a month</dt><dd className="money total">{flow.net < 0 ? '−' : ''}{usd(Math.abs(flow.net))}</dd>
                <dt>₡{d} more per dollar, a month</dt><dd className="money">{flow.net < 0 ? '−' : flow.net > 0 ? '+' : ''}{crc(Math.abs(moveEffect(flow.net, d * 100)))}</dd>
                <dt>₡{d} more per dollar, net worth</dt><dd className="money">{pos.net < 0 ? '−' : pos.net > 0 ? '+' : ''}{crc(Math.abs(moveEffect(pos.net, d * 100)))}</dd>
              </dl>
              <p className="small faint" style={{ margin: 0 }}>A usual month is the average of the last {flow.months} full months. Try a bigger change on <Link to="/plan/what-if">What if</Link>.</p>
            </Glass>

            <Glass strong pad={16} className="rep-card dl-rate">
              <div className="rep-head"><h2 className="card-h">The rate, last 12 months</h2><span className="small faint">{latest ? <>Latest: {sourceWords(latest.source, 'sell')}, {shortDay(latest.date, today)}</> : 'No rates saved'}</span></div>
              {chart.length < 2 ? <p className="small muted" style={{ margin: 0 }}>Not enough saved rates for a chart yet. Rates are saved as the app looks them up each day.</p> : <>
                <div className="dl-chart">
                  <ResponsiveContainer>
                    <LineChart data={chart} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                      <XAxis dataKey="x" tick={{ fill: pal.axis, fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={28} tickFormatter={(v: string) => `${MS[Number(v.slice(5, 7)) - 1]} ${v.slice(2, 4)}`} />
                      <YAxis tick={{ fill: pal.axis, fontSize: 11 }} axisLine={false} tickLine={false} width={44} domain={['dataMin - 2', 'dataMax + 2']} tickFormatter={(v: number) => `₡${Math.round(v)}`} />
                      <Tooltip formatter={(v: number, n: string) => [`₡${v.toFixed(2)}`, n]} labelFormatter={(v: string) => shortDay(v, today)} />
                      <Line dataKey="sell" name="Sell (venta)" stroke={pal.income} strokeWidth={2} dot={false} isAnimationActive={false} />
                      <Line dataKey="buy" name="Buy (compra)" stroke={pal.faint} strokeWidth={1.5} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
                <p className="small muted" style={{ margin: 0 }}>
                  {trend.change === 0 ? 'About where it was a year ago.' : <>{trend.change > 0 ? 'Up' : 'Down'} {rate(Math.abs(trend.change))} since {shortDay(trend.first!.date, today)}.</>}
                  {trend.min && trend.max && <> Lowest {rate(trend.min.sell)} ({shortDay(trend.min.date, today)}), highest {rate(trend.max.sell)} ({shortDay(trend.max.date, today)}).</>}
                </p>
              </>}
            </Glass>
          </div>

          <div className="dl-two">
            <Glass strong pad={16} className="rep-card">
              <div className="rep-head"><h2 className="card-h">Held in dollars</h2></div>
              {!pos.held.length ? <p className="small muted" style={{ margin: 0 }}>No dollar accounts with money in them.</p> : (
                <div className="dl-rows">
                  {pos.held.map((h) => <div key={h.id} className="dl-row"><span><b>{h.name}</b><span className="small faint">{HOLD[h.kind]}</span></span><span className="r money">{usd(h.usd)}</span><span className="r small faint">{crc(moveEffect(h.usd, now))}</span></div>)}
                  <div className="dl-row total"><span>Total</span><span className="r money">{usd(pos.heldTotal)}</span><span className="r small">{crc(moveEffect(pos.heldTotal, now))}</span></div>
                </div>
              )}
            </Glass>
            <Glass strong pad={16} className="rep-card">
              <div className="rep-head"><h2 className="card-h">Owed in dollars</h2></div>
              {!pos.owed.length ? <p className="small muted" style={{ margin: 0 }}>Nothing owed in dollars.</p> : (
                <div className="dl-rows">
                  {pos.owed.map((o) => <div key={o.id} className="dl-row"><span><b>{o.name}</b><span className="small faint">{OWE[o.kind]}</span></span><span className="r money">{usd(o.usd)}</span><span className="r small faint">{crc(moveEffect(o.usd, now))}</span></div>)}
                  <div className="dl-row total"><span>Total</span><span className="r money">{usd(pos.owedTotal)}</span><span className="r small">{crc(moveEffect(pos.owedTotal, now))}</span></div>
                </div>
              )}
              <details className="wi-how">
                <summary className="small">How this is worked out</summary>
                <ul className="small muted">
                  <li><b>Held:</b> every dollar account's balance today (cards with money in favour too). Funds inside an account are part of its balance.</li>
                  <li><b>Owed:</b> the dollar side of your cards, active dollar loans, and dollar Tasa Cero cuotas not billed yet.</li>
                  <li><b>A move of ₡{d}</b> changes each dollar by ₡{d}: the net in dollars × ₡{d}. Colones are shown at today's sell rate.</li>
                  <li><b>A usual month:</b> income received in dollars, spending in dollars (refunds netted) and payments to dollar debts, averaged. Card payments aren't counted again: the purchases already were.</li>
                </ul>
              </details>
            </Glass>
          </div>
        </div>
      </div>
    </div>
  );
}
