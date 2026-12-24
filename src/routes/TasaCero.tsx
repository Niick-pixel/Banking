import { useMemo, useState } from 'react';
import { useLedger } from '../app/data';
import { Glass, Money, Pill } from '../design/components';
import { PageHeader, Sheet } from '../ui/Sheet';
import { useQuickAdd } from '../app/QuickAdd';
import { commitmentForMonth, planProgress, schedule, splitCuotas, stepDownSentence, stepDownTimeline, monthWords } from '../domain/installments';
import { InfoTip } from '../design/components/InfoTip';
import { newId, saveAccount, saveInstallmentPlan } from '../db/repo';
import { formatMoney, parseAmountInput } from '../lib/money';
import { formatDateCR, parseISO, todayISO, cuotaFirstDefault } from '../lib/dates';
import type { InstallmentPlan } from '../domain/schemas';
import { usePersisted } from '../app/persist';
import { GlassBtn } from '../design/liquid';

const TERMS = [3, 6, 10, 12, 18, 24, 36];

export default function TasaCero() {
  const qa = useQuickAdd();
  const l = useLedger();
  const today = todayISO();
  const [adding, setAdding] = useState<InstallmentPlan | null>(null);
  const [sim, setSim] = useState(false);
  const [sel, setSel] = usePersisted<string>('tasa.sel', '');
  const [showDone, setShowDone] = useState(false);
  const plans = l.installments.filter((p) => p.status !== 'cancelled').map((p) => ({ p, g: planProgress(p, today) }));
  const running = plans.filter((x) => x.g.pending > 0).sort((a, b) => (a.g.nextDate ?? '').localeCompare(b.g.nextDate ?? ''));
  const done = plans.filter((x) => x.g.pending <= 0);
  const avgIncome = useMemo(() => {
    const withData = [...l.flows.values()].filter((f) => f.income > 0);
    return withData.length ? Math.round(withData.reduce((s, f) => s + f.income, 0) / withData.length) : 0;
  }, [l.flows]);
  const t = parseISO(today);
  const thisMonth = commitmentForMonth(plans.map((x) => x.p), t.year, t.month);
  const pending = running.reduce((s, x) => s + x.g.pending, 0);
  const freeOn = running.map((x) => x.g.endDate).sort().at(-1);
  const current = plans.find((x) => x.p.id === sel) ?? running[0] ?? done[0];

  return (
    <div className="fit">
      <PageHeader title="Tasa Cero" sub="Each purchase split into 0% cuotas. Every cuota appears in Transactions as a card expense on the day it's charged.">
        <GlassBtn className="btn" onClick={() => setSim(true)}>Simulate a purchase</GlassBtn>
        <GlassBtn className="btn btn-primary" onClick={() => qa.open(undefined, 'tasa_cero')}>+ Tasa Cero purchase</GlassBtn>
      </PageHeader>

      <div className="tc-kpis">
        <Glass pad={14}><span className="stat-label">Running</span><b className="stat-value">{running.length}</b><span className="small faint">{done.length} finished</span></Glass>
        <Glass pad={14}><span className="stat-label">Still to be charged</span><b className="stat-value money" style={{ color: 'var(--debt)' }}>{formatMoney(pending, 'CRC')}</b><span className="small faint">across all purchases</span></Glass>
        <Glass pad={14}><span className="stat-label">Cuotas this month</span><b className="stat-value money">{formatMoney(thisMonth, 'CRC')}</b><span className="small faint">{avgIncome ? `${((thisMonth / avgIncome) * 100).toFixed(1)}% of your income` : 'add income to compare'}</span></Glass>
        <Glass pad={14}><span className="stat-label">Free of cuotas on</span><b className="stat-value">{freeOn ? formatDateCR(freeOn) : '—'}</b><span className="small faint">when the last one is charged</span></Glass>
      </div>

      {running.length > 0 && <EndDates plans={running.map((x) => x.p)} start={today.slice(0, 7)} />}

      {plans.length === 0 ? (
        <Glass strong><p className="muted" style={{ margin: 0 }}>No Tasa Cero purchases yet. Add one with "+ Tasa Cero purchase", or try numbers first with "Simulate a purchase".</p></Glass>
      ) : (
        <div className="tc-grid fill">
          <div className="scroll-box tc-list" tabIndex={0} aria-label="Tasa Cero purchases">
            {running.map((x) => <PlanRow key={x.p.id} x={x} on={current?.p.id === x.p.id} onClick={() => setSel(x.p.id)} />)}
            {done.length > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowDone((v) => !v)}>{showDone ? 'Hide' : 'Show'} finished ({done.length})</button>}
            {showDone && done.map((x) => <PlanRow key={x.p.id} x={x} on={current?.p.id === x.p.id} onClick={() => setSel(x.p.id)} />)}
          </div>
          {current && <PlanDetail x={current} avgIncome={avgIncome} onEdit={() => setAdding(current.p)} />}
        </div>
      )}

      <Sheet open={!!adding} onClose={() => setAdding(null)} title="Tasa Cero purchase">
        {adding && <PlanForm initial={adding} onDone={() => setAdding(null)} />}
      </Sheet>
      <Sheet open={sim} onClose={() => setSim(false)} title="Simulate a Tasa Cero purchase" wide>
        {sim && <Simulator avgIncome={avgIncome} plans={plans.map((x) => x.p)} onAdd={(p) => { setSim(false); setAdding(p); }} />}
      </Sheet>
    </div>
  );
}

const crc0 = (n: number) => formatMoney(Math.round(n), 'CRC', { decimals: 0 });
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The monthly total, month by month, stepping down as each purchase is paid off. */
function EndDates({ plans, start }: { plans: InstallmentPlan[]; start: string }) {
  const l = useLedger();
  const t = useMemo(() => stepDownTimeline(plans, start, { toCRC: l.toCRC }), [plans, start, l.toCRC]);
  const max = Math.max(1, ...t.months.map((m) => m.total));
  const year = start.slice(0, 4);
  const short = (k: string) => MONTHS[Number(k.slice(5, 7)) - 1]!;
  return (
    <Glass pad={14} className="tc-steps" role="region" aria-label="When your cuotas end">
      <div className="tc-steps-main">
        <h2 className="card-h" style={{ margin: 0 }}>When your cuotas end <InfoTip text="Each bar is the total of every Tasa Cero cuota charged that month. When a purchase's last cuota is charged, the next month's total drops by that much. Dollar purchases are counted at today's rate." /></h2>
        <p className="small" style={{ margin: 0 }}>{stepDownSentence(t, year)}</p>
        <div className="tc-steps-bars" role="img" aria-label={t.months.map((m) => `${monthWords(m.month, year)} ${crc0(m.total)}${m.ending.length ? `, last cuota of ${m.ending.map((e) => e.description).join(', ')}` : ''}`).join('; ')}>
          {t.months.map((m, k) => (
            <div key={m.month} className={`tc-step ${m.ending.length ? 'ends' : ''}`} title={`${monthWords(m.month, year)}: ${crc0(m.total)}${m.ending.length ? ` · last cuota: ${m.ending.map((e) => e.description).join(', ')}` : ''}`}>
              <div className="tc-step-track"><span style={{ height: `${m.total ? Math.max(3, (m.total / max) * 100) : 0}%` }} /></div>
              <i aria-hidden>{m.ending.length ? '●' : ''}</i>
              <small aria-hidden>{t.months.length <= 14 || k % 2 === 0 ? short(m.month) : ''}</small>
            </div>
          ))}
        </div>
      </div>
      <div className="tc-steps-list scroll-box" tabIndex={0} aria-label="Last payments">
        {t.endings.length === 0 ? <p className="small muted" style={{ margin: 0 }}>No purchase ends in this window.</p> : t.endings.map((e) => (
          <div key={e.planId} className="tc-end">
            <span><b>{e.description}</b> ends in {monthWords(e.month, year)}</span>
            <span className="small muted">Last cuota {formatDateCR(e.date).slice(0, 5)} · frees <b className="money tc-frees">{crc0(e.frees)}</b> a month</span>
          </div>
        ))}
      </div>
    </Glass>
  );
}

type PlanX = { p: InstallmentPlan; g: ReturnType<typeof planProgress> };

function PlanRow({ x, on, onClick }: { x: PlanX; on: boolean; onClick: () => void }) {
  const l = useLedger();
  const { p, g } = x;
  return (
    <button type="button" className={`tc-row ${on ? 'on' : ''}`} aria-pressed={on} onClick={onClick}>
      <span className="tc-row-top"><b>{p.description}</b><span className="money">{formatMoney(p.total, 'CRC')}</span></span>
      <span className="small faint">{l.account.get(p.cardAccountId)?.name ?? 'Card'} · {g.billedCount}/{p.months} cuotas</span>
      <span className="bar" style={{ height: 6 }} aria-hidden><span style={{ width: `${(g.billedCount / p.months) * 100}%`, background: 'var(--chart-4)' }} /></span>
      <span className="small">{g.pending > 0 ? <>Next <b className="money">{formatMoney(g.nextAmount ?? 0, 'CRC')}</b> on {g.nextDate ? formatDateCR(g.nextDate).slice(0, 5) : '—'}</> : <span style={{ color: 'var(--income)' }}>✓ Paid off</span>}</span>
    </button>
  );
}

function PlanDetail({ x, avgIncome, onEdit }: { x: PlanX; avgIncome: number; onEdit: () => void }) {
  const l = useLedger();
  const qa = useQuickAdd();
  const today = todayISO();
  const { p, g } = x;
  const rows = schedule(p.total, p.months, p.firstChargeDate);
  const tx = new Map(l.transactions.filter((t) => t.kind === 'expense' && t.installmentPlanId === p.id).map((t) => [t.kind === 'expense' ? t.installmentNumber : 0, t]));
  const monthsLeft = rows.filter((r) => r.date > today).length;
  const cuota = rows[0]?.amount ?? 0;
  return (
    <Glass strong pad={16} className="tc-detail" role="region" aria-label={`${p.description} details`}>
      <div className="tc-detail-head">
        <div style={{ minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 20 }}>{p.description}</h2>
          <span className="small muted">{l.account.get(p.cardAccountId)?.name ?? 'Card'} · {l.category.get(p.categoryId)?.name ?? 'No category'} · bought {formatDateCR(p.purchaseDate)}{p.merchant ? ` · ${p.merchant}` : ''}</span>
        </div>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
          <GlassBtn className="btn btn-sm" onClick={onEdit}>Edit</GlassBtn>
          {g.pending > 0 && <button className="btn btn-sm btn-ghost" onClick={() => { if (confirm(`Cancel "${p.description}"? Cuotas not charged yet won't be posted; the ones already charged stay.`)) void saveInstallmentPlan({ ...p, status: 'cancelled' }); }}>Cancel plan</button>}
        </span>
      </div>
      <div className="tc-stats">
        <div><span className="stat-label">Paid so far</span><b className="money" style={{ color: 'var(--income)' }}>{formatMoney(g.billed, 'CRC')}</b><span className="small faint">{g.billedCount} of {p.months} cuotas</span></div>
        <div><span className="stat-label">Still owed</span><b className="money" style={{ color: 'var(--debt)' }}>{formatMoney(g.pending, 'CRC')}</b><span className="small faint">{monthsLeft} {monthsLeft === 1 ? 'month' : 'months'} left</span></div>
        <div><span className="stat-label">Monthly cuota</span><b className="money">{formatMoney(cuota, 'CRC')}</b><span className="small faint">{avgIncome ? `${((cuota / avgIncome) * 100).toFixed(1)}% of income` : 'interest ₡0'}</span></div>
        <div><span className="stat-label">{g.pending > 0 ? 'Next cuota' : 'Finished'}</span><b>{g.pending > 0 && g.nextDate ? formatDateCR(g.nextDate) : formatDateCR(g.endDate)}</b><span className="small faint">ends {formatDateCR(g.endDate)}</span></div>
      </div>
      <div className="bar" style={{ height: 10 }} role="img" aria-label={`${Math.round((g.billed / p.total) * 100)}% paid`}><span style={{ width: `${(g.billed / p.total) * 100}%`, background: 'var(--chart-4)' }} /></div>
      <div className="scroll-box fill" tabIndex={0} aria-label="Cuota schedule">
        <table className="table">
          <thead><tr><th>#</th><th>Charged on</th><th className="num">Cuota</th><th>Status</th><th className="num">Still owed after</th></tr></thead>
          <tbody>{rows.map((r) => {
            const t = tx.get(r.n);
            const status = r.date <= today ? 'charged' : r.date.slice(0, 7) === today.slice(0, 7) ? 'month' : 'upcoming';
            return (
              <tr key={r.n} className={status === 'charged' ? 'tc-done' : ''}>
                <td>{r.n}</td><td>{formatDateCR(r.date)}</td><td className="num money">{formatMoney(r.amount, 'CRC', { decimals: r.amount % 100 ? 2 : 0 })}</td>
                <td>{status === 'charged' ? (t ? <button type="button" className="btn btn-sm btn-ghost" onClick={() => qa.open(t)}>✓ Charged · open</button> : <Pill tone="income">✓ Charged</Pill>) : status === 'month' ? <Pill tone="debt">This month</Pill> : <span className="small faint">Upcoming</span>}</td>
                <td className="num money">{formatMoney(r.remainingAfter, 'CRC')}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
    </Glass>
  );
}

function Simulator({ avgIncome, plans, onAdd }: { avgIncome: number; plans: InstallmentPlan[]; onAdd: (p: InstallmentPlan) => void }) {
  const l = useLedger();
  const today = todayISO();
  const [raw, setRaw] = useState('');
  const [months, setMonths] = usePersisted('tasa.months', 6);
  const [first, setFirst] = useState(cuotaFirstDefault(today));
  const [showSchedule, setShowSchedule] = useState(false);
  const total = parseAmountInput(raw, 'CRC');
  const split = total ? splitCuotas(total, months) : null;
  const rows = total ? schedule(total, months, first) : [];
  const { year, month } = parseISO(first);
  const existingThatMonth = commitmentForMonth(plans, year, month);
  const newMonthly = split ? split.regular : 0;
  const pctIncome = avgIncome ? (existingThatMonth + newMonthly) / avgIncome : 0;
  const verdict = pctIncome > 0.2 ? { t: 'Too tight', tone: 'expense' as const } : pctIncome > 0.1 ? { t: 'Aggressive', tone: 'debt' as const } : { t: 'Comfortable', tone: 'income' as const };
  function startAdd() {
    if (!total) return;
    const now = Date.now();
    const card = l.accounts.find((a) => a.type === 'credit_card' && !a.archived);
    onAdd({ id: newId(), cardAccountId: card?.id ?? '', description: '', merchant: '', categoryId: '', currency: 'CRC', total, months, purchaseDate: today, firstChargeDate: first, status: 'active', notes: '', createdAt: now, updatedAt: now });
  }
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div className="grid3">
        <div className="field"><label htmlFor="tc-amt">Purchase price</label><input id="tc-amt" data-autofocus className="input input-amount" inputMode="decimal" placeholder="₡0" value={raw} onChange={(e) => setRaw(e.target.value)} aria-invalid={!!raw && !total} /></div>
        <div className="field"><label htmlFor="tc-m">Months</label><input id="tc-m" className="input" type="number" min={1} max={60} value={months} onChange={(e) => setMonths(Math.max(1, Math.min(60, Number(e.target.value) || 1)))} /></div>
        <div className="field"><label htmlFor="tc-first">First cuota on</label><input id="tc-first" className="input" type="date" value={first} onChange={(e) => setFirst(e.target.value)} /></div>
      </div>
      <div className="chips" role="group" aria-label="Common terms">{TERMS.map((m) => <button key={m} type="button" className="chip" aria-pressed={months === m} onClick={() => setMonths(m)}>{m}</button>)}</div>
      {split && (<>
        <div className="glass" style={{ padding: 16, display: 'grid', gap: 4 }}>
          <span className="muted small">Monthly cuota</span>
          <Money amount={split.regular} size={34} weight={800} />
          {split.last !== split.regular && <span className="small muted">Last cuota {formatMoney(split.last, 'CRC', { decimals: split.last % 100 ? 2 : 0 })} (absorbs the rounding)</span>}
          <span className="small">Ends {formatDateCR(rows.at(-1)!.date)} · total {formatMoney(total!, 'CRC')} · interest ₡0</span>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <span className="small">All cuotas in {formatDateCR(first).slice(3)} with this one: <b className="money">{formatMoney(existingThatMonth + newMonthly, 'CRC')}</b></span>
          {avgIncome > 0 && <Pill tone={verdict.tone}>{(pctIncome * 100).toFixed(1)}% of avg income · {verdict.t}</Pill>}
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <GlassBtn className="btn" onClick={() => setShowSchedule((s) => !s)} aria-expanded={showSchedule}>{showSchedule ? 'Hide' : 'Show'} schedule</GlassBtn>
          <GlassBtn className="btn btn-primary" onClick={startAdd}>Add this purchase…</GlassBtn>
        </div>
        {showSchedule && (
          <table className="table"><thead><tr><th>#</th><th>Charged</th><th className="num">Cuota</th><th className="num">Still owed</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.n}><td>{r.n}</td><td>{formatDateCR(r.date)}</td><td className="num">{formatMoney(r.amount, 'CRC', { decimals: r.amount % 100 ? 2 : 0 })}</td><td className="num">{formatMoney(r.remainingAfter, 'CRC')}</td></tr>)}</tbody></table>
        )}
      </>)}
    </div>
  );
}

function PlanForm({ initial, onDone }: { initial: InstallmentPlan; onDone: () => void }) {
  const l = useLedger();
  const [p, setP] = useState(initial);
  const [raw, setRaw] = useState(String(initial.total / 100));
  const [err, setErr] = useState('');
  const cards = l.accounts.filter((a) => a.type === 'credit_card' && !a.archived);
  const cats = l.categories.filter((c) => ['Fixed', 'Living', 'Discretionary'].includes(c.group));

  async function addCard() {
    const now = Date.now();
    const a = await saveAccount({ id: newId(), name: 'BAC credit card', institution: 'BAC Credomatic', type: 'credit_card', currency: 'CRC', openingBalance: 0, openingDate: todayISO(), isLiquid: false, archived: false, createdAt: now, updatedAt: now });
    setP({ ...p, cardAccountId: a.id });
  }
  async function save() {
    const total = parseAmountInput(raw, 'CRC');
    if (!total) return setErr('Enter the purchase price');
    if (!p.cardAccountId) return setErr('Pick the card');
    if (!p.categoryId) return setErr('Pick a category');
    try { await saveInstallmentPlan({ ...p, total }); onDone(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }} style={{ display: 'grid', gap: 12 }}>
      <div className="field"><label htmlFor="pf-desc">What did you buy?</label><input id="pf-desc" className="input" required value={p.description} onChange={(e) => setP({ ...p, description: e.target.value })} placeholder="PC upgrade, fridge…" /></div>
      <div className="grid2">
        <div className="field"><label htmlFor="pf-total">Price</label><input id="pf-total" className="input" inputMode="decimal" value={raw} onChange={(e) => setRaw(e.target.value)} /></div>
        <div className="field"><label htmlFor="pf-months">Months</label><input id="pf-months" className="input" type="number" min={1} max={60} value={p.months} onChange={(e) => setP({ ...p, months: Number(e.target.value) || 1 })} /></div>
      </div>
      <div className="field"><label htmlFor="pf-card">Card</label>
        {cards.length ? (
          <select id="pf-card" className="input" value={p.cardAccountId} onChange={(e) => setP({ ...p, cardAccountId: e.target.value })}><option value="">Choose…</option>{cards.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        ) : <GlassBtn type="button" className="btn" onClick={() => void addCard()}>+ Add my BAC credit card</GlassBtn>}
      </div>
      <div className="field"><label htmlFor="pf-cat">Category</label>
        <select id="pf-cat" className="input" value={p.categoryId} onChange={(e) => setP({ ...p, categoryId: e.target.value })}><option value="">Choose…</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.group} · {c.name}</option>)}</select></div>
      <div className="grid2">
        <div className="field"><label htmlFor="pf-bought">Bought on</label><input id="pf-bought" className="input" type="date" value={p.purchaseDate} onChange={(e) => setP({ ...p, purchaseDate: e.target.value })} /></div>
        <div className="field"><label htmlFor="pf-first">First cuota billed</label><input id="pf-first" className="input" type="date" value={p.firstChargeDate} onChange={(e) => setP({ ...p, firstChargeDate: e.target.value })} /></div>
      </div>
      <p className="small muted" style={{ margin: 0 }}>Each cuota is recorded as an expense on the card in the month it's billed. Paying the card from checking is a transfer, so the purchase is never counted twice.</p>
      {err && <p role="alert" style={{ color: 'var(--expense)', margin: 0 }}>{err}</p>}
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}><GlassBtn className="btn btn-primary" type="submit">Save purchase</GlassBtn></div>
    </form>
  );
}
