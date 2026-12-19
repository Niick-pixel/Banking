/**
 * Crossover point (v0.41): the month your investments could pay your living costs — when
 * balance × withdrawal rate ÷ 12 reaches monthly expenses. Expenses are the median of the last 12
 * months after a Hampel filter (one-off spikes like a car repair don't distort it), growing with
 * inflation; the balance grows with your usual monthly contribution and an assumed return.
 */
import { useMemo } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useLedger } from '../../app/data';
import { usePref } from '../../app/prefs';
import { Glass } from '../../design/components';
import { InfoTip } from '../../design/components/InfoTip';
import { PageHeader } from '../../ui/Sheet';
import { legs } from '../../domain/ledger';
import { crossover, hampel, median } from '../../domain/planning';
import { shiftMk } from '../../domain/reportQuery';
import { parseAmountInput } from '../../lib/money';
import { todayISO } from '../../lib/dates';
import { crc, Empty, mLong, pct, short, Stat, usePalette } from '../reports/kit';

const DEFAULT_TYPES = ['investment', 'association_voluntary'];
const ASSET_TYPES = ['investment', 'association_voluntary', 'association_cesantia', 'savings', 'goal_savings', 'checking', 'cash'];
const yrs = (m: number) => (m < 12 ? `${m} month${m === 1 ? '' : 's'}` : `${Math.floor(m / 12)} yr${m >= 24 ? 's' : ''}${m % 12 ? ` ${m % 12} mo` : ''}`);

export default function Crossover() {
  const l = useLedger();
  const pal = usePalette();
  const today = todayISO();
  const thisMk = today.slice(0, 7);
  const [cfg, setCfg] = usePref('crossover');
  const set = (patch: Partial<typeof cfg>) => void setCfg({ ...cfg, ...patch });

  const candidates = l.accounts.filter((a) => !a.archived && ASSET_TYPES.includes(a.type));
  const chosen = new Set(cfg.accountIds.length ? cfg.accountIds : candidates.filter((a) => DEFAULT_TYPES.includes(a.type)).map((a) => a.id));
  const balance = candidates.filter((a) => chosen.has(a.id)).reduce((s, a) => s + l.toCRC(l.balances.get(a.id)?.total ?? 0, a.currency), 0);

  const months12 = Array.from({ length: 12 }, (_, i) => shiftMk(thisMk, -12 + i)).filter((m) => l.flows.has(m));
  const raw = months12.map((m) => l.flows.get(m)!.expenses);
  const filtered = hampel(raw);
  const expenses = Math.round(median(filtered));
  const spikes = raw.filter((v, i) => v !== filtered[i]).length;

  const usualContribution = useMemo(() => {
    const by = new Map<string, number>();
    const from = shiftMk(thisMk, -6);
    for (const tx of l.transactions) {
      const mk = tx.date.slice(0, 7);
      if (mk < from || mk >= thisMk || tx.kind === 'adjustment') continue;
      for (const lg of legs(tx)) if (chosen.has(lg.accountId)) by.set(mk, (by.get(mk) ?? 0) + l.toCRC(lg.amount, l.account.get(lg.accountId)?.currency ?? 'CRC'));
    }
    const tracked = Array.from({ length: 6 }, (_, i) => shiftMk(thisMk, -6 + i)).filter((m) => l.flows.has(m)); // only months you were tracking
    return Math.max(0, Math.round(median(tracked.map((m) => by.get(m) ?? 0))));
  }, [l.transactions, [...chosen].join(), thisMk]); // eslint-disable-line react-hooks/exhaustive-deps
  const contribution = cfg.contribution ?? usualContribution;

  const base = { balance, monthlyContribution: contribution, annualReturn: cfg.returnPct / 100, withdrawalRate: cfg.withdrawalPct / 100, monthlyExpenses: expenses, annualInflation: cfg.inflationPct / 100 };
  const cp = crossover(base);
  const more = crossover({ ...base, monthlyContribution: contribution + 50_000_00 });
  const progress = cp.target > 0 ? balance / cp.target : 0;
  const chart = cp.track.map((t) => ({ x: `${Number(thisMk.slice(0, 4)) + Math.floor(t.m / 12)}`, income: t.income / 100, expenses: t.expenses / 100 }));

  const num = (label: string, key: 'returnPct' | 'withdrawalPct' | 'inflationPct', tip: string) => (
    <div className="field"><span className="field-label"><label htmlFor={`co-${key}`}>{label}</label> <InfoTip text={tip} /></span>
      <input id={`co-${key}`} className="input" type="number" step="0.5" min={0} max={30} value={cfg[key]} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= 0 && v <= 30) set({ [key]: v }); }} />
    </div>
  );

  return (
    <div className="fit">
      <PageHeader title="Crossover point" sub="When could what you've invested pay your living costs?" />
      <div className="scroll-box fill" tabIndex={0} aria-label="Crossover point">
        <div className="rq-page">
          {!expenses ? <Glass strong pad={16}><Empty>Needs a few months of living costs to project from.</Empty></Glass> : <>
            <Glass strong pad={16} className="rep-card">
              <div className="rq-stats">
                <Stat label="Crossover" value={cp.months === null ? 'Not within 60 years' : cp.months === 0 ? 'Reached 🎉' : mLong(shiftMk(thisMk, cp.months))} note={cp.months ? `in ${yrs(cp.months)} at this pace` : cp.months === null ? 'Raise the contribution or the return' : undefined} tone={cp.months === null ? 'rgb(var(--loss))' : 'rgb(var(--win))'} />
                <Stat label="Your number today" value={crc(cp.target)} note={`${short(expenses)}/month × 12 ÷ ${cfg.withdrawalPct}%`} />
                <Stat label="Invested now" value={crc(balance)} note={`${pct(Math.min(1, progress))} of the way`} />
                <Stat label="Pays today" value={crc((balance * cfg.withdrawalPct) / 100 / 12)} note={`a month · ${pct(expenses ? (balance * cfg.withdrawalPct) / 100 / 12 / expenses : 0)} of your costs`} />
              </div>
              <div className="track" style={{ marginTop: 12, height: 8, borderRadius: 4 }} role="img" aria-label={`${pct(progress)} of your number`}><i style={{ width: `${Math.min(100, progress * 100)}%`, background: "rgb(var(--win))" }} /></div>
              {more.months !== null && cp.months !== null && cp.months - more.months > 0 && <p className="small faint" style={{ margin: '8px 0 0' }}>Adding ₡50 000 a month would bring it {yrs(cp.months - more.months)} sooner.</p>}
              {cp.months === null && more.months !== null && <p className="small faint" style={{ margin: '8px 0 0' }}>Adding ₡50 000 a month would get there by {mLong(shiftMk(thisMk, more.months))}.</p>}
            </Glass>

            {chart.length > 1 && (
              <Glass strong pad={16} className="rep-card">
                <div className="rep-head"><h2 className="card-h">Investment income vs living costs, per month</h2></div>
                <div style={{ height: 280 }}>
                  <ResponsiveContainer>
                    <LineChart data={chart} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                      <CartesianGrid stroke={pal.grid} vertical={false} />
                      <XAxis dataKey="x" tick={{ fill: pal.axis, fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={20} />
                      <YAxis tick={{ fill: pal.axis, fontSize: 11 }} axisLine={false} tickLine={false} width={50} tickFormatter={(v: number) => short(v * 100)} />
                      <Tooltip formatter={(v: number) => crc(v * 100)} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      {cp.months !== null && cp.months > 0 && <ReferenceLine x={`${Number(thisMk.slice(0, 4)) + Math.floor(cp.months / 12)}`} stroke={pal.faint} strokeDasharray="4 4" label={{ value: 'Crossover', fill: pal.axis, fontSize: 11, position: 'top' }} />}
                      <Line dataKey="income" name="Investments could pay" stroke={pal.income} strokeWidth={2.5} dot={false} isAnimationActive={false} />
                      <Line dataKey="expenses" name="Living costs (with inflation)" stroke={pal.expense} strokeWidth={2.5} dot={false} isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </Glass>
            )}

            <div className="rq-two">
              <Glass strong pad={16} className="rep-card">
                <div className="rep-head"><h2 className="card-h">Assumptions</h2></div>
                <div className="pl-assume">
                  {num('Yearly return %', 'returnPct', 'What your investments earn per year after fees, before inflation. Colón deposits and the association often pay 5–8 %.')}
                  {num('Withdrawal rate %', 'withdrawalPct', 'How much of the balance you could take out per year without running out. 4 % is the classic "Trinity study" rule for 30 years; 3–3.5 % is safer for longer.')}
                  {num('Inflation %', 'inflationPct', 'How fast your living costs grow per year. Costa Rica targets 3 % (±1).')}
                  <div className="field"><span className="field-label"><label htmlFor="co-contribution">Monthly contribution</label> <InfoTip text={`Usually: what went into the chosen accounts, median of the last 6 months (${crc(usualContribution)}). Type another amount to try it; clear it to go back.`} /></span>
                    <input id="co-contribution" className="input" inputMode="decimal" placeholder={`${usualContribution / 100} (usual)`} defaultValue={cfg.contribution === null ? '' : String(cfg.contribution / 100)} key={String(cfg.contribution)}
                      onBlur={(e) => { const t = e.target.value.trim(); if (!t) return set({ contribution: null }); const v = parseAmountInput(t, 'CRC'); if (v !== null && v >= 0) set({ contribution: v }); }} />
                  </div>
                </div>
                <p className="small faint" style={{ margin: '10px 0 0' }}>Living costs: {crc(expenses)} a month — the median of the last {months12.length} months{spikes ? `, after setting aside ${spikes} unusual month${spikes > 1 ? 's' : ''} (Hampel filter)` : ''}.</p>
              </Glass>
              <Glass strong pad={16} className="rep-card">
                <div className="rep-head"><h2 className="card-h">Counts as invested</h2></div>
                <div className="pl-accts">{candidates.map((a) => (
                  <label key={a.id}><input type="checkbox" checked={chosen.has(a.id)} onChange={(e) => set({ accountIds: e.target.checked ? [...chosen, a.id] : [...chosen].filter((x) => x !== a.id) })} />
                    <span>{a.name}</span><span className="small faint money">{short(l.toCRC(l.balances.get(a.id)?.total ?? 0, a.currency))}</span></label>))}</div>
              </Glass>
            </div>
          </>}
        </div>
      </div>
    </div>
  );
}
