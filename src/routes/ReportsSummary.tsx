/**
 * Reports: the long view. Home, Activity and Budget answer "this month"; this page answers
 * "how is it going over time, and what are my habits": the last 12 months side by side, the year
 * so far vs last year, each category against its own normal, where the money goes most, and when
 * you spend. Every number opens the movements behind it. Exports top right.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLedger } from '../app/data';
import { useCoach } from '../app/coach';
import { Glass } from '../design/components';
import { InfoTip } from '../design/components/InfoTip';
import { PageHeader, Toast } from '../ui/Sheet';
import { shiftMonth } from '../coach/context';
import { hoursOfWork } from '../coach/forecast';
import { netWorthSeries } from '../domain/networth';
import { ruleContextOf } from '../domain/rules';
import { topPlaces, trend, vsNormal, whenYouSpend, yearToDate } from '../domain/reportData';
import type { Transaction } from '../domain/schemas';
import { buildWorkbook } from '../export/xlsx';
import { transactionsCsv } from '../export/csv';
import { saveFile, XLSX_MIME } from '../export/download';
import { formatMoney, priv } from '../lib/money';
import { todayISO } from '../lib/dates';
import { GlassBtn } from '../design/liquid';

const crc = (n: number) => formatMoney(Math.round(n), 'CRC', { decimals: 0 });
const shortRaw = (n: number) => { const c = Math.abs(n) / 100; return `${n < 0 ? '−' : ''}₡${c >= 1e6 ? `${(c / 1e6).toFixed(1)}M` : `${Math.round(c / 1000)}k`}`; };
const short = (v: number) => priv(shortRaw(v));
const MS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY_FULL = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'];
const monthName = (mk: string) => `${MS[Number(mk.slice(5)) - 1]} ${mk.slice(0, 4)}`;
const SPEND = ['Fixed', 'Living', 'Discretionary'];

export default function ReportsSummary() {
  const l = useLedger();
  const { run } = useCoach();
  const today = todayISO();
  const [mk, setMk] = useState(today.slice(0, 7));
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);
  const firstMonth = [...l.flows.keys()].sort()[0] ?? mk;
  const rctx = useMemo(() => ruleContextOf(l.flowCtx), [l.flowCtx]);
  const toBase = useMemo(() => (t: Transaction) => { const a = t.kind === 'adjustment' ? t.signedAmount : t.amount; return l.flowCtx.toBase?.(a, t) ?? a; }, [l.flowCtx]);

  const months = useMemo(() => trend(l.flows, mk, 12), [l.flows, mk]);
  const ytd = useMemo(() => yearToDate(l.flows, mk), [l.flows, mk]);
  const normal = useMemo(() => vsNormal(l.flows, mk, (id) => SPEND.includes(l.category.get(id)?.group ?? '')).slice(0, 8), [l.flows, mk, l.category]);
  // Habits over the 3 months up to the selected one: enough to be a pattern, recent enough to matter.
  const from = `${shiftMonth(mk, -2)}-01`, to = `${mk}-31`;
  const places = useMemo(() => topPlaces(l.transactions, rctx, toBase, from, to, 8), [l.transactions, rctx, toBase, from, to]);
  const habits = useMemo(() => whenYouSpend(l.transactions, rctx, toBase, from, to), [l.transactions, rctx, toBase, from, to]);
  const hours = (n: number) => (run ? hoursOfWork(run.ctx, n) : 0);

  const maxBar = Math.max(1, ...months.flatMap((p) => [p.income, p.living, Math.max(0, p.saved)]));
  const withData = months.filter((p) => p.income || p.living);
  const avgLiving = withData.length ? withData.reduce((s, p) => s + p.living, 0) / withData.length : 0;
  const best = withData.length > 1 ? withData.reduce((a, b) => (b.free > a.free ? b : a)) : null;
  const worst = withData.length > 1 ? withData.reduce((a, b) => (b.free < a.free ? b : a)) : null;
  const placesTotal = habits.total || places.reduce((s, p) => s + p.total, 0) || 1;
  const maxDay = Math.max(1, ...habits.weekday);
  const topDay = habits.weekday.indexOf(Math.max(...habits.weekday));
  const firstShare = habits.total ? habits.firstHalf / habits.total : 0;
  const maxNormal = Math.max(1, ...normal.flatMap((r) => [r.now, r.avg]));

  async function exportXlsx() {
    setBusy(true);
    try {
      const year = Number(mk.slice(0, 4));
      const nw = netWorthSeries({ accounts: l.accounts, snapshots: l.snapshots, transactions: l.transactions, debts: l.debts, installments: l.installments, toCRC: l.toCRC }, year, today);
      const buf = await buildWorkbook({ year, accounts: l.accounts, pots: l.pots, categories: l.categories, transactions: l.transactions, budgets: l.budgets, debts: l.debts, netWorth: nw, rates: l.rates });
      setToast(`Saved ${await saveFile(`NorthstarEconomy_${year}.xlsx`, buf, XLSX_MIME)}`);
    } catch (e) { setToast(`Export failed: ${e instanceof Error ? e.message : e}`); } finally { setBusy(false); }
  }
  async function exportCsv() {
    setToast(`Saved ${await saveFile(`NorthstarEconomy_${mk}.csv`, transactionsCsv(l.transactions.filter((x) => x.date.startsWith(mk)), l.accounts, l.pots, l.categories), 'text/csv')}`);
  }

  return (
    <div className="fit">
      <PageHeader title="Reports" sub="The long view: how the months compare, the year so far, and your spending habits.">
        <span className="month-nav no-print">
          <GlassBtn className="btn btn-sm" aria-label="Previous month" disabled={mk <= firstMonth} onClick={() => setMk(shiftMonth(mk, -1))}><ChevronLeft size={15} /></GlassBtn>
          <b style={{ minWidth: 90, textAlign: 'center' }}>{monthName(mk)}</b>
          <GlassBtn className="btn btn-sm" aria-label="Next month" disabled={mk >= today.slice(0, 7)} onClick={() => setMk(shiftMonth(mk, 1))}><ChevronRight size={15} /></GlassBtn>
        </span>
        <span className="no-print" style={{ display: 'flex', gap: 6 }}>
          <GlassBtn className="btn btn-sm" disabled={busy} onClick={() => void exportXlsx()}>{busy ? 'Building…' : 'Excel'}</GlassBtn>
          <GlassBtn className="btn btn-sm" onClick={() => void exportCsv()}>CSV</GlassBtn>
          <GlassBtn className="btn btn-sm" onClick={() => window.print()}>Print / PDF</GlassBtn>
        </span>
      </PageHeader>

      <div className="rep-grid fill print-area">
        <div className="rep-col scroll-box" tabIndex={0} aria-label="Trends">
          <Glass strong pad={16} className="rep-card">
            <div className="rep-head"><h2 className="card-h">Month by month <InfoTip text="Each month side by side. Click a month to see it in the rest of this page. Living costs are what you spent (purchases, bills, interest); paying old debt and her money are not spending." /></h2>
              <span className="rep-legend small"><i className="lg in" />Income <i className="lg out" />Living costs <i className="lg sav" />Saved</span></div>
            <div className="rep-trend" role="group" aria-label="Income, living costs and saved per month">
              {months.map((p) => (
                <button key={p.month} type="button" className={`rep-month ${p.month === mk ? 'on' : ''}`} onClick={() => setMk(p.month)} aria-pressed={p.month === mk}
                  title={`${monthName(p.month)}: income ${crc(p.income)} · living ${crc(p.living)} · saved ${crc(p.saved)} · left over ${crc(p.free)}`}>
                  <span className="rep-bars">
                    <span className="b in" style={{ height: `${(p.income / maxBar) * 100}%` }} />
                    <span className="b out" style={{ height: `${(p.living / maxBar) * 100}%` }} />
                    <span className="b sav" style={{ height: `${(Math.max(0, p.saved) / maxBar) * 100}%` }} />
                  </span>
                  <span className={`rep-free ${p.free < 0 ? 'neg' : ''}`}>{p.income || p.living ? short(p.free) : ''}</span>
                  <em>{MS[Number(p.month.slice(5)) - 1]}</em>
                </button>
              ))}
            </div>
            <p className="small muted" style={{ margin: 0 }}>
              The number under each month is what was left over. Living costs average <b className="money">{crc(avgLiving)}</b> a month
              {best && worst && best.month !== worst.month && <>; best month <b>{monthName(best.month)}</b> ({short(best.free)}), hardest <b>{monthName(worst.month)}</b> ({short(worst.free)})</>}.
            </p>
          </Glass>

          <Glass strong pad={16} className="rep-card">
            <div className="rep-head"><h2 className="card-h">{monthName(mk)}{mk === today.slice(0, 7) ? ' so far' : ''} vs your normal <InfoTip text="Each spending category this month against its own average of the 3 months before. The tick is your normal; red means above it." /></h2></div>
            {normal.length === 0 ? <p className="small muted" style={{ margin: 0 }}>Not enough months yet to compare.</p> : (
              <div className="rep-normal">
                {normal.map((r) => (
                  <Link key={r.categoryId} className="rep-normal-row" to={`/transactions?month=${mk}&cat=${r.categoryId}`}>
                    <span className="nm">{l.category.get(r.categoryId)?.name ?? 'No category'}</span>
                    <span className="track" aria-hidden>
                      <span className={`fill ${r.delta > 0 ? 'over' : ''}`} style={{ width: `${(r.now / maxNormal) * 100}%` }} />
                      {r.avg > 0 && <span className="tick" style={{ left: `${(r.avg / maxNormal) * 100}%` }} />}
                    </span>
                    <b className="money">{crc(r.now)}</b>
                    <span className="small" style={{ color: r.delta > 0 ? 'var(--expense)' : 'var(--income)', textAlign: 'right' }}>{r.avg ? `${r.delta > 0 ? '+' : '−'}${short(Math.abs(r.delta))}` : 'new'}</span>
                  </Link>
                ))}
              </div>
            )}
          </Glass>
        </div>

        <div className="rep-col scroll-box" tabIndex={0} aria-label="The year and your habits">
          <Glass strong pad={16} className="rep-card">
            <div className="rep-head"><h2 className="card-h">{mk.slice(0, 4)} so far <InfoTip text={`January to ${MS[Number(mk.slice(5)) - 1]}${ytd.lastYear ? ', compared with the same months last year' : ''}.`} /></h2></div>
            <div className="rep-ytd">
              <Ytd label="Earned" v={ytd.now.income} last={ytd.lastYear?.income} good="up" tone="var(--income)" />
              <Ytd label="Living costs" v={ytd.now.living} last={ytd.lastYear?.living} good="down" tone="var(--expense)" />
              <Ytd label="Saved" v={ytd.now.saved} last={ytd.lastYear?.saved} good="up" tone="var(--savings)" note={`${Math.round(ytd.now.savingsRate * 100)}% of income`} />
              <Ytd label="Old debt paid" v={ytd.now.oldDebt} last={ytd.lastYear?.oldDebt} good="up" tone="var(--debt)" />
              <Ytd label="Interest & fees" v={ytd.now.interest} last={ytd.lastYear?.interest} good="down" tone="var(--expense)" note={hours(ytd.now.interest) >= 1 ? `≈ ${Math.round(hours(ytd.now.interest))} h of work` : undefined} />
              {ytd.now.herNet !== 0 && <Ytd label={ytd.now.herNet > 0 ? 'Paid back to her' : 'Borrowed from her'} v={Math.abs(ytd.now.herNet)} good="up" tone="var(--debt)" />}
            </div>
          </Glass>

          <Glass strong pad={16} className="rep-card">
            <div className="rep-head"><h2 className="card-h">Where it goes most <InfoTip text={`Your living costs grouped by description, ${monthName(shiftMonth(mk, -2))} to ${monthName(mk)}. The hours are how long you work to pay for it.`} /></h2><span className="small faint">last 3 months</span></div>
            {places.length === 0 ? <p className="small muted" style={{ margin: 0 }}>Add descriptions to your purchases to see this.</p> : (
              <div className="rep-places">
                {places.map((p) => (
                  <Link key={p.name} className="rep-place" to={`/transactions?q=${encodeURIComponent(p.name)}`}>
                    <span className="nm"><b>{p.name}</b><span className="small faint">{p.count}× · avg {crc(p.avg)}{hours(p.total) >= 1 ? ` · ≈ ${hours(p.total).toFixed(0)} h of work` : ''}</span></span>
                    <b className="money">{crc(p.total)}</b>
                    <span className="small faint" style={{ width: 40, textAlign: 'right' }}>{Math.round((p.total / placesTotal) * 100)}%</span>
                  </Link>
                ))}
              </div>
            )}
          </Glass>

          <Glass strong pad={16} className="rep-card">
            <div className="rep-head"><h2 className="card-h">When you spend <InfoTip text="Living costs by day of the week and by half of the month, over the last 3 months. Movements with no real day (imported month totals) are left out." /></h2></div>
            {habits.count < 5 ? <p className="small muted" style={{ margin: 0 }}>Log a few more purchases with their real date to see your pattern.</p> : <>
              <div className="rep-week">
                {habits.weekday.map((v, i) => (
                  <span key={i} className={`rep-day ${i === topDay ? 'top' : ''}`} title={`${DAY_FULL[i]}: ${crc(v)}`}>
                    <span className="col"><span style={{ height: `${(v / maxDay) * 100}%` }} /></span><em>{DAYS[i]}</em>
                  </span>
                ))}
              </div>
              <p className="small" style={{ margin: 0 }}>You spend the most on <b>{DAY_FULL[topDay]}</b> ({Math.round((habits.weekday[topDay]! / habits.total) * 100)}% of the total).</p>
              <div className="rep-halves" role="img" aria-label={`${Math.round(firstShare * 100)}% in days 1 to 15`}>
                <span style={{ width: `${Math.max(8, Math.min(92, firstShare * 100))}%` }}>1–15 · {Math.round(firstShare * 100)}%</span>
                <span>16–end · {Math.round((1 - firstShare) * 100)}%</span>
              </div>
              <p className="small muted" style={{ margin: 0 }}>{firstShare > 0.6 ? 'Most of it goes in the first half of the month: the second half is tighter.' : firstShare < 0.4 ? 'Most of it goes in the second half of the month.' : 'Spread evenly over the month.'}</p>
            </>}
          </Glass>
        </div>
      </div>
      {toast && <Toast message={toast} onDone={() => setToast('')} />}
    </div>
  );
}

function Ytd({ label, v, last, good, tone, note }: { label: string; v: number; last?: number; good: 'up' | 'down'; tone: string; note?: string }) {
  const d = last === undefined ? null : v - last;
  const better = d === null ? null : good === 'up' ? d > 0 : d < 0;
  return (
    <div className="rep-ytd-item">
      <span className="stat-label">{label}</span>
      <b className="money" style={{ color: tone }}>{crc(v)}</b>
      {note && <span className="small faint">{note}</span>}
      {d !== null && Math.abs(d) >= 100 && <span className="small" style={{ color: better ? 'var(--income)' : 'var(--expense)' }}>{d > 0 ? '▲' : '▼'} {short(Math.abs(d))} vs last year</span>}
    </div>
  );
}
