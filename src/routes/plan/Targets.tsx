/**
 * Targets (v0.41): plan money ahead, per category. A target says what a category needs — set aside an
 * amount each week/month/year, refill up to an amount, or have an amount by a month. Rollover makes the
 * category an envelope: what's left carries forward, overspending carries as a negative. Up top: Cost to
 * Be Me (what all of it needs vs what you usually earn), Age of Money and runway.
 */
import { useMemo, useState } from 'react';
import { Check, Pencil, X } from 'lucide-react';
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid } from 'recharts';
import { useLedger } from '../../app/data';
import { usePref } from '../../app/prefs';
import { Glass, Pill, Segmented } from '../../design/components';
import { InfoTip } from '../../design/components/InfoTip';
import { GlassBtn } from '../../design/liquid';
import { PageHeader, Toast } from '../../ui/Sheet';
import { saveBudget, setRollover } from '../../db/repo';
import { budgetFor } from '../../domain/tracker';
import { entriesOf, shiftMk } from '../../domain/reportQuery';
import { ageOfMoney, costToBeMe, EVERY_LABEL, median, planMonth, runwayDays, spentByCategoryMonth, TARGET_LABEL, type Target, type TargetEvery, type TargetKind } from '../../domain/planning';
import { parseAmountInput } from '../../lib/money';
import { todayISO } from '../../lib/dates';
import { crc, Empty, mLabel, mLong, pct, short, Stat, usePalette } from '../reports/kit';

const SPEND = ['Fixed', 'Living', 'Discretionary', 'Debt Service'];
const ESSENTIAL = ['Fixed', 'Living'];
const CASH_POOL = ['checking', 'savings', 'cash', 'goal_savings'];
const LIQUID = ['checking', 'savings', 'cash'];

export default function Targets() {
  const l = useLedger();
  const pal = usePalette();
  const today = todayISO();
  const thisMk = today.slice(0, 7);
  const [which, setWhich] = useState<'now' | 'next'>('now');
  const month = which === 'now' ? thisMk : shiftMk(thisMk, 1);
  const [targets, setTargets] = usePref('targets');
  const [editing, setEditing] = useState<string | null>(null);
  const [toast, setToast] = useState('');

  const entries = useMemo(() => entriesOf(l.transactions, l.flowCtx), [l.transactions, l.flowCtx]);
  const first = useMemo(() => entries.reduce((m, e) => (e.month < m ? e.month : m), thisMk), [entries, thisMk]);
  const spent = useMemo(() => spentByCategoryMonth(entries), [entries]);
  const cats = useMemo(() => l.categories.filter((c) => !c.archived && SPEND.includes(c.group)), [l.categories]);
  const hasBudget = (id: string) => l.budgets.some((b) => b.categoryId === id);
  const rows = useMemo(() => planMonth({
    month, first, categoryIds: cats.filter((c) => targets[c.id] || hasBudget(c.id)).map((c) => c.id), targets, spent,
    assignedFor: (id, m) => budgetFor(l.budgets, id, m), rollover: (id) => l.budgets.some((b) => b.categoryId === id && b.rollover),
  }), [month, first, cats, targets, spent, l.budgets]); // eslint-disable-line react-hooks/exhaustive-deps

  const past = [1, 2, 3].map((n) => shiftMk(thisMk, -n)).filter((m) => m >= first);
  const expectedIncome = median(past.map((m) => l.flows.get(m)?.income ?? 0));
  const essentials = median(past.map((m) => [...(l.flows.get(m)?.byCategory ?? new Map<string, number>())].filter(([id]) => ESSENTIAL.includes(l.category.get(id)?.group ?? '')).reduce((s, [, v]) => s + Math.max(0, v), 0)));
  const ctbm = costToBeMe(rows, expectedIncome);
  const under = rows.filter((r) => r.underfunded > 0);
  const underTotal = under.reduce((s, r) => s + r.underfunded, 0);

  const aom = useMemo(() => {
    const pool = new Set(l.accounts.filter((a) => CASH_POOL.includes(a.type)).map((a) => a.id));
    const cur = (id: string) => l.account.get(id)?.currency ?? 'CRC';
    return ageOfMoney({ txs: l.transactions, pool, openings: l.accounts.map((a) => ({ accountId: a.id, date: a.openingDate, amount: a.openingBalance })), toCRC: (n, id) => l.toCRC(n, cur(id)), today });
  }, [l.transactions, l.accounts, l.account, l.toCRC, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const liquid = l.accounts.filter((a) => LIQUID.includes(a.type) && !a.archived).reduce((s, a) => s + l.toCRC(l.balances.get(a.id)?.total ?? 0, a.currency), 0);
  const runway = runwayDays(liquid, essentials);
  const aomPrev = aom.series.at(-2)?.days;

  const fund = async (ids: string[]) => {
    for (const r of rows.filter((x) => ids.includes(x.categoryId) && x.underfunded > 0)) await saveBudget(r.categoryId, month, r.need);
    setToast(ids.length > 1 ? `Funded ${ids.length} categories for ${mLong(month)}` : `Funded for ${mLong(month)}`);
  };
  const saveTarget = (t: Target | null, id: string) => {
    const next = { ...targets };
    if (t) next[id] = t; else delete next[id];
    void setTargets(next); setEditing(null);
  };
  const name = (id: string) => l.category.get(id)?.name ?? '—';
  const untargeted = cats.filter((c) => !rows.some((r) => r.categoryId === c.id));

  return (
    <div className="fit">
      <PageHeader title="Targets" sub="What each category needs ahead of time, and envelopes that carry leftovers forward.">
        <span className="rq-range no-print"><Segmented label="Month" value={which} onChange={setWhich} options={[{ value: 'now', label: mLong(thisMk) }, { value: 'next', label: mLong(shiftMk(thisMk, 1)) }]} /></span>
      </PageHeader>
      <div className="scroll-box fill" tabIndex={0} aria-label="Targets">
        <div className="rq-page">
          <Glass strong pad={16} className="rep-card">
            <div className="rq-stats">
              <Stat label="Cost to Be Me" value={crc(ctbm.needed)} note={expectedIncome ? <>{pct(ctbm.share)} of usual income {crc(expectedIncome)}</> : 'Needs a few months of income'} tone={ctbm.gap < 0 ? 'rgb(var(--loss))' : undefined} />
              <Stat label={ctbm.gap >= 0 ? 'Room after targets' : 'Short after targets'} value={crc(Math.abs(ctbm.gap))} tone={ctbm.gap < 0 ? 'rgb(var(--loss))' : 'rgb(var(--win))'} note="Usual income − what targets need" />
              <Stat label="Still to fund" value={crc(underTotal)} tone={underTotal ? 'rgb(var(--amber))' : 'rgb(var(--win))'} note={`${under.length} categor${under.length === 1 ? 'y' : 'ies'} below target`} />
              <Stat label="Age of Money" value={aom.days === null ? '—' : `${aom.days} days`} note={aom.days === null ? 'Needs some spending history' : aomPrev != null ? `${aom.days - aomPrev >= 0 ? '+' : ''}${aom.days - aomPrev} vs last month` : 'Average of the last 10 outflows'} tone={aom.days !== null && aom.days < 30 ? 'rgb(var(--amber))' : undefined} />
              <Stat label="Runway" value={runway === null ? '—' : `${runway} days`} note={`Liquid ${short(liquid)} ÷ essentials ${short(essentials)}/month`} tone={runway !== null && runway < 30 ? 'rgb(var(--loss))' : undefined} />
            </div>
          </Glass>

          {under.length > 0 && (
            <Glass strong pad={16} className="rep-card">
              <div className="rep-head"><h2 className="card-h">Below target in {mLong(month)} <InfoTip text="Fund sets this month's budget for the category to what its target needs. Your default budget for other months stays the same." /></h2>
                <GlassBtn className="btn btn-primary btn-sm" onClick={() => void fund(under.map((r) => r.categoryId))}>Fund all · {crc(underTotal)}</GlassBtn></div>
              <ul className="rq-list">{under.map((r) => (
                <li key={r.categoryId} className="pl-under"><span className="sw" style={{ width: 10, height: 10, borderRadius: 3, background: 'rgb(var(--amber))' }} />
                  <span><b>{name(r.categoryId)}</b> <span className="small faint">needs {crc(r.need)} · budgeted {crc(r.assigned)}</span></span>
                  <button className="btn btn-sm" onClick={() => void fund([r.categoryId])}>Fund {short(r.underfunded)}</button></li>))}</ul>
            </Glass>
          )}

          <Glass strong pad={16} className="rep-card">
            <div className="rep-head"><h2 className="card-h">Categories <InfoTip text="Carried = what the envelope brought from last month (rollover only). Available = carried + budget − spent. Need = what the target asks for this month; without a target it's the budget." /></h2></div>
            {!rows.length ? <Empty>No budgets or targets yet. Add a target to any category below, or set budgets in Budget.</Empty> : (
              <div className="rq-table-wrap">
                <table className="rq-table pl-table">
                  <thead><tr><th>Category</th><th>Target</th><th>Rollover</th><th className="r">Carried</th><th className="r">Budget</th><th className="r">Spent</th><th className="r">Available</th><th className="r">Need</th></tr></thead>
                  <tbody>{rows.map((r) => (
                    editing === r.categoryId ? <tr key={r.categoryId}><td colSpan={8}><TargetEditor name={name(r.categoryId)} initial={r.target} id={r.categoryId} month={month} onSave={saveTarget} onCancel={() => setEditing(null)} /></td></tr> : (
                      <tr key={r.categoryId}>
                        <td><b>{name(r.categoryId)}</b></td>
                        <td><button className="linkish pl-target" onClick={() => setEditing(r.categoryId)}>{r.target ? describe(r.target) : <span className="faint">Add target</span>} <Pencil size={11} aria-hidden /></button></td>
                        <td><label className="pl-switch" title={hasBudget(r.categoryId) ? 'Carry leftovers and overspending into next month' : 'Set a budget first'}><input type="checkbox" disabled={!hasBudget(r.categoryId)} checked={r.rollover} onChange={(e) => void setRollover(r.categoryId, e.target.checked)} /> <span className="pl-sw-txt">{r.rollover ? 'On' : 'Off'}</span></label></td>
                        <td className="r money faint">{r.rollover ? crc(r.carried) : '—'}</td>
                        <td className="r money">{crc(r.assigned)}</td>
                        <td className="r money">{crc(r.spent)}</td>
                        <td className="r money"><b style={{ color: r.available < 0 ? 'rgb(var(--loss))' : undefined }}>{crc(r.available)}</b></td>
                        <td className="r money">{r.underfunded ? <Pill tone="expense">{crc(r.need)}</Pill> : crc(r.need)}</td>
                      </tr>)
                  ))}</tbody>
                </table>
              </div>
            )}
            {editing && !rows.some((r) => r.categoryId === editing) && <TargetEditor name={name(editing)} id={editing} month={month} onSave={saveTarget} onCancel={() => setEditing(null)} />}
            {untargeted.length > 0 && (
              <div className="pl-add">
                <span className="small faint">Add a target to</span>
                <select className="input" aria-label="Add a target to a category" value="" onChange={(e) => e.target.value && setEditing(e.target.value)}>
                  <option value="">Choose a category…</option>{untargeted.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
            )}
          </Glass>

          <Glass strong pad={16} className="rep-card">
            <div className="rep-head"><h2 className="card-h">Age of Money <InfoTip text="How many days, on average, a colón rests in your cash accounts before you spend it. Each outflow is matched to the oldest money first (first in, first out); the figure is the average of the last 10 outflows. Above 30 days means you're spending last month's income, not this month's — living on a buffer instead of paycheck to paycheck." /></h2>
              <span className="small faint">{aom.days === null ? '' : aom.days >= 30 ? 'Living on last month’s money ✓' : 'Aim for 30+ days'}</span></div>
            {aom.series.length < 2 ? <Empty>Needs at least two months of movements.</Empty> : (
              <div style={{ height: 200 }}>
                <ResponsiveContainer>
                  <LineChart data={aom.series.map((s) => ({ x: mLabel(s.month), days: s.days }))} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke={pal.grid} vertical={false} />
                    <XAxis dataKey="x" tick={{ fill: pal.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: pal.axis, fontSize: 11 }} axisLine={false} tickLine={false} width={36} />
                    <Tooltip formatter={(v: number) => `${v} days`} />
                    <Line dataKey="days" name="Age of Money" stroke={pal.accent} strokeWidth={2.5} dot={{ r: 3 }} connectNulls />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </Glass>
        </div>
      </div>
      {toast && <Toast message={toast} onDone={() => setToast('')} />}
    </div>
  );
}

function describe(t: Target): string {
  if (t.kind === 'set_aside') return `${crc(t.amount)} ${EVERY_LABEL[t.every ?? 'month']}`;
  if (t.kind === 'refill') return `Refill to ${crc(t.amount)}`;
  return `${crc(t.amount)} by ${t.by ? mLong(t.by) : '—'}`;
}

function TargetEditor({ name, id, initial, month, onSave, onCancel }: { name: string; id: string; initial?: Target; month: string; onSave: (t: Target | null, id: string) => void; onCancel: () => void }) {
  const [kind, setKind] = useState<TargetKind>(initial?.kind ?? 'set_aside');
  const [every, setEvery] = useState<TargetEvery>(initial?.every ?? 'month');
  const [by, setBy] = useState(initial?.by ?? shiftMk(month, 6));
  const [raw, setRaw] = useState(initial?.amount ? String(initial.amount / 100) : '');
  const amount = raw.trim() ? parseAmountInput(raw, 'CRC') : null;
  const ok = amount !== null && amount > 0;
  return (
    <div className="pl-editor">
      <b>{name}</b>
      <select className="input" aria-label="Target type" value={kind} onChange={(e) => setKind(e.target.value as TargetKind)}>{(Object.keys(TARGET_LABEL) as TargetKind[]).map((k) => <option key={k} value={k}>{TARGET_LABEL[k]}</option>)}</select>
      <input className="input" aria-label="Target amount" inputMode="decimal" placeholder="₡ amount" value={raw} onChange={(e) => setRaw(e.target.value)} autoFocus />
      {kind === 'set_aside' && <select className="input" aria-label="How often" value={every} onChange={(e) => setEvery(e.target.value as TargetEvery)}>{(Object.keys(EVERY_LABEL) as TargetEvery[]).map((k) => <option key={k} value={k}>{EVERY_LABEL[k]}</option>)}</select>}
      {kind === 'by_date' && <input className="input" type="month" aria-label="By month" min={month} value={by} onChange={(e) => e.target.value && setBy(e.target.value)} />}
      <span className="pl-editor-btns">
        <button className="icon-btn" aria-label="Save target" title="Save" disabled={!ok} onClick={() => onSave({ categoryId: id, kind, amount: amount!, ...(kind === 'set_aside' ? { every } : {}), ...(kind === 'by_date' ? { by } : {}) }, id)}><Check size={16} /></button>
        {initial && <button className="btn btn-ghost btn-sm" onClick={() => onSave(null, id)}>Remove</button>}
        <button className="icon-btn" aria-label="Cancel" title="Cancel" onClick={onCancel}><X size={16} /></button>
      </span>
      {kind === 'refill' && <span className="small faint pl-hint">Refill works best with rollover on: each month asks only for what's missing to get back to the amount.</span>}
    </div>
  );
}
