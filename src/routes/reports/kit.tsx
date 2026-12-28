/**
 * Shared parts of the report pages (v0.39): one date range for all of them (remembered), the rows the
 * reports engine queries, colours resolved for charts, and the export buttons (CSV and Print → PDF).
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLedger } from '../../app/data';
import { usePersisted } from '../../app/persist';
import { useCssVar } from '../../app/theme';
import { GlassBtn } from '../../design/liquid';
import { PageHeader, Toast } from '../../ui/Sheet';
import { saveFile } from '../../export/download';
import { entriesOf, RANGE_LABEL, resolveRange, toCsv, type Labels, type MonthRange, type RangePreset } from '../../domain/reportQuery';
import { formatMoney, priv } from '../../lib/money';
import { todayISO } from '../../lib/dates';

export const crc = (n: number) => formatMoney(Math.round(n), 'CRC', { decimals: 0 });
export const short = (n: number) => {
  const c = Math.abs(n) / 100;
  return priv(`${n < 0 ? '−' : ''}₡${c >= 1e6 ? `${(c / 1e6).toFixed(1)}M` : c >= 1000 ? `${Math.round(c / 1000)}k` : Math.round(c)}`);
};
export const pct = (x: number) => `${Math.round(x * 100)}%`;
const MS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const mLabel = (mk: string) => `${MS[Number(mk.slice(5)) - 1]} ${mk.slice(2, 4)}`;
export const mLong = (mk: string) => `${MS[Number(mk.slice(5)) - 1]} ${mk.slice(0, 4)}`;
export const rangeText = (r: MonthRange) => (r.from === r.to ? mLong(r.from) : `${mLong(r.from)} – ${mLong(r.to)}`);

const PRESETS: RangePreset[] = ['this-month', 'last-month', 'last-3', 'last-6', 'last-12', 'ytd', 'last-year', 'all', 'custom'];

/** The rows, labels and range every report page shares. */
export function useReport(defaultPreset: RangePreset = 'last-6') {
  const l = useLedger();
  const today = todayISO();
  const [preset, setPreset] = usePersisted<RangePreset>('report.range', defaultPreset);
  const [custom, setCustom] = usePersisted<MonthRange>('report.custom', { from: today.slice(0, 7), to: today.slice(0, 7) });
  const entries = useMemo(() => entriesOf(l.transactions, l.flowCtx), [l.transactions, l.flowCtx]);
  const first = useMemo(() => entries.reduce((m, e) => (e.month < m ? e.month : m), today.slice(0, 7)), [entries, today]);
  const range = resolveRange(preset, today, first, custom);
  const labels: Labels = useMemo(() => ({
    category: (id) => { const c = l.category.get(id); return c ? { name: c.name, group: c.group } : undefined; },
    account: (id) => l.account.get(id),
  }), [l.category, l.account]);
  return { l, today, entries, labels, range, first, preset, setPreset, custom, setCustom };
}

export function RangePicker({ preset, setPreset, custom, setCustom, today }: Pick<ReturnType<typeof useReport>, 'preset' | 'setPreset' | 'custom' | 'setCustom' | 'today'>) {
  const max = today.slice(0, 7);
  return (
    <span className="rq-range no-print">
      <select className="input" aria-label="Period" value={preset} onChange={(e) => setPreset(e.target.value as RangePreset)}>
        {PRESETS.map((p) => <option key={p} value={p}>{RANGE_LABEL[p]}</option>)}
      </select>
      {preset === 'custom' && <>
        <input className="input" type="month" aria-label="From month" max={max} value={custom.from} onChange={(e) => e.target.value && setCustom({ from: e.target.value, to: custom.to < e.target.value ? e.target.value : custom.to })} />
        <input className="input" type="month" aria-label="To month" max={max} value={custom.to} onChange={(e) => e.target.value && setCustom({ from: custom.from > e.target.value ? e.target.value : custom.from, to: e.target.value })} />
      </>}
    </span>
  );
}

/** Page header with the range picker and CSV / Print buttons. `csv` builds the rows when clicked. */
export function ReportHeader({ title, sub, rep, csv, extra }: { title: string; sub: ReactNode; rep: ReturnType<typeof useReport>; csv: () => (string | number)[][]; extra?: ReactNode }) {
  const [toast, setToast] = useState('');
  async function exportCsv() {
    try { setToast(`Saved ${await saveFile(`Northstar_${title.replace(/\s+/g, '')}_${rep.range.from}_${rep.range.to}.csv`, toCsv(csv()), 'text/csv')}`); }
    catch (e) { setToast(`Export failed: ${e instanceof Error ? e.message : e}`); }
  }
  return (
    <>
      <PageHeader title={title} sub={sub}>
        {extra}
        <RangePicker {...rep} />
        <span className="no-print" style={{ display: 'flex', gap: 6 }}>
          <GlassBtn className="btn btn-sm" onClick={() => void exportCsv()}>CSV</GlassBtn>
          <GlassBtn className="btn btn-sm" onClick={() => window.print()}>Print / PDF</GlassBtn>
        </span>
      </PageHeader>
      {toast && <Toast message={toast} onDone={() => setToast('')} />}
    </>
  );
}

/** Chart colours resolved from the theme (recharts needs real colours, not var()). */
export function usePalette() {
  const v = useCssVar(['--chart-1', '--chart-2', '--chart-3', '--chart-4', '--chart-5', '--chart-mine', '--chart-hers', '--income', '--expense', '--savings', '--debt', '--chart-grid', '--chart-axis', '--text-faint']);
  const [c1, c2, c3, c4, c5, mine, hers, income, expense, savings, debt, grid, axis, faint] = v as [string, string, string, string, string, string, string, string, string, string, string, string, string, string];
  return { series: [c1, c4, c3, c5, c2, mine, hers, savings, debt], income, expense, savings, debt, grid, axis, faint, accent: c1 };
}

/** True on phone widths, where a wide chart becomes a list. */
export function useNarrow(px = 640) {
  const q = `(max-width: ${px}px)`;
  const [n, setN] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => { const m = window.matchMedia(q); const on = () => setN(m.matches); m.addEventListener('change', on); return () => m.removeEventListener('change', on); }, [q]);
  return n;
}

/** Drop the months before you started tracking (all zero at the start), keeping at least one. */
export function trimLead<T>(rows: T[], empty: (r: T) => boolean): T[] {
  let i = 0;
  while (i < rows.length - 1 && empty(rows[i]!)) i++;
  return rows.slice(i);
}

/** A stat for the summary strips. */
export function Stat({ label, value, tone, note }: { label: string; value: ReactNode; tone?: string; note?: ReactNode }) {
  return (
    <div className="rq-stat">
      <span className="stat-label">{label}</span>
      <b className="money" style={tone ? { color: tone } : undefined}>{value}</b>
      {note && <span className="small faint">{note}</span>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="small muted" style={{ margin: 0 }}>{children}</p>;
}
