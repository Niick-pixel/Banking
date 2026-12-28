/**
 * Wealth → Pension & FCL (Costa Rica): the FCL your employer builds up (1.5 % of gross a month, yours every
 * 5 years with the same employer or when the job ends), the ROP (4.25 % of gross, at retirement), a voluntary
 * pension and the cesantía held by your association. You type the balances from your operator's statement;
 * the page estimates them today, says when the next FCL window opens and what it should hold, and projects the
 * ROP to retirement in today's money. Math in domain/pension.ts; your numbers in the `pension` preference.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLedger } from '../../app/data';
import { usePref } from '../../app/prefs';
import { Glass } from '../../design/components';
import { InfoTip } from '../../design/components/InfoTip';
import { GlassBtn } from '../../design/liquid';
import { PageHeader, Sheet, Toast } from '../../ui/Sheet';
import { countdownText, FCL_RATE, FCL_YEARS, pensionSummary, ROP_RATE, type PensionPref } from '../../domain/pension';
import { formatMoney, parseAmountInput } from '../../lib/money';
import { daysBetween, formatDateCR, todayISO } from '../../lib/dates';
import './wealth-extra.css';

const crc = (n: number) => formatMoney(Math.round(n), 'CRC', { decimals: 0 });
const pctText = (x: number) => `${(x * 100).toLocaleString('en', { maximumFractionDigits: 2 })} %`;
const OPERATORS = ['BCR Pensión', 'Popular Pensiones', 'Vida Plena', 'BN Vital', 'CCSS OPC'];

export default function Pension() {
  const l = useLedger();
  const today = todayISO();
  const [p, setP] = usePref('pension');
  const [edit, setEdit] = useState(false);
  const [toast, setToast] = useState<{ msg: string; undo?: () => void } | null>(null);
  const s = useMemo(() => pensionSummary(p, today), [p, today]);
  const assoc = useMemo(() => l.accounts.filter((a) => !a.archived && (a.type === 'association_cesantia' || a.type === 'association_voluntary'))
    .map((a) => ({ a, bal: l.balances.get(a.id)?.total ?? 0 })), [l.accounts, l.balances]);
  const cesantia = assoc.filter((x) => x.a.type === 'association_cesantia').reduce((t, x) => t + l.toCRC(x.bal, x.a.currency), 0);
  const empty = !p.salary && !p.fcl && !p.rop && !p.voluntary && !p.startDate;

  async function save(next: PensionPref) {
    const before = p;
    await setP(next);
    setEdit(false);
    setToast({ msg: 'Saved your pension numbers', undo: () => void setP(before) });
  }

  const n = s.next;
  const span = n ? Math.max(1, daysBetween(n.previous || p.startDate, n.date)) : 1;
  const done = n ? Math.min(1, Math.max(0, daysBetween(n.previous || p.startDate, today) / span)) : 0;
  const asOf = p.statementDate ? formatDateCR(p.statementDate) : 'today';

  return (
    <div className="page-stack">
      <PageHeader title="Pension & FCL" sub="What your employer and you put aside by law: the FCL every five years, the ROP at retirement, and your cesantía.">
        <GlassBtn className="btn btn-primary" onClick={() => setEdit(true)}>{empty ? 'Set up' : 'Update from statement'}</GlassBtn>
      </PageHeader>
      <div className="scroll-box fill wx-scroll" tabIndex={0} aria-label="Pension and FCL">
        <div className="wx-page">
          {empty && (
            <Glass strong pad={20} className="rep-card">
              <h2 className="card-h" style={{ margin: 0 }}>Start with your last statement</h2>
              <ul className="wx-list">
                <li><b>FCL</b> (Fondo de Capitalización Laboral): your employer adds {pctText(FCL_RATE)} of your gross salary every month. You can take it out every {FCL_YEARS} years with the same employer, or when the job ends.</li>
                <li><b>ROP</b> (Régimen Obligatorio de Pensiones): {pctText(ROP_RATE)} of your gross salary, from your employer and you together. It's paid at retirement.</li>
                <li><b>Voluntary pension</b> and <b>cesantía</b> at your Asociación Solidarista, if you have them.</li>
              </ul>
              <p className="small muted" style={{ margin: 0 }}>Your operator (BCR Pensión, Popular Pensiones, Vida Plena, BN Vital, CCSS OPC…) sends a statement every few months, or shows it in its app. Type the balances from it, your gross salary and when you started with your employer.</p>
              <GlassBtn className="btn btn-primary" style={{ justifySelf: 'start' }} onClick={() => setEdit(true)}>Set up</GlassBtn>
            </Glass>
          )}

          <div className="kpi-row">
            <section className="home-card lg-card kpi">
              <div className="kpi-top"><span className="kpi-label">FCL today</span><span className="kpi-meta">estimate</span></div>
              <div className="kpi-val money">{crc(s.fcl.value)}</div>
              <div className="kpi-sub">{p.salary ? <>+{crc(s.fclMonthly)} a month from your employer</> : 'Add your gross salary'}</div>
            </section>
            <section className="home-card lg-card kpi">
              <div className="kpi-top"><span className="kpi-label">Next FCL withdrawal</span></div>
              <div className="kpi-val">{n ? (n.today ? 'Today' : `in ${countdownText(today, n.date)}`) : '—'}</div>
              <div className="kpi-sub">{n ? <>{formatDateCR(n.date)} · {n.years} years · about <b>{crc(s.fclAtNext)}</b></> : 'Add your employer start date'}</div>
            </section>
            <section className="home-card lg-card kpi">
              <div className="kpi-top"><span className="kpi-label">ROP today</span><span className="kpi-meta">estimate</span></div>
              <div className="kpi-val money">{crc(s.rop.value)}</div>
              <div className="kpi-sub">{p.salary ? <>+{crc(s.ropMonthly)} a month</> : 'Add your gross salary'}</div>
            </section>
            <section className="home-card lg-card kpi">
              <div className="kpi-top"><span className="kpi-label">ROP at {p.retireAge}</span><InfoTip text="In today's money: what it would buy now. Your salary is assumed to rise with prices, so the monthly amounts stay the same in today's money, and the balance grows at the return minus inflation." /></div>
              <div className="kpi-val money">{s.retire ? crc(s.retire.rop) : '—'}</div>
              <div className="kpi-sub">{s.retire ? <>in {s.retire.year}, in today's money</> : 'Add the year you were born'}</div>
            </section>
          </div>

          <div className="home-row">
            <Glass strong pad={16} className="rep-card span-8" aria-label="Your FCL">
              <div className="wx-head"><h2 className="card-h" style={{ margin: 0 }}>Your FCL</h2><span className="small faint">{p.operator || 'Operator not set'}{p.startDate ? ` · with your employer since ${formatDateCR(p.startDate)}` : ''}</span></div>
              <dl className="wx-dl">
                <dt>On your statement ({asOf})</dt><dd className="money">{crc(p.fcl)}</dd>
                <dt>Your employer added since ({s.sinceStatement} month{s.sinceStatement === 1 ? '' : 's'} × {crc(s.fclMonthly)})</dt><dd className="money">{crc(s.fcl.contributed)}</dd>
                <dt>Growth at {p.returnPct} % a year</dt><dd className="money">{crc(s.fcl.growth)}</dd>
                <dt className="sum">About today</dt><dd className="money sum">{crc(s.fcl.value)}</dd>
              </dl>
              {n && <>
                <div className="wx-track" role="img" aria-label={`${Math.round(done * 100)} % of the way to ${formatDateCR(n.date)}`}><i className={n.days <= 60 ? 'soon' : ''} style={{ width: `${done * 100}%` }} /></div>
                <div className="wx-track-l"><span>{n.previous ? `${n.years - FCL_YEARS} years · ${formatDateCR(n.previous)}` : `Start · ${formatDateCR(p.startDate)}`}</span><span>{n.years} years · {formatDateCR(n.date)}</span></div>
                <p className="wx-note">{n.today
                  ? <>Today you complete {n.years} years with your employer: you can ask {p.operator || 'your operator'} for your FCL, about <b>{crc(s.fclAtNext)}</b>.</>
                  : <>On <b>{formatDateCR(n.date)}</b> you complete {n.years} years: you can ask {p.operator || 'your operator'} for about <b>{crc(s.fclAtNext)}</b>. If you don't, it stays and keeps growing until the next {FCL_YEARS} years or until the job ends.</>}</p>
              </>}
              <p className="small faint" style={{ margin: 0 }}>If the job ends, the FCL can be taken out then, whatever the date. Leaving it doesn't cost anything.</p>
            </Glass>
            <Glass strong pad={16} className="rep-card span-4" aria-label="Cesantía">
              <div className="wx-head"><h2 className="card-h" style={{ margin: 0 }}>Cesantía at your association</h2><Link className="link-sm" to="/accounts">Accounts</Link></div>
              {!assoc.length ? <p className="small muted" style={{ margin: 0 }}>No Asociación Solidarista accounts. If you have one, add it in Accounts as “Cesantía reserve” (and “Association savings plan” for the voluntary part).</p> : (
                <div className="wx-rows">
                  {assoc.map(({ a, bal }) => (
                    <div key={a.id} className="wx-acc"><span><b>{a.name}</b><span className="small faint">{a.type === 'association_cesantia' ? 'Cesantía reserve' : 'Association savings'}{a.institution ? ` · ${a.institution}` : ''}</span></span><span className="money">{formatMoney(bal, a.currency, { decimals: 0 })}</span></div>
                  ))}
                </div>
              )}
              {cesantia > 0 && <p className="small muted" style={{ margin: 0 }}>The association holds part of your severance (cesantía) for you: {crc(cesantia)}. It's paid out when the job ends, under the association's rules.</p>}
            </Glass>
          </div>

          <div className="home-row">
            <Glass strong pad={16} className="rep-card span-6" aria-label="Retirement">
              <h2 className="card-h" style={{ margin: 0 }}>At retirement</h2>
              {!s.retire ? <p className="small muted" style={{ margin: 0 }}>Add the year you were born to see what the ROP and your voluntary pension could hold at {p.retireAge}.</p> : (
                <dl className="wx-dl">
                  <dt>Retirement age</dt><dd>{p.retireAge}, in {s.retire.year}</dd>
                  <dt>Years to go</dt><dd>{Math.floor(s.retire.months / 12)}</dd>
                  <dt>ROP today</dt><dd className="money">{crc(s.rop.value)}</dd>
                  <dt>ROP at {p.retireAge} (today's money)</dt><dd className="money">{crc(s.retire.rop)}</dd>
                  <dt>Voluntary today</dt><dd className="money">{crc(s.voluntary.value)}</dd>
                  <dt>Voluntary at {p.retireAge} (today's money)</dt><dd className="money">{crc(s.retire.voluntary)}</dd>
                  <dt className="sum">Together</dt><dd className="money sum">{crc(s.retire.rop + s.retire.voluntary)}</dd>
                </dl>
              )}
              {s.retire && <p className="small faint" style={{ margin: 0 }}>Growth after inflation: {s.retire.real.toFixed(1)} % a year ({p.returnPct} % return − {p.inflationPct} % inflation). The ROP is paid as a monthly pension on top of the CCSS one (IVM), not all at once.</p>}
            </Glass>
            <Glass strong pad={16} className="rep-card span-6" aria-label="How this is worked out">
              <h2 className="card-h" style={{ margin: 0 }}>These are estimates</h2>
              <p className="small muted" style={{ margin: 0 }}>Your operator's statement is the real number. This page starts from the balances you typed and adds what should have come in since, so it drifts the longer you wait: update it with each statement.</p>
              <details className="wx-how">
                <summary className="small">How this is worked out</summary>
                <ul className="small muted">
                  <li><b>Contributions</b> are the usual rates of the Ley de Protección al Trabajador: FCL {pctText(FCL_RATE)} and ROP {pctText(ROP_RATE)} of your gross monthly salary, added at the end of each whole month since the statement.</li>
                  <li><b>Growth</b> uses the yearly return you set ({p.returnPct} %), compounded monthly. Pension funds go up and down; a modest number keeps the estimate on the safe side.</li>
                  <li><b>FCL windows</b> are every {FCL_YEARS} years from your start date with the same employer. If you took the FCL out at the last window, type the new balance from your statement.</li>
                  <li><b>Retirement</b> is counted from January of the year you turn {p.retireAge}, in today's money: return minus inflation, with your salary rising with prices.</li>
                  <li>Your numbers sync with the rest of your data, like every other setting.</li>
                </ul>
              </details>
            </Glass>
          </div>
        </div>
      </div>
      <Sheet open={edit} onClose={() => setEdit(false)} title="Your pension numbers">
        {edit && <PensionForm p={p} today={today} onSave={(x) => void save(x)} />}
      </Sheet>
      {toast && <Toast message={toast.msg} action={toast.undo ? 'Undo' : undefined} onAction={() => toast.undo?.()} onDone={() => setToast(null)} />}
    </div>
  );
}

const major = (n: number) => (n ? String(Math.round(n / 100)) : '');
const Opt = () => <span className="faint wx-opt">(optional)</span>;

function PensionForm({ p, today, onSave }: { p: PensionPref; today: string; onSave: (p: PensionPref) => void }) {
  const [f, setF] = useState({
    salary: major(p.salary), startDate: p.startDate, operator: p.operator, statementDate: p.statementDate || today,
    fcl: major(p.fcl), rop: major(p.rop), voluntary: major(p.voluntary), voluntaryMonthly: major(p.voluntaryMonthly),
    birthYear: p.birthYear ? String(p.birthYear) : '', retireAge: String(p.retireAge), returnPct: String(p.returnPct), inflationPct: String(p.inflationPct),
  });
  const [err, setErr] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const amt = (s: string) => (s.trim() ? parseAmountInput(s, 'CRC') : 0);
  function submit() {
    const money = { salary: amt(f.salary), fcl: amt(f.fcl), rop: amt(f.rop), voluntary: amt(f.voluntary), voluntaryMonthly: amt(f.voluntaryMonthly) };
    if (Object.values(money).some((v) => v === null)) return setErr('Check the amounts: numbers only, like 850000 or 850k');
    const birthYear = f.birthYear.trim() ? Number(f.birthYear) : 0;
    const year = Number(today.slice(0, 4));
    if (birthYear && (!Number.isInteger(birthYear) || birthYear < year - 90 || birthYear > year - 14)) return setErr('The birth year looks wrong');
    const retireAge = Number(f.retireAge), returnPct = Number(f.returnPct), inflationPct = Number(f.inflationPct);
    if (!Number.isFinite(retireAge) || retireAge < 50 || retireAge > 75) return setErr('Retirement age is 50 to 75');
    if (!Number.isFinite(returnPct) || returnPct < -5 || returnPct > 20) return setErr('The return is a yearly % between −5 and 20');
    if (!Number.isFinite(inflationPct) || inflationPct < -2 || inflationPct > 20) return setErr('Inflation is a yearly % between −2 and 20');
    if (f.startDate && f.startDate > today) return setErr('The start date is in the future');
    if (f.statementDate && f.statementDate > today) return setErr('The statement date is in the future');
    onSave({ ...(money as Record<keyof typeof money, number>), startDate: f.startDate, operator: f.operator.trim(), statementDate: f.statementDate, birthYear, retireAge, returnPct, inflationPct });
  }
  return (
    <form className="wx-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <fieldset><legend>Your job</legend>
        <div className="grid2">
          <div className="field"><label htmlFor="pf-sal">Gross monthly salary <InfoTip text="Before deductions (salario bruto), as on your pay slip. The FCL and ROP are worked out from it." /></label><input id="pf-sal" data-autofocus className="input input-amount" inputMode="decimal" placeholder="850k" value={f.salary} onChange={set('salary')} /></div>
          <div className="field"><label htmlFor="pf-start">With this employer since</label><input id="pf-start" type="date" className="input" max={today} value={f.startDate} onChange={set('startDate')} /></div>
        </div>
      </fieldset>
      <fieldset><legend>From your statement</legend>
        <div className="grid2">
          <div className="field"><label htmlFor="pf-op">Operator</label><input id="pf-op" className="input" list="pf-ops" placeholder="BCR Pensión, Vida Plena…" value={f.operator} onChange={set('operator')} /><datalist id="pf-ops">{OPERATORS.map((o) => <option key={o} value={o} />)}</datalist></div>
          <div className="field"><label htmlFor="pf-date">Statement date</label><input id="pf-date" type="date" className="input" max={today} value={f.statementDate} onChange={set('statementDate')} /></div>
          <div className="field"><label htmlFor="pf-fcl">FCL balance</label><input id="pf-fcl" className="input input-amount" inputMode="decimal" value={f.fcl} onChange={set('fcl')} /></div>
          <div className="field"><label htmlFor="pf-rop">ROP balance</label><input id="pf-rop" className="input input-amount" inputMode="decimal" value={f.rop} onChange={set('rop')} /></div>
          <div className="field"><label htmlFor="pf-vol">Voluntary pension <Opt /></label><input id="pf-vol" className="input input-amount" inputMode="decimal" value={f.voluntary} onChange={set('voluntary')} /></div>
          <div className="field"><label htmlFor="pf-volm">Voluntary, each month <Opt /></label><input id="pf-volm" className="input input-amount" inputMode="decimal" value={f.voluntaryMonthly} onChange={set('voluntaryMonthly')} /></div>
        </div>
      </fieldset>
      <fieldset><legend>Assumptions</legend>
        <div className="grid2">
          <div className="field"><label htmlFor="pf-by">Year you were born <Opt /></label><input id="pf-by" className="input" inputMode="numeric" placeholder="1990" value={f.birthYear} onChange={set('birthYear')} /></div>
          <div className="field"><label htmlFor="pf-ra">Retirement age</label><input id="pf-ra" className="input" inputMode="numeric" value={f.retireAge} onChange={set('retireAge')} /></div>
          <div className="field"><label htmlFor="pf-ret">Yearly return, % <InfoTip text="Before inflation. 5 % is a modest guess for a pension fund in colones over many years; some years are higher, some lower or negative. Your operator's statement shows its recent returns (rendimientos)." /></label><input id="pf-ret" className="input" inputMode="decimal" value={f.returnPct} onChange={set('returnPct')} /></div>
          <div className="field"><label htmlFor="pf-inf">Yearly inflation, % <InfoTip text="Used only to show the retirement numbers in today's money." /></label><input id="pf-inf" className="input" inputMode="decimal" value={f.inflationPct} onChange={set('inflationPct')} /></div>
        </div>
      </fieldset>
      {err && <p className="small" role="alert" style={{ color: 'var(--expense)', margin: 0 }}>{err}</p>}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}><GlassBtn type="submit" className="btn btn-primary">Save</GlassBtn></div>
    </form>
  );
}
