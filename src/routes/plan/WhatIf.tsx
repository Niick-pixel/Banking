/**
 * Plan → What if: how long would your money last? Starts from today's real position (liquid money, your usual
 * income and living costs, the debts you pay) and lets you stack what-ifs: income stops or drops, a one-off
 * cost, a new loan, the dollar moves, living costs cut. 24 months, the month money runs out, in plain words.
 * Scenarios can be saved (pref `whatIfPresets`). Math in domain/whatif.ts.
 */
import { useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { onLedger, useLedger } from '../../app/data';
import { usePref } from '../../app/prefs';
import { Glass, shortMoney } from '../../design/components';
import { InfoTip } from '../../design/components/InfoTip';
import { GlassBtn } from '../../design/liquid';
import { PageHeader, Toast } from '../../ui/Sheet';
import { newId } from '../../db/repo';
import { debtStatus } from '../../domain/ledger';
import { usdFlowsByMonth } from '../../domain/dollars';
import { buildBase, HORIZON, regularNet, isEmptyScenario, monthName, monthsToAverage, simulate, summarize, type WhatIfScenario } from '../../domain/whatif';
import { formatMoney, parseAmountInput } from '../../lib/money';
import { todayISO } from '../../lib/dates';
import { usePalette } from '../reports/kit';
import './whatif.css';

const crc = (n: number) => formatMoney(Math.round(n), 'CRC', { decimals: 0 });
const MS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (mk: string) => `${MS[Number(mk.slice(5, 7)) - 1]} ${mk.slice(2, 4)}`;

/** The controls, as typed (strings, so a half-typed number isn't lost). */
interface Form {
  income: 'same' | 'drop' | 'stop'; dropPct: string; incomeFrom: number;
  oneOff: string; oneOffMonth: number; oneOffLabel: string;
  loan: string; loanRate: string; loanMonths: string; loanStart: number; loanReceived: boolean;
  rate: string; cutPct: number;
}
const EMPTY: Form = { income: 'same', dropPct: '30', incomeFrom: 1, oneOff: '', oneOffMonth: 1, oneOffLabel: '', loan: '', loanRate: '18', loanMonths: '36', loanStart: 1, loanReceived: false, rate: '', cutPct: 0 };

const num = (s: string) => { const v = Number(s.replace(',', '.')); return Number.isFinite(v) ? v : 0; };
function toScenario(f: Form): WhatIfScenario {
  const sc: WhatIfScenario = {};
  if (f.income !== 'same') sc.income = { fromMonth: f.incomeFrom, dropPct: f.income === 'stop' ? 100 : Math.max(0, Math.min(100, num(f.dropPct))) };
  const one = parseAmountInput(f.oneOff, 'CRC') ?? 0;
  if (one > 0) sc.oneOffs = [{ month: f.oneOffMonth, amount: one, label: f.oneOffLabel.trim() || undefined }];
  const loan = parseAmountInput(f.loan, 'CRC') ?? 0;
  const months = Math.round(num(f.loanMonths));
  if (loan > 0 && months > 0) sc.loan = { amount: loan, annualRateBps: Math.round(Math.max(0, num(f.loanRate)) * 100), months: Math.min(600, months), startMonth: f.loanStart, received: f.loanReceived };
  const rate = num(f.rate);
  if (rate > 0) sc.rate = Math.round(rate * 100);
  if (f.cutPct > 0) sc.livingCutPct = f.cutPct;
  return sc;
}
function fromScenario(sc: WhatIfScenario): Form {
  const o = sc.oneOffs?.[0];
  return {
    ...EMPTY,
    income: !sc.income ? 'same' : sc.income.dropPct >= 100 ? 'stop' : 'drop', dropPct: sc.income && sc.income.dropPct < 100 ? String(sc.income.dropPct) : EMPTY.dropPct, incomeFrom: sc.income?.fromMonth ?? 1,
    oneOff: o ? String(Math.round(o.amount / 100)) : '', oneOffMonth: o?.month ?? 1, oneOffLabel: o?.label ?? '',
    loan: sc.loan ? String(Math.round(sc.loan.amount / 100)) : '', loanRate: sc.loan ? String(sc.loan.annualRateBps / 100) : EMPTY.loanRate, loanMonths: sc.loan ? String(sc.loan.months) : EMPTY.loanMonths, loanStart: sc.loan?.startMonth ?? 1, loanReceived: sc.loan?.received ?? false,
    rate: sc.rate ? String(sc.rate / 100) : '', cutPct: sc.livingCutPct ?? 0,
  };
}

export default function WhatIf() {
  const l = useLedger();
  const today = todayISO();
  const pal = usePalette();
  const [presets, setPresets] = usePref('whatIfPresets');
  const [form, setForm] = useState<Form>(EMPTY);
  const [presetName, setPresetName] = useState('');
  const [toast, setToast] = useState<{ msg: string; undo?: () => void } | null>(null);
  const set = (p: Partial<Form>) => setForm((f) => ({ ...f, ...p }));

  const base = useMemo(() => onLedger(l, `whatif-base:${today}`, () => {
    const months = monthsToAverage(l.flows.keys(), today.slice(0, 7), 6);
    const liquid = l.accounts.filter((a) => a.isLiquid && !a.archived && a.type !== 'credit_card').map((a) => ({ currency: a.currency, balance: l.balances.get(a.id)?.total ?? 0 }));
    const debts = l.debts.filter((d) => d.status === 'active').map((d) => ({ debt: d, balance: Math.max(0, debtStatus(d, l.transactions).balance) }));
    const rate = l.toCRC(100_00, 'USD'); // céntimos for $100 → céntimos per $1 × 100
    return buildBase({ today, flows: l.flows, usd: usdFlowsByMonth(l.transactions, l.flowCtx, months), months, liquid, debts, transactions: l.transactions, rate: Math.round(rate / 100) });
  }), [l, today]);

  const sc = useMemo(() => toScenario(form), [form]);
  const baseline = useMemo(() => simulate(base), [base]);
  const res = useMemo(() => simulate(base, sc), [base, sc]);
  const lines = useMemo(() => summarize(res, baseline, sc), [res, baseline, sc]);
  const changed = !isEmptyScenario(sc);
  const monthOpts = useMemo(() => Array.from({ length: HORIZON }, (_, i) => ({ n: i + 1, label: `${i + 1} · ${monthName(baseline.months[i]!.month)}` })), [baseline]);
  const chart = res.months.map((m, i) => ({ x: short(m.month), now: baseline.months[i]!.end / 100, sc: m.end / 100 }));
  const first = res.months[0]!;
  const out = first.living + first.debts + first.loan;
  const usdNote = base.liquidUSD || base.incomeUSD || base.debts.some((d) => d.currency === 'USD');
  const debtTotal = base.debts.reduce((s, d) => s + (d.currency === 'USD' ? Math.round((d.payment * base.rate) / 100) : d.payment), 0);

  async function savePreset() {
    const name = presetName.trim() || `What if ${presets.length + 1}`;
    const before = presets;
    await setPresets([...presets.filter((p) => p.name !== name), { id: newId(), name, scenario: sc }]);
    setPresetName('');
    setToast({ msg: `Saved "${name}"`, undo: () => void setPresets(before) });
  }
  async function removePreset(id: string) {
    const before = presets;
    const p = presets.find((x) => x.id === id);
    await setPresets(presets.filter((x) => x.id !== id));
    setToast({ msg: `Removed "${p?.name ?? 'preset'}"`, undo: () => void setPresets(before) });
  }

  const monthSelect = (id: string, value: number, onChange: (n: number) => void, label: string) => (
    <select id={id} className="input" aria-label={label} value={value} onChange={(e) => onChange(Number(e.target.value))}>
      {monthOpts.map((o) => <option key={o.n} value={o.n}>{o.label}</option>)}
    </select>
  );

  return (
    <div className="fit">
      <PageHeader title="What if…" sub="How long would your money last? Start from today and try a few things: your income stops, a big cost, a new loan, the dollar moves." />
      <div className="scroll-box fill wi-scroll" tabIndex={0} aria-label="What if">
        <div className="wi-page">
          <div className="kpi-row">
            <section className="home-card lg-card kpi">
              <div className="kpi-top"><span className="kpi-label">Runway</span><InfoTip text="The number of months until the money left at the end of a month goes below zero. 'Lasts 24+ months' means it never does in the two years shown." /></div>
              <div className="kpi-val" style={{ color: res.runway === null ? 'var(--income)' : res.runway <= 6 ? 'var(--expense)' : undefined }}>{res.runway === null ? '24+ months' : `${res.runway} month${res.runway === 1 ? '' : 's'}`}</div>
              <div className="kpi-sub">{res.runway === null ? 'Your money lasts the two years' : `Runs out in ${monthName(res.months[res.runway - 1]!.month)}`}</div>
            </section>
            <section className="home-card lg-card kpi">
              <div className="kpi-top"><span className="kpi-label">Money now</span><InfoTip text="What's in your liquid accounts today (Settings → Accounts, 'liquid'), dollars converted at the rate. Cards, funds that aren't liquid and investments are left out." /></div>
              <div className="kpi-val money">{crc(first.start)}</div>
              <div className="kpi-sub">{base.liquidUSD ? <>incl. {formatMoney(base.liquidUSD, 'USD', { decimals: 0 })} at ₡{(res.rate / 100).toFixed(2)}</> : 'In your liquid accounts'}</div>
            </section>
            <section className="home-card lg-card kpi">
              <div className="kpi-top"><span className="kpi-label">A usual month</span><InfoTip text={`Income and living costs are the average of the last ${base.monthsAveraged} full month${base.monthsAveraged === 1 ? '' : 's'}, on the same basis as Home. Loan payments are each active debt's planned monthly payment (or what you paid on average), and stop once the debt is paid.`} /></div>
              <div className="kpi-val money" style={{ color: regularNet(first) < 0 ? 'var(--expense)' : undefined }}>{regularNet(first) >= 0 ? '+' : '−'}{crc(Math.abs(regularNet(first)))}</div>
              <div className="kpi-sub">{crc(first.income)} in · {crc(out)} out</div>
            </section>
            <section className="home-card lg-card kpi">
              <div className="kpi-top"><span className="kpi-label">After 24 months</span></div>
              <div className="kpi-val money" style={{ color: res.months.at(-1)!.end < 0 ? 'var(--expense)' : undefined }}>{res.months.at(-1)!.end < 0 ? '−' : ''}{crc(Math.abs(res.months.at(-1)!.end))}</div>
              <div className="kpi-sub">{changed ? <>As things are: {crc(baseline.months.at(-1)!.end)}</> : `In ${monthName(res.months.at(-1)!.month)}`}</div>
            </section>
          </div>

          <div className="wi-main">
            <Glass strong pad={16} className="rep-card wi-chart-card">
              <div className="rep-head"><h2 className="card-h">Money left at the end of each month</h2></div>
              <div className="wi-chart">
                <ResponsiveContainer>
                  <LineChart data={chart} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke={pal.grid} vertical={false} />
                    <XAxis dataKey="x" tick={{ fill: pal.axis, fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={16} />
                    <YAxis tick={{ fill: pal.axis, fontSize: 11 }} axisLine={false} tickLine={false} width={56} tickFormatter={(v: number) => shortMoney(v * 100)} />
                    <Tooltip formatter={(v: number) => crc(v * 100)} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <ReferenceLine y={0} stroke={pal.expense} strokeDasharray="4 4" />
                    {res.runway !== null && <ReferenceLine x={chart[res.runway - 1]!.x} stroke={pal.faint} strokeDasharray="4 4" label={{ value: 'Runs out', fill: pal.axis, fontSize: 11, position: 'insideTopRight' }} />}
                    {changed && <Line dataKey="now" name="As things are" stroke={pal.faint} strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} />}
                    <Line dataKey="sc" name={changed ? 'With your what-ifs' : 'As things are'} stroke={pal.income} strokeWidth={2.5} dot={false} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <ul className="wi-summary" aria-label="In plain words">{lines.map((t) => <li key={t}>{t}</li>)}</ul>
            </Glass>

            <Glass strong pad={16} className="rep-card wi-controls">
              <div className="rep-head"><h2 className="card-h">What if…</h2>{changed && <GlassBtn className="btn btn-sm btn-ghost" onClick={() => setForm(EMPTY)}>Clear</GlassBtn>}</div>

              <fieldset className="wi-group"><legend>Income</legend>
                <div className="wi-line">
                  <select className="input" aria-label="What happens to your income" value={form.income} onChange={(e) => set({ income: e.target.value as Form['income'] })}>
                    <option value="same">Keeps coming</option><option value="drop">Drops by…</option><option value="stop">Stops</option>
                  </select>
                  {form.income === 'drop' && <span className="wi-pct"><input className="input" inputMode="decimal" aria-label="Drop, percent" value={form.dropPct} onChange={(e) => set({ dropPct: e.target.value })} /><span className="small faint">%</span></span>}
                </div>
                {form.income !== 'same' && <div className="field"><label htmlFor="wi-if">From month</label>{monthSelect('wi-if', form.incomeFrom, (n) => set({ incomeFrom: n }), 'From month')}</div>}
              </fieldset>

              <fieldset className="wi-group"><legend>A one-off cost</legend>
                <div className="wi-line">
                  <input className="input" inputMode="decimal" placeholder="Amount, e.g. 800k" aria-label="One-off cost, colones" value={form.oneOff} onChange={(e) => set({ oneOff: e.target.value })} />
                  <input className="input" placeholder="What (optional)" aria-label="What the cost is" value={form.oneOffLabel} onChange={(e) => set({ oneOffLabel: e.target.value })} />
                </div>
                {form.oneOff && <div className="field"><label htmlFor="wi-om">In month</label>{monthSelect('wi-om', form.oneOffMonth, (n) => set({ oneOffMonth: n }), 'In month')}</div>}
              </fieldset>

              <fieldset className="wi-group"><legend>A new loan <InfoTip text="The cuota is the usual level payment (French amortisation): the same amount each month, mostly interest at first. Tick 'the money lands in your account' if you'd get the cash; leave it off if the loan pays for something straight away, like a car." /></legend>
                <div className="wi-line three">
                  <input className="input" inputMode="decimal" placeholder="Amount" aria-label="Loan amount, colones" value={form.loan} onChange={(e) => set({ loan: e.target.value })} />
                  <span className="wi-pct"><input className="input" inputMode="decimal" aria-label="Yearly rate, percent" value={form.loanRate} onChange={(e) => set({ loanRate: e.target.value })} /><span className="small faint">% a year</span></span>
                  <span className="wi-pct"><input className="input" inputMode="numeric" aria-label="Months" value={form.loanMonths} onChange={(e) => set({ loanMonths: e.target.value })} /><span className="small faint">months</span></span>
                </div>
                {sc.loan && <>
                  <div className="field"><label htmlFor="wi-ls">First cuota in</label>{monthSelect('wi-ls', form.loanStart, (n) => set({ loanStart: n }), 'First cuota in')}</div>
                  <label className="wi-check"><input type="checkbox" checked={form.loanReceived} onChange={(e) => set({ loanReceived: e.target.checked })} /> The money lands in your account</label>
                  <p className="small muted" style={{ margin: 0 }}>Cuota: <b className="money">{crc(res.cuota)}</b> a month for {sc.loan.months} months.</p>
                </>}
              </fieldset>

              <fieldset className="wi-group"><legend>The dollar <InfoTip text="Applies from the first month to everything in dollars: dollar savings, income that comes in dollars, costs paid in dollars and dollar loans." /></legend>
                <div className="wi-line">
                  <span className="wi-pct"><span className="small faint">₡</span><input className="input" inputMode="decimal" placeholder={base.rate ? (base.rate / 100).toFixed(2) : 'rate'} aria-label="Dollar rate, colones per dollar" value={form.rate} onChange={(e) => set({ rate: e.target.value })} /><span className="small faint">per $1</span></span>
                </div>
                {!usdNote && <p className="small faint" style={{ margin: 0 }}>Nothing of yours is in dollars, so the rate changes nothing here.</p>}
              </fieldset>

              <fieldset className="wi-group"><legend>Cut living costs</legend>
                <div className="wi-line">
                  <input type="range" className="wi-slider" min={0} max={50} step={5} value={form.cutPct} aria-label="Cut living costs, percent" onChange={(e) => set({ cutPct: Number(e.target.value) })} />
                  <b className="wi-cut">{form.cutPct}%</b>
                </div>
                {form.cutPct > 0 && <p className="small muted" style={{ margin: 0 }}>{crc(Math.round((base.living * form.cutPct) / 100))} less a month.</p>}
              </fieldset>

              <div className="wi-presets">
                <div className="wi-line">
                  <input className="input" placeholder="Name this scenario" aria-label="Preset name" value={presetName} onChange={(e) => setPresetName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && changed) void savePreset(); }} />
                  <GlassBtn className="btn btn-sm" disabled={!changed} onClick={() => void savePreset()}>Save</GlassBtn>
                </div>
                {presets.length > 0 && <ul className="wi-preset-list" aria-label="Saved scenarios">{presets.map((p) => (
                  <li key={p.id}>
                    <button type="button" className="chip" onClick={() => setForm(fromScenario(p.scenario))}>{p.name}</button>
                    <button type="button" className="icon-btn" aria-label={`Remove ${p.name}`} title="Remove" onClick={() => void removePreset(p.id)}><Trash2 size={14} /></button>
                  </li>))}</ul>}
              </div>
            </Glass>
          </div>

          <Glass strong pad={16} className="rep-card">
            <div className="rep-head"><h2 className="card-h">Month by month</h2><span className="small faint">{base.debts.length ? `${base.debts.length} debt${base.debts.length === 1 ? '' : 's'}, ${crc(debtTotal)} a month now` : 'No debt payments'}</span></div>
            <div className="wi-rows" role="table" aria-label="Month by month">
              <div className="wi-row wi-headrow" role="row">
                <span role="columnheader">Month</span><span role="columnheader" className="r">Income</span><span role="columnheader" className="r">Living costs</span><span role="columnheader" className="r">Debts</span><span role="columnheader" className="r">New loan</span><span role="columnheader" className="r">One-off</span><span role="columnheader" className="r">Left at the end</span>
              </div>
              {res.months.map((m) => (
                <div key={m.n} role="row" className={`wi-row ${m.end < 0 ? 'neg' : ''} ${res.runway === m.n ? 'out' : ''}`}>
                  <span role="cell">{monthName(m.month)}</span>
                  <span role="cell" className="r money">{crc(m.income + m.loanIn)}</span>
                  <span role="cell" className="r money">{crc(m.living)}</span>
                  <span role="cell" className="r money">{m.debts ? crc(m.debts) : '—'}</span>
                  <span role="cell" className="r money">{m.loan ? crc(m.loan) : '—'}</span>
                  <span role="cell" className="r money">{m.oneOff ? crc(m.oneOff) : '—'}</span>
                  <span role="cell" className="r money"><b>{m.end < 0 ? '−' : ''}{crc(Math.abs(m.end))}</b></span>
                </div>
              ))}
            </div>
            <details className="wi-how">
              <summary className="small">How this is worked out</summary>
              <ul className="small muted">
                <li><b>Money now</b> is your liquid accounts today. Month 1 is {monthName(base.startMonth)}.</li>
                <li><b>Income and living costs</b> are the average of the last {base.monthsAveraged} full months, as Home counts them (refunds netted, dollars converted). Loan interest is taken out of living costs because the loan payments below already include it.</li>
                <li><b>Debts:</b> each active debt's planned monthly payment, or what you paid on average when none is set. A debt stops once it's paid off. Card purchases are already in living costs.</li>
                <li><b>Not counted:</b> savings transfers, money you lend, aguinaldo or other one-time income in the future.</li>
              </ul>
            </details>
          </Glass>
        </div>
      </div>
      {toast && <Toast message={toast.msg} action={toast.undo ? 'Undo' : undefined} onAction={() => toast.undo?.()} onDone={() => setToast(null)} />}
    </div>
  );
}
