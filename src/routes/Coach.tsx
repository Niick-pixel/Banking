import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { AlertOctagon, AlertTriangle, BellOff, CheckCircle2, ChevronDown, Info, Lightbulb, ThumbsDown, Trophy, X } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useCoach } from '../app/coach';
import { useLedger } from '../app/data';
import { useQuickAdd } from '../app/QuickAdd';
import { useCssVar, useTheme } from '../app/theme';
import { Glass, Pill } from '../design/components';
import { fmt, fmtShort } from '../design/components/charts';
import { InfoTip } from '../design/components/InfoTip';
import { Empty, PageHeader, Sheet } from '../ui/Sheet';
import { formatMoney, parseAmountInput, type Minor } from '../lib/money';
import { formatDateCR, todayISO } from '../lib/dates';
import { ChipGroup } from '../design/components/ChipGroup';
import { hoursOfWork } from '../coach/forecast';
import type { Insight, Severity } from '../coach/types';
import type { SplitLine } from '../coach/windfall';
import { usePersisted } from '../app/persist';
import { DuplicateReview } from './DuplicateReview';
import { PendingRow, RecurringForm, type RecurringDraft } from './Bills';
import { saveDebt } from '../db/repo';
import { legs as legsOf } from '../domain/ledger';
import { plainFor } from '../coach/plain';
import { AREAS, AREA_ORDER, areaOf, categoryOf, trendFor, type AreaId, type Trend } from '../coach/areas';
import { GlassBtn } from '../design/liquid';
import { handledSentence, handledToday, positiveFact, resolvedSince, returnsWhen, snoozedAlerts } from '../coach/doneToday';

const MS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Six months of the number behind an alert: bars, this month (and its pace), the usual, and the change. */
function TrendStrip({ t }: { t: Trend }) {
  const vals = t.months.map((m, k) => (k === t.months.length - 1 && t.pace ? t.pace : m.value));
  const max = Math.max(1, ...vals.map(Math.abs), Math.abs(t.avg));
  const bad = t.change !== undefined && (t.upIsBad ? t.change > 0.1 : t.change < -0.1);
  const good = t.change !== undefined && (t.upIsBad ? t.change < -0.1 : t.change > 0.1);
  const arrow = t.change === undefined ? '' : t.change > 0.02 ? '↑' : t.change < -0.02 ? '↓' : '→';
  return (
    <div className="ctrend" role="img" aria-label={`${t.label}: ${t.months.map((m) => `${MS[Number(m.month.slice(5)) - 1]} ${crc(m.value)}`).join(', ')}${t.pace ? `; on pace for ${crc(t.pace)} this month` : ''}; usual ${crc(t.avg)}.`}>
      <div className="ctrend-bars" aria-hidden>
        {t.months.map((m, k) => {
          const last = k === t.months.length - 1;
          const h = (Math.abs(m.value) / max) * 100, hp = last && t.pace ? (t.pace / max) * 100 : 0;
          return (
            <div key={m.month} className={`ctrend-col ${last ? 'now' : ''}`}>
              <div className="ctrend-track">
                {hp > h && <span className="ctrend-pace" style={{ height: `${hp}%` }} />}
                <span className={`ctrend-bar ${m.value < 0 ? 'neg' : ''}`} style={{ height: `${Math.max(2, h)}%` }} />
                {t.avg !== 0 && <i className="ctrend-avg" style={{ bottom: `${(Math.abs(t.avg) / max) * 100}%` }} />}
              </div>
              <span className="ctrend-m">{MS[Number(m.month.slice(5)) - 1]}</span>
            </div>
          );
        })}
      </div>
      <div className="ctrend-nums small">
        <span className="faint">{t.label}</span>
        <span>This month <b className="money">{t.now === 0 ? 'nothing yet' : crc(t.now)}</b>{t.pace ? <> · on pace for <b className="money">{crc(t.pace)}</b></> : null}</span>
        <span>Usual <b className="money">{t.avg ? crc(t.avg) : '—'}</b> <span className="faint">(avg of the months before)</span></span>
        {t.change !== undefined && <span className={`ctrend-chg ${bad ? 'bad' : good ? 'good' : ''}`}>{arrow} {Math.abs(Math.round(t.change * 100))}% {t.change >= 0 ? 'more' : 'less'} than usual{t.pace ? ' at this pace' : ''}</span>}
      </div>
    </div>
  );
}

const crc = (n: number) => formatMoney(Math.round(n) as Minor, 'CRC', { decimals: 0 });
/** Scroll to a panel on the Coach page (forecast, wants) and briefly highlight it. */
function jump(id: string) {
  setTimeout(() => {
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el.classList.add('flash-panel'); setTimeout(() => el.classList.remove('flash-panel'), 1400);
  }, 60);
}

export const SEVERITY: Record<Severity, { label: string; color: string; Icon: typeof Info }> = {
  critical: { label: 'Critical', color: 'var(--expense)', Icon: AlertOctagon },
  warning: { label: 'Warning', color: 'var(--debt)', Icon: AlertTriangle },
  heads_up: { label: 'Heads-up', color: 'color-mix(in srgb, rgb(var(--accent)) 84%, var(--text))', Icon: Lightbulb },
  info: { label: 'Info', color: 'var(--text-3)', Icon: Info },
  win: { label: 'Win', color: 'var(--income)', Icon: Trophy },
};

function MoneyInput({ onSubmit, label, cta }: { onSubmit: (v: number) => Promise<void> | void; label: string; cta: string }) {
  const [raw, setRaw] = useState('');
  const v = parseAmountInput(raw, 'CRC');
  return (
    <form className="coach-inline" onSubmit={async (e) => { e.preventDefault(); if (v !== null) { await onSubmit(v); setRaw(''); } }}>
      <input className="input" aria-label={label} placeholder="₡0" inputMode="decimal" value={raw} onChange={(e) => setRaw(e.target.value)} />
      <GlassBtn className="btn btn-primary btn-sm" disabled={v === null}>{cta}</GlassBtn>
    </form>
  );
}

/** One insight: what, how much, one action, and the math behind it. */
export function InsightCard({ i, compact, full }: { i: Insight; compact?: boolean; full?: boolean }) {
  const coach = useCoach();
  const nav = useNavigate();
  const qa = useQuickAdd();
  const l = useLedger();
  const { dur } = useTheme();
  const [why, setWhy] = useState(!!full); // alone on the page (the deck), the card opens with its math showing
  const [reason, setReason] = useState('');
  const [split, setSplit] = useState(false);
  const [done, setDone] = useState('');
  const [dup, setDup] = useState(false);
  const [recur, setRecur] = useState<RecurringDraft | null>(null);
  const [confirmBill, setConfirmBill] = useState(false);
  const sev = SEVERITY[i.severity];
  const p = (i.action?.payload ?? {}) as Record<string, unknown>;

  const plain = plainFor(i.ruleId);
  const area = AREAS[areaOf(i)];
  const txCat = (id: string) => { const t0 = l.transactions.find((t) => t.id === id); return t0 && 'categoryId' in t0 ? t0.categoryId ?? undefined : undefined; };
  const catId = categoryOf(i, txCat);
  const cat = catId ? l.category.get(catId) : undefined;
  const trend = compact ? null : trendFor(i, l.flows, todayISO(), cat?.id, cat?.name);
  // Alone on the page there is room for what's behind the alert: this month's latest movements in its category.
  const month = String(p.month ?? todayISO().slice(0, 7));
  const recent = full && cat ? l.transactions
    .filter((t) => (t as { categoryId?: string }).categoryId === cat.id && t.date.slice(0, 7) === month && t.date <= todayISO())
    .sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 5) : [];
  const tx = p.transactionId ? l.transactions.find((t) => t.id === p.transactionId) : undefined;
  const billRule = i.ruleId === 'R8' && typeof p.ruleId === 'string' ? l.recurring.find((r) => r.id === p.ruleId) : undefined;
  const primaryTo = typeof p.to === 'string' ? p.to.split(/[?#]/)[0] : '';
  // More ways to act on it, picked from what the alert is about. The primary action stays first.
  const extras: { label: string; run: () => void }[] = [];
  if (tx && i.action?.kind !== 'recategorize') extras.push({ label: 'Open the movement', run: () => qa.open(tx) });
  if (typeof p.categoryId === 'string' && primaryTo !== '/transactions') extras.push({ label: `See ${l.category.get(p.categoryId)?.name ?? 'the'} movements`, run: () => nav(`/transactions?month=${String(p.month ?? todayISO().slice(0, 7))}&cat=${p.categoryId}`) });
  if (['R6', 'R7', 'R9', 'R19', 'A2', 'R5'].includes(i.ruleId)) extras.push({ label: 'See the forecast', run: () => jump('forecast') });
  if (['R4', 'R3', 'R14'].includes(i.ruleId) && i.action?.kind !== 'cooling_off') extras.push({ label: 'Wait before buying (cooling-off)', run: () => jump('wants') });
  if (['R11', 'R12'].includes(i.ruleId) && primaryTo !== '/debts') extras.push({ label: 'Open Debts', run: () => nav('/debts') });
  if (['R16', 'R20'].includes(i.ruleId) && primaryTo !== '/goals') extras.push({ label: 'Open Goals', run: () => nav('/goals') });
  if (['R8', 'R13', 'R19'].includes(i.ruleId) && primaryTo !== '/bills') extras.push({ label: 'Open the calendar', run: () => nav('/calendar') });
  if (['R6', 'R7', 'R9', 'R19'].includes(i.ruleId)) extras.push({ label: 'Log something I forgot', run: () => qa.open() });

  async function act() {
    if (!i.action) return;
    void coach.log(i, 'acted', i.action.label);
    // R38/R39 offer a challenge built from the alert: start it and open Challenges.
    const ch = p.challenge as Parameters<typeof coach.startChallenge>[0] | undefined;
    if (ch) { await coach.startChallenge(ch, i); nav('/coach/challenges'); return; }
    switch (i.action.kind) {
      case 'open': case 'recategorize': {
        if (i.ruleId === 'R17' && Array.isArray(p.ids)) { setDup(true); return; }
        // A bill the Coach found (R13) or a savings plan (R16): the new recurring item, already filled in.
        const draft = p.recurring as RecurringDraft | undefined;
        if (draft && (draft.amount ?? 0) > 0) { setRecur(draft); return; }
        // A missing bill (R8): confirm it with the real amount, or skip it, right here.
        if (i.ruleId === 'R8' && billRule) { setConfirmBill((x) => !x); return; }
        // A fixed bill that's usually there (R8, inferred): Add, with its category and usual amount.
        const quick = p.quickAdd as { categoryId?: string; amount?: number } | undefined;
        if (quick) { qa.open(undefined, 'expense', undefined, { categoryId: quick.categoryId, amount: quick.amount }); return; }
        // Payoff slipping (R11): raise the debt's monthly plan by what keeps the old date.
        const debt = typeof p.debtId === 'string' ? l.debts.find((d) => d.id === p.debtId) : undefined;
        if (debt && Number(p.extra) > 0) {
          const plan = (debt.plannedMonthlyPayment ?? 0) + Number(p.extra);
          await saveDebt({ ...debt, plannedMonthlyPayment: plan, updatedAt: Date.now() });
          setDone(`${debt.creditor}: monthly plan is now ${crc(plan)}. Change it any time in Debts.`);
          return;
        }
        const tx = p.transactionId ? l.transactions.find((t) => t.id === p.transactionId) : undefined;
        if (tx && i.action.kind === 'recategorize') qa.open(tx);
        else if (p.to) { nav(String(p.to)); const h = String(p.to).split('#')[1]; if (h) jump(h); }
        return;
      }
      case 'set_limit': await coach.setCap(String(p.categoryId), String(p.month), Number(p.dailyCap)); setDone(`Cap set: ${crc(Number(p.dailyCap))}/day. Quick Add will ask before going over.`); return;
      case 'move_money': await coach.saveTo({ amount: Number(p.amount), potId: p.toPotId as string | undefined, accountId: p.toAccountId as string | undefined, note: 'Coach: save first' }); setDone(`Saved ${crc(Number(p.amount))}.`); return;
      case 'cooling_off': nav(`/coach?store=${encodeURIComponent(String(p.store ?? ''))}#wants`); jump('wants'); return;
      case 'split_windfall': setSplit((x) => !x); return;
      default: return;
    }
  }

  return (
    <motion.article layout className={`glass insight sev-${i.severity}`} style={{ '--sev': sev.color } as React.CSSProperties}
      initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 30, transition: { duration: dur(0.25) } }} transition={{ duration: dur(0.45), ease: [0.2, 0.8, 0.2, 1] }}>
      <header className="insight-head">
        <span className="sev-chip"><sev.Icon size={15} aria-hidden /> {sev.label}</span>
        <span className="area-chip" title={area.blurb}>{area.label}</span>
        {!cat && i.topic && <span className="area-chip cat" title="What this is about">{i.topic}</span>}
        {cat && <span className="area-chip cat" title="The budget category this is about">{cat.name}<span className="faint"> · {cat.group === 'Debt Service' ? 'debt' : cat.group.toLowerCase()}</span></span>}
        {!i.requiresReason && (
          <span className="insight-menu">
            <button className="icon-btn" title="Snooze 3 days" aria-label="Snooze 3 days" onClick={() => void coach.snooze(i, 3)}><BellOff size={16} /></button>
            <button className="icon-btn" title="Not useful" aria-label="Not useful" onClick={() => void coach.notUseful(i)}><ThumbsDown size={16} /></button>
            <button className="icon-btn" title="Dismiss" aria-label="Dismiss" onClick={() => void coach.dismiss(i)}><X size={16} /></button>
          </span>
        )}
      </header>
      {compact ? <h3 className="insight-title">{i.title}</h3> : <h2 className="insight-title">{i.title}</h2>}
      {!compact && plain && (
        <div className="insight-plain">
          <p><b>What it means.</b> {plain.means}</p>
          <p><b>Why it matters.</b> {plain.matters}</p>
        </div>
      )}
      {!compact && <p className="insight-body small"><b>The numbers.</b> {i.body}</p>}
      {trend && trend.months.some((m) => m.value !== 0) && <TrendStrip t={trend} />}
      {compact && <p className="insight-body small">{plain?.means ?? i.body}</p>}

      {recent.length > 0 && (
        <div className="insight-recent">
          <span className="small muted">Latest in {cat!.name} this month</span>
          {recent.map((t) => (
            <button key={t.id} type="button" className="fund-act-row" onClick={() => qa.open(t)}>
              <span className="muted">{formatDateCR(t.date).slice(0, 5)}</span>
              <span className="fund-act-what">{t.description || cat!.name}</span>
              <span className="money" style={{ color: 'var(--expense)' }}>{crc(Math.abs(legsOf(t).reduce((a, x) => a + Math.min(0, x.amount), 0)))}</span>
            </button>
          ))}
        </div>
      )}
      {i.requiresReason && (
        <form className="coach-inline" onSubmit={async (e) => { e.preventDefault(); if (reason.trim()) await coach.giveReason(i, reason.trim()); }}>
          <input className="input" aria-label="Reason" placeholder="Why? e.g. vet emergency, will return on the 30th" value={reason} onChange={(e) => setReason(e.target.value)} />
          <GlassBtn className="btn btn-primary btn-sm" disabled={!reason.trim()}>Log as borrowing</GlassBtn>
        </form>
      )}
      {i.action?.kind === 'update_balance' && <MoneyInput label="Balance today" cta="Save balance" onSubmit={async (v) => { await coach.updateBalance(String(p.accountId), v); }} />}

      <div className="insight-actions">
        {i.action && !['log_reason', 'update_balance'].includes(i.action.kind) && <GlassBtn className="btn btn-sm btn-primary" onClick={() => void act()}>{i.action.label}</GlassBtn>}
        {!compact && extras.map((x) => <GlassBtn key={x.label} className="btn btn-sm" onClick={x.run}>{x.label}</GlassBtn>)}
        {full && cat && !extras.some((x) => x.label.startsWith('See ')) && <GlassBtn className="btn btn-sm" onClick={() => nav(`/transactions?month=${month}&cat=${cat.id}`)}>See {cat.name} movements</GlassBtn>}
        {full && cat && primaryTo !== '/tracker' && <GlassBtn className="btn btn-sm" onClick={() => nav('/tracker')}>Open the budget</GlassBtn>}
        {!compact && !i.requiresReason && <button className="btn btn-sm btn-ghost" title="Hide it until tomorrow" onClick={() => void coach.snooze(i, 1)}>Remind me tomorrow</button>}
        {full && !i.requiresReason && <button className="btn btn-sm btn-ghost" title="Hide it for 3 days" onClick={() => void coach.snooze(i, 3)}>In 3 days</button>}
        {full && !i.requiresReason && <button className="btn btn-sm btn-ghost" title="Hide it for a week" onClick={() => void coach.snooze(i, 7)}>In a week</button>}
        <button className="btn btn-sm btn-ghost why-btn" aria-expanded={why} onClick={() => setWhy((x) => !x)}>
          Show the math <motion.span animate={{ rotate: why ? 180 : 0 }} transition={{ duration: dur(0.3) }} style={{ display: 'inline-flex' }}><ChevronDown size={14} /></motion.span>
        </button>
        {!i.requiresReason && <GlassBtn className="btn btn-sm" style={{ marginLeft: 'auto' }} title="Mark as seen: it leaves the inbox until something changes" onClick={() => void coach.dismiss(i)}>✓ Got it</GlassBtn>}
      </div>
      {i.ruleId === 'R17' && Array.isArray(p.ids) && <DuplicateReview open={dup} ids={p.ids as string[]} onClose={() => setDup(false)} />}
      {confirmBill && billRule && typeof p.date === 'string' && (
        <div className="coach-inline coach-bill">
          <PendingRow p={{ rule: billRule, date: p.date }} />
          <p className="small muted" style={{ margin: 0 }}>Confirm logs it with this amount; Skip marks this date as not paid, so the alert goes away.</p>
        </div>
      )}
      <Sheet open={!!recur} onClose={() => setRecur(null)} title={recur?.kind === 'savings' ? 'New monthly savings' : 'New recurring bill'}>
        {recur && <RecurringForm draft={recur} onDone={() => { setRecur(null); setDone(`${recur.name ?? 'It'} is now recurring: it shows in the calendar and the forecast.`); void coach.dismiss(i); }} />}
      </Sheet>
      {done && <p className="small" role="status" style={{ margin: 0, color: 'var(--income)' }}>✓ {done}</p>}

      <AnimatePresence initial={false}>
        {split && i.action?.kind === 'split_windfall' && (
          <motion.div key="split" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: dur(0.4) }} style={{ overflow: 'hidden' }}>
            <SplitPreview lines={p.split as SplitLine[]} onApply={async (lines) => { const tx = l.transactions.find((t) => t.id === p.transactionId); await coach.applySplit(lines, tx && 'to' in tx ? tx.to.accountId : undefined, i.dedupeKey); }} />
          </motion.div>
        )}
        {why && (
          <motion.div key="why" className="why" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: dur(0.4) }}>
            <div className="why-inner">
              <div className="small"><b>Formula</b> <code>{i.why.formula}</code></div>
              <dl className="why-inputs">{Object.entries(i.why.inputs).map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="money">{String(v)}</dd></div>)}</dl>
              <div className="small"><b>Threshold</b> {i.why.threshold}</div>
              <div className="small muted">Rule {i.ruleId} · {area.label}: {area.blurb}</div>
              <div className="small muted">Priority {(i.priority ?? 0).toFixed(3)} = impact × urgency × confidence ({Math.round(i.confidence * 100)}%) × your weight × severity. Thresholds: Settings → Coach.</div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.article>
  );
}

function SplitPreview({ lines, onApply }: { lines: SplitLine[]; onApply: (l: SplitLine[]) => Promise<void> }) {
  const [rows, setRows] = useState(lines);
  const [ok, setOk] = useState(false);
  const total = rows.reduce((s, r) => s + r.amount, 0);
  return (
    <div className="split">
      <table className="table"><thead><tr><th>Priority</th><th>Needs</th><th style={{ textAlign: 'right' }}>Put here</th></tr></thead>
        <tbody>{rows.map((r, k) => (
          <tr key={r.target}><td>{k + 1}. {r.label}<div className="small muted">{r.detail}</div></td><td className="money">{r.target === 'free' ? '—' : crc(r.need)}</td>
            <td style={{ textAlign: 'right' }}><input className="input" style={{ width: 130, textAlign: 'right' }} aria-label={`Amount for ${r.label}`} defaultValue={r.amount / 100}
              onBlur={(e) => { const v = parseAmountInput(e.target.value, 'CRC') ?? 0; setRows(rows.map((x, j) => (j === k ? { ...x, amount: v } : x))); }} /></td></tr>
        ))}</tbody>
        <tfoot><tr><td colSpan={2}>Total</td><td className="money" style={{ textAlign: 'right' }}>{crc(total)}</td></tr></tfoot>
      </table>
      {ok ? <p className="small" role="status" style={{ color: 'var(--income)' }}>✓ Moved. Each line is a savings movement you can edit or undo in Transactions.</p>
        : <GlassBtn className="btn btn-primary btn-sm" onClick={async () => { await onApply(rows); setOk(true); }}>Approve split</GlassBtn>}
    </div>
  );
}

/** "You can spend ₡X per day until the 30th." */
export function SafeToSpendCard() {
  const { run, updateBalance } = useCoach();
  const l = useLedger();
  const qa = useQuickAdd();
  if (!run) return null;
  const s = run.safe;
  const tone = s.tone === 'negative' ? 'var(--expense)' : s.tone === 'tight' ? 'var(--debt)' : 'var(--income)';
  const until = formatDateCR(s.until).slice(0, 5);
  if (!s.known) {
    const a = run.ctx.unknownBalance[0]!;
    return (
      <div className="safe" style={{ display: 'grid', gap: 10 }}>
        <span className="small muted">Safe to spend</span>
        <b style={{ fontSize: 22 }}>What's in {a.name} today?</b>
        <p className="small muted" style={{ margin: 0 }}>Your workbook never had this balance, so the Coach can't tell you what's safe to spend yet. Type what the BAC app shows.</p>
        <MoneyInput label={`${a.name} balance today`} cta="Save balance" onSubmit={(v) => updateBalance(a.id, v)} />
      </div>
    );
  }
  const z = s.belowZero[0];
  if (z) {
    // The app has a debit account below zero: that's a stale balance or a wrong entry, not "you're short".
    const since = l.transactions.filter((t) => (!z.asOf || t.date >= z.asOf) && t.date <= todayISO() && legsOf(t).some((x) => x.accountId === z.accountId && x.amount < 0))
      .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
    return (
      <div className="safe" style={{ display: 'grid', gap: 8 }}>
        <span className="small muted">Safe to spend until payday ({until})</span>
        <b style={{ fontSize: 22 }}>Check {z.name} first</b>
        <p className="small" style={{ margin: 0 }}>The app has it at <b className="money" style={{ color: 'var(--debt)' }}>{crc(z.balance)}</b> (the same figure as Balance check-in). A debit account can't go below zero, so this isn't money you're short: an entry below is wrong or doubled, or a deposit isn't logged. Type what BAC shows today and the app corrects itself.</p>
        <MoneyInput label={`${z.name} balance today`} cta="Save balance" onSubmit={(v) => updateBalance(z.accountId, v)} />
        {since.length > 0 && (
          <div style={{ display: 'grid', gap: 2 }}>
            <span className="small muted">Taken out of {z.name}{z.asOf ? ` since your last check-in (${formatDateCR(z.asOf).slice(0, 5)})` : ''}: is one of these wrong or doubled?</span>
            {since.map((t) => (
              <button key={t.id} type="button" className="fund-act-row" onClick={() => qa.open(t)}>
                <span className="muted">{formatDateCR(t.date).slice(0, 5)}</span>
                <span className="fund-act-what">{t.description || l.category.get((t as { categoryId?: string }).categoryId ?? '')?.name || t.kind}</span>
                <span className="money" style={{ color: 'var(--expense)' }}>{crc(legsOf(t).filter((x) => x.accountId === z.accountId).reduce((a, x) => a + x.amount, 0))}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }
  const cushion = s.value < 0 && s.balance + s.income - s.bills - s.savings >= 0;
  return (
    <div className="safe" style={{ display: 'grid', gap: 6 }}>
      <span className="small muted">Safe to spend until payday ({until})</span>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
        <b className="money" style={{ fontSize: 40, lineHeight: 1.05, color: tone }}>{s.value < 0 ? crc(s.value) : crc(s.perDay)}</b>
        <span className="muted">{cushion ? 'into your cushion' : s.value < 0 ? 'short before payday' : `per day · ${crc(s.value)} total over ${s.days} days`}</span>
      </div>
      <p style={{ margin: 0 }}>{cushion ? `Your bills and savings are covered, but you're ${crc(-s.value)} into the ${crc(s.buffer)} cushion you keep for surprises.` : s.value < 0 ? `Bills, savings and your ${crc(s.buffer)} cushion before ${until} need more than you have.` : `You can spend ${crc(s.perDay)} per day until the ${Number(s.until.slice(8))}${['st', 'nd', 'rd'][((Number(s.until.slice(8)) + 90) % 100 - 10) % 10 - 1] ?? 'th'}.`} <span className="small muted">Your usual day-to-day: {crc(s.typicalDaily)}/day.</span></p>
      <dl className="safe-break small">
        <div><dt>Balance{run.ctx.balanceAsOf ? ` (from ${formatDateCR(run.ctx.balanceAsOf).slice(0, 5)})` : ''}</dt><dd className="money">{crc(s.balance)}</dd></div>
        <div><dt>+ income before payday</dt><dd className="money">{crc(s.income)}</dd></div>
        <div><dt>− bills due</dt><dd className="money">{crc(s.bills)}</dd></div>
        <div><dt>− savings due</dt><dd className="money">{crc(s.savings)}</dd></div>
        <div><dt>− buffer</dt><dd className="money">{crc(s.buffer)}</dd></div>
      </dl>
      {!l.recurring.length && <p className="small muted" style={{ margin: 0 }}>Tip: add your bills in <Link to="/calendar">Reports → Calendar</Link> so they're counted here.</p>}
    </div>
  );
}

// ── The Coach page: one window ─────────────────────────────────────────────
function Inbox() {
  const { run, patchState } = useCoach();
  const [filter, setFilter] = usePersisted<AreaId[]>('coach.areas', []);
  if (!run) return null;
  const inbox = run.dispatch.inbox;
  const list = inbox.filter((i) => !filter.length || filter.includes(areaOf(i)));
  const counts = AREA_ORDER.map((a) => {
    const its = inbox.filter((i) => areaOf(i) === a);
    const worst = its.some((i) => i.severity === 'critical') ? 'critical' : its.some((i) => i.severity === 'warning') ? 'warning' : undefined;
    return { a, n: its.length, worst };
  }).filter((x) => x.n);
  return (
    <div className="coach-grid fill">
      <div className="coach-main">
        {inbox.length > 0 && <ChipGroup<AreaId> multi label="About" note="all when none picked" value={filter} onChange={setFilter}
          options={counts.map(({ a, n, worst }) => ({ value: a, label: `${AREAS[a].label} ${n}${worst ? ' •' : ''}`, tone: worst === 'critical' ? 'loss' as const : undefined }))} aside={`${list.length} of ${inbox.length}`} />}
        {/* v0.59: one alert at a time, the most important first (the inbox is ranked). Dismiss, snooze or act on it
            and the next one slides in, until none are left. ‹ › (or ← →) look ahead without dismissing anything. */}
        <div className="scroll-box fill stack coach-deck-box" aria-label="Coach alerts">
        {inbox.length === 0 ? <DoneForToday />
          : list.length === 0 ? <Glass strong><p className="muted" style={{ margin: 0 }}>Nothing about this right now. Pick another area above, or none to see them all.</p></Glass>
          : <Deck list={list} />}
        <SnoozedList />
        {run.dispatch.hidden > 0 && (
          <p className="small muted">{run.dispatch.hidden} dismissed or snoozed. <button className="btn btn-ghost btn-sm" onClick={() => void patchState({ dismissed: {}, snoozed: {} })}>Show them all again</button></p>
        )}
        {run.errors.length > 0 && <Glass strong><Pill tone="expense">Rule errors</Pill><ul className="small">{run.errors.map((e) => <li key={e.ruleId}>{e.ruleId}: {e.message}</li>)}</ul></Glass>}
        </div>
      </div>
      <div className="scroll-box coach-side" tabIndex={0} aria-label="Safe to spend, forecast and cooling-off">
        <Glass strong><SafeToSpendCard /></Glass>
        <ForecastPanel />
        <WantsPanel />
      </div>
    </div>
  );
}

const localDay = (iso: string) => todayISO(new Date(iso));

/** The deck is empty: a calm summary of the day instead of an empty state. */
function DoneForToday() {
  const { run, state } = useCoach();
  if (!run) return null;
  const today = todayISO();
  const journal = state.journal ?? [];
  const handled = handledToday(journal, today, localDay);
  const next = snoozedAlerts(run.insights, state, today)[0];
  const s = run.safe;
  const fact = positiveFact({ wins: run.insights.filter((i) => i.severity === 'win'), moneyNotWasted: state.moneyNotWasted, resolved30: resolvedSince(journal, today, localDay), safeTone: s.known ? s.tone : undefined, fmt: crc });
  return (
    <Glass strong pad={22} className="coach-done" role="region" aria-label="Done for today">
      <h2 className="coach-done-h"><CheckCircle2 size={22} aria-hidden /> Done for today</h2>
      <p style={{ margin: 0 }}>{handledSentence(handled)} Nothing else needs you right now; the Coach looks again each time you log something.</p>
      <dl className="coach-done-facts">
        <div><dt>Next snoozed alert</dt><dd>{next ? <>“{next.insight.title}” comes back {returnsWhen(next.until, today)}</> : 'Nothing is snoozed'}</dd></div>
        {s.known && !s.belowZero.length && <div><dt>Safe to spend today</dt><dd><b className="money" style={{ color: s.value < 0 ? 'var(--expense)' : 'var(--income)' }}>{s.value < 0 ? `${crc(-s.value)} short` : crc(s.perDay)}</b> <span className="small muted">{s.value < 0 ? `before payday (${formatDateCR(s.until).slice(0, 5)})` : `a day until payday (${formatDateCR(s.until).slice(0, 5)})`}</span></dd></div>}
        <div><dt>A good thing</dt><dd className="coach-done-fact"><Trophy size={15} aria-hidden /> {fact}</dd></div>
      </dl>
    </Glass>
  );
}

/** Snoozed alerts, each with the day it comes back. Rows inside one card, closed until you open it. */
function SnoozedList() {
  const { run, state, patchState } = useCoach();
  if (!run) return null;
  const today = todayISO();
  const list = snoozedAlerts(run.insights, state, today);
  if (!list.length) return null;
  const wake = (key: string) => { const { [key]: _, ...rest } = state.snoozed; void patchState({ snoozed: rest }); };
  return (
    <Glass pad={14} className="coach-snoozed">
      <details>
        <summary className="small"><b>Snoozed · {list.length}</b> <span className="muted">· the next one comes back {returnsWhen(list[0]!.until, today)}</span></summary>
        <ul>
          {list.map(({ insight: i, until }) => (
            <li key={i.dedupeKey}>
              <span className="coach-snoozed-what"><span>{i.title}</span><small>Back {returnsWhen(until, today)}{/^on \d/.test(returnsWhen(until, today)) ? '' : ` (${formatDateCR(until).slice(0, 5)})`}</small></span>
              <button className="btn btn-ghost btn-sm" onClick={() => wake(i.dedupeKey)}>Bring back now</button>
            </li>
          ))}
        </ul>
      </details>
    </Glass>
  );
}

/** The alerts as a deck: one card on top, the rest peeking out behind it. */
function Deck({ list }: { list: Insight[] }) {
  const [pos, setPos] = useState(0);
  const at = Math.min(pos, list.length - 1); // when the top card leaves, the next one moves into its place
  const i = list[at];
  if (!i) return null;
  const left = list.length - 1;
  const go = (d: number) => setPos(Math.max(0, Math.min(list.length - 1, at + d)));
  return (
    <div className="coach-deck" tabIndex={0} aria-label={`Alert ${at + 1} of ${list.length}`}
      onKeyDown={(e) => { if (e.target !== e.currentTarget) return; if (e.key === 'ArrowRight') go(1); if (e.key === 'ArrowLeft') go(-1); }}>
      <div className="coach-deck-bar">
        <span className="small"><b>{at + 1}</b> of {list.length} · {AREAS[areaOf(i)].label}</span>
        <span className="coach-deck-dots" aria-hidden>{list.slice(0, 12).map((x, k) => <i key={x.dedupeKey} className={`${k === at ? 'on' : ''} sev-${x.severity}`} />)}{list.length > 12 && <em>+{list.length - 12}</em>}</span>
        <span className="coach-deck-nav">
          <button className="icon-btn" aria-label="Previous alert" disabled={at === 0} onClick={() => go(-1)}><ChevronDown size={16} style={{ transform: 'rotate(90deg)' }} /></button>
          <button className="icon-btn" aria-label="Next alert (keeps this one)" disabled={at >= list.length - 1} onClick={() => go(1)}><ChevronDown size={16} style={{ transform: 'rotate(-90deg)' }} /></button>
        </span>
      </div>
      <div className={`coach-deck-stack behind-${Math.min(2, left)}`}>
        <AnimatePresence mode="wait" initial={false}>
          <InsightCard key={i.dedupeKey} i={i} full />
        </AnimatePresence>
      </div>
      {left > 0 && <p className="small muted coach-deck-left">{left} more after this one</p>}
    </div>
  );
}

/** Next 60 days of the spending balance, small. */
function ForecastPanel() {
  const { run } = useCoach();
  const [bal, axis, grid, exp, acc] = useCssVar(['--chart-1', '--chart-axis', '--chart-grid', '--chart-expense', '--accent']);
  if (!run || !run.safe.known) return null;
  const f = run.forecast;
  const data = f.days.map((d) => ({ date: d.date, label: formatDateCR(d.date).slice(0, 5), balance: d.balance, events: d.events }));
  const buffer = run.ctx.prefs.buffer;
  const events = f.days.flatMap((d) => d.events);
  return (
    <Glass strong id="forecast" className="coach-panel" style={{ display: 'grid', gap: 8 }}>
      <h2 className="card-h" style={{ margin: 0 }}>Next 60 days <InfoTip text={`Your everyday balance day by day: scheduled income, bills and savings, minus your usual ${crc(f.dailyVariable)}/day. The dashed line is your cushion.`} /></h2>
      <p className="small" style={{ margin: 0 }}>{f.firstBelowBuffer ? <>Drops under your cushion on <b>{formatDateCR(f.firstBelowBuffer.date).slice(0, 5)}</b>. </> : <>Stays above your cushion. </>}Lowest: <b className="money">{crc(f.min.balance)}</b> on {formatDateCR(f.min.date).slice(0, 5)}.</p>
      <div style={{ height: 170 }} role="img" aria-label={`Forecast balance; lowest ${crc(f.min.balance)} on ${f.min.date}.`}>
        <ResponsiveContainer>
          <AreaChart data={data} margin={{ top: 6, right: 4, left: 0, bottom: 0 }}>
            <defs><linearGradient id="fc" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={bal} stopOpacity={0.35} /><stop offset="100%" stopColor={bal} stopOpacity={0.02} /></linearGradient></defs>
            <CartesianGrid vertical={false} stroke={grid} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: axis, fontSize: 11 }} interval={13} />
            <YAxis tickFormatter={fmtShort} tickLine={false} axisLine={false} width={52} tick={{ fill: axis, fontSize: 11 }} />
            <ReferenceLine y={buffer} stroke={acc} strokeDasharray="6 5" />
            <ReferenceLine y={0} stroke={exp} strokeOpacity={0.6} />
            <Tooltip content={({ active, payload }) => active && payload?.[0] ? (() => { const d = payload[0].payload as (typeof data)[number]; return (
              <div className="glass glass-strong" style={{ padding: '8px 12px', borderRadius: 12, fontSize: 12 }}>
                <b>{formatDateCR(d.date)}</b><div className="money">{fmt(d.balance)}</div>
                {d.events.map((e, k) => <div key={k} className="small" style={{ color: e.amount < 0 ? 'var(--expense)' : 'var(--income)' }}>{e.label}: {fmt(e.amount)}</div>)}
              </div>); })() : null} />
            <Area type="monotone" dataKey="balance" stroke={bal} strokeWidth={2} fill="url(#fc)" />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <details className="small">
        <summary>Scheduled ({events.length})</summary>
        {events.length === 0 ? <p className="muted" style={{ margin: '6px 0 0' }}>No recurring items yet. Add them in <Link to="/calendar">Reports → Calendar</Link>.</p> : (
          <ul style={{ listStyle: 'none', margin: '6px 0 0', padding: 0, display: 'grid', gap: 4 }}>
            {events.slice(0, 20).map((e, k) => <li key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><span><span className="muted">{formatDateCR(e.date).slice(0, 5)}</span> {e.label}</span><span className="money" style={{ color: e.amount < 0 ? 'var(--expense)' : 'var(--income)' }}>{crc(e.amount)}</span></li>)}
          </ul>
        )}
      </details>
    </Glass>
  );
}

/** Cooling-off: park a want, decide when the timer ends. */
function WantsPanel() {
  const { run, state, addWant, decideWant } = useCoach();
  const loc = useLocation();
  const [name, setName] = useState(new URLSearchParams(loc.search).get('store') ?? '');
  // The cooling-off action can land here while already on /coach: fill the field from each new ?store=.
  useEffect(() => { const s = new URLSearchParams(loc.search).get('store'); if (s) setName(s); }, [loc.search]);
  const [raw, setRaw] = useState('');
  const amount = parseAmountInput(raw, 'CRC');
  const now = Date.now();
  if (!run) return null;
  const p = run.ctx.prefs;
  const waiting = state.wants.filter((w) => w.status === 'waiting').sort((a, b) => a.readyAt.localeCompare(b.readyAt));
  const left = (iso: string) => { const ms = Date.parse(iso) - now; if (ms <= 0) return 'ready to decide'; const h = Math.ceil(ms / 3_600_000); return h > 48 ? `${Math.ceil(h / 24)} days left` : `${h} h left`; };
  return (
    <Glass strong id="wants" className="coach-panel" style={{ display: 'grid', gap: 8 }}>
      <h2 className="card-h" style={{ margin: 0 }}>Cooling-off <InfoTip text={`Want to buy something? Park it here first. From ${crc(p.coolingMin)} it waits ${p.coolingShortHours} h; from ${crc(p.coolingLong)} it waits ${p.coolingLongDays} days. Most wants fade.`} /></h2>
      <form className="coach-inline" onSubmit={async (e) => { e.preventDefault(); if (name.trim() && amount) { await addWant({ name: name.trim(), amount }); setName(''); setRaw(''); } }}>
        <input className="input" aria-label="What do you want to buy" placeholder="What do you want to buy?" value={name} onChange={(e) => setName(e.target.value)} />
        <input className="input" aria-label="Price" placeholder="₡0" inputMode="decimal" style={{ maxWidth: 110 }} value={raw} onChange={(e) => setRaw(e.target.value)} />
        <GlassBtn className="btn btn-primary btn-sm" disabled={!name.trim() || !amount}>Wait</GlassBtn>
      </form>
      {amount ? <span className="small muted">≈ {hoursOfWork(run.ctx, amount).toFixed(1)} hours of work</span> : null}
      {waiting.map((w) => {
        const ready = Date.parse(w.readyAt) <= now;
        return (
          <div key={w.id} className="want-row">
            <span style={{ flex: 1, minWidth: 0 }}><b>{w.name}</b><span className="small muted"> · {crc(w.amount)} · {left(w.readyAt)}</span></span>
            <GlassBtn className="btn btn-sm" disabled={!ready} onClick={() => void decideWant(w.id, 'bought')}>Buy</GlassBtn>
            <GlassBtn className="btn btn-sm" onClick={() => void decideWant(w.id, 'extend')}>+1 week</GlassBtn>
            <GlassBtn className="btn btn-sm btn-primary" onClick={() => void decideWant(w.id, 'dropped')}>Drop</GlassBtn>
          </div>
        );
      })}
      <span className="small muted">Money not wasted so far: <b className="money" style={{ color: 'var(--income)' }}>{crc(state.moneyNotWasted)}</b></span>
    </Glass>
  );
}

export default function Coach() {
  const l = useLedger();
  const coach = useCoach();
  if (l.ready && !l.accounts.length) return <><PageHeader title="Coach" /><Empty title="Nothing to coach yet"><p className="muted" style={{ margin: 0 }}>Import your workbook or add an account first.</p></Empty></>;
  if (!coach.enabled) return <><PageHeader title="Coach" /><Empty title="The Coach is off"><Link className="btn btn-primary" to="/settings?c=coach">Turn it on in Settings</Link></Empty></>;
  return (
    <div className="fit">
      <PageHeader title="Coach" sub="Each alert says what it's about (area and category), what it means, the trend behind it and what you can do. Safe-to-spend, the next 60 days and your cooling-off list on the right.">
        <span className="small muted">Updated {todayISO() === coach.run?.ctx.today ? 'just now' : coach.run?.ctx.today}</span>
      </PageHeader>
      <Inbox />
    </div>
  );
}
