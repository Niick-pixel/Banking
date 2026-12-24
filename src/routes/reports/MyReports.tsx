/**
 * My reports (v0.40): dashboards of report cards you arrange, and a builder for your own reports —
 * what to measure (living costs, income, net), how to split it (category, group, place, account,
 * month, weekday, tag), total or month by month, five chart types, filters, and a live or fixed period.
 * Everything is saved in synced preferences.
 */
import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Copy, Maximize2, Pencil, Plus, Trash2, X } from 'lucide-react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, LabelList, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { usePref } from '../../app/prefs';
import { Glass, Segmented } from '../../design/components';
import { GlassBtn } from '../../design/liquid';
import { PageHeader, Toast } from '../../ui/Sheet';
import { saveFile } from '../../export/download';
import { csvMoney, RANGE_LABEL, toCsv, WEEKDAYS, type Measure, type RangePreset, type Split } from '../../domain/reportQuery';
import { BUILTIN_REPORTS, DEFAULT_DASHBOARD, FIELD_LABEL, moveCard, newSpec, OP_LABEL, OPS_FOR, runSpec, type CardSize, type ChartKind, type Dashboard, type FilterField, type ReportSpec, type SpecResult } from '../../domain/savedReports';
import { crc, Empty, mLabel, rangeText, short, usePalette, useReport } from './kit';

const uid = () => Math.random().toString(36).slice(2, 10);
const MEASURES: { value: Measure; label: string }[] = [{ value: 'living', label: 'Living costs' }, { value: 'income', label: 'Income' }, { value: 'net', label: 'Earned − spent' }];
const SPLITS: { value: Split; label: string }[] = [
  { value: 'category', label: 'Category' }, { value: 'group', label: 'Group' }, { value: 'place', label: 'Place' }, { value: 'account', label: 'Account' },
  { value: 'month', label: 'Month' }, { value: 'weekday', label: 'Weekday' }, { value: 'tag', label: 'Tag' }, { value: 'none', label: 'Nothing (one total)' }];
const CHARTS: { value: ChartKind; label: string }[] = [{ value: 'bar', label: 'Bars' }, { value: 'line', label: 'Line' }, { value: 'area', label: 'Area' }, { value: 'donut', label: 'Donut' }, { value: 'table', label: 'Table' }];
const PRESETS: RangePreset[] = ['this-month', 'last-month', 'last-3', 'last-6', 'last-12', 'ytd', 'last-year', 'all', 'custom'];
const SIZE_NEXT: Record<CardSize, CardSize> = { s: 'm', m: 'l', l: 's' };
const SIZE_LABEL: Record<CardSize, string> = { s: 'Small', m: 'Medium', l: 'Wide' };

export default function MyReports() {
  const rep = useReport();
  const { entries, labels, today, first } = rep;
  const [saved, setSaved] = usePref('savedReports');
  const [boards, setBoards] = usePref('dashboards');
  const [boardId, setBoardId] = useState<string>('');
  const [editing, setEditing] = useState<ReportSpec | null>(null);
  const [toast, setToast] = useState('');
  const all = useMemo(() => [...BUILTIN_REPORTS, ...saved], [saved]);
  const byId = (id: string) => all.find((r) => r.id === id);
  const list = boards.length ? boards : [DEFAULT_DASHBOARD];
  const board = list.find((b) => b.id === boardId) ?? list[0]!;
  const run = (s: ReportSpec) => runSpec(entries, s, labels, today, first);

  const saveBoards = (next: Dashboard[]) => void setBoards(next);
  const updateBoard = (d: Dashboard) => saveBoards(list.map((b) => (b.id === d.id ? d : b)));

  function saveSpec(spec: ReportSpec, addTo: boolean) {
    const isNew = !saved.some((r) => r.id === spec.id);
    void setSaved(isNew ? [...saved, spec] : saved.map((r) => (r.id === spec.id ? spec : r)));
    if (addTo && !board.cards.some((c) => c.reportId === spec.id)) updateBoard({ ...board, cards: [...board.cards, { reportId: spec.id, size: spec.chart === 'donut' ? 's' : 'm' }] });
    setEditing(null);
    setToast(`Saved "${spec.name}"`);
  }
  function deleteSpec(id: string) {
    void setSaved(saved.filter((r) => r.id !== id));
    saveBoards(list.map((b) => ({ ...b, cards: b.cards.filter((c) => c.reportId !== id) })));
  }
  function newBoard() {
    const d: Dashboard = { id: `d:${uid()}`, name: `Dashboard ${list.length + 1}`, cards: [] };
    saveBoards([...list, d]); setBoardId(d.id);
  }

  if (editing) return <Builder spec={editing} rep={rep} onCancel={() => setEditing(null)} onSave={saveSpec} />;

  const notOnBoard = all.filter((r) => !board.cards.some((c) => c.reportId === r.id));
  return (
    <div className="fit">
      <PageHeader title="My reports" sub="Dashboards of reports you arrange, and reports you build yourself. Each card keeps its own period.">
        <span className="rq-range no-print">
          <GlassBtn className="btn btn-primary btn-sm" onClick={() => setEditing(newSpec(`r:${uid()}`))}><Plus size={14} aria-hidden /> New report</GlassBtn>
          <GlassBtn className="btn btn-sm" onClick={() => window.print()}>Print / PDF</GlassBtn>
        </span>
      </PageHeader>
      <div className="scroll-box fill print-area" tabIndex={0} aria-label="Dashboard">
        <div className="rq-page">
          <div className="rq-board-bar no-print">
            {list.length > 1 && <select className="input" aria-label="Dashboard" value={board.id} onChange={(e) => setBoardId(e.target.value)}>{list.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}
            <input className="input" aria-label="Dashboard name" value={board.name} onChange={(e) => updateBoard({ ...board, name: e.target.value })} />
            {notOnBoard.length > 0 && (
              <select className="input" aria-label="Add a report to this dashboard" value="" onChange={(e) => e.target.value && updateBoard({ ...board, cards: [...board.cards, { reportId: e.target.value, size: 'm' }] })}>
                <option value="">Add a report…</option>
                {notOnBoard.map((r) => <option key={r.id} value={r.id}>{r.name}{r.id.startsWith('b:') ? ' (built in)' : ''}</option>)}
              </select>
            )}
            <button className="btn btn-ghost btn-sm" onClick={newBoard}><Plus size={14} aria-hidden /> New dashboard</button>
            {list.length > 1 && <button className="btn btn-ghost btn-sm" onClick={() => { saveBoards(list.filter((b) => b.id !== board.id)); setBoardId(''); }}>Delete dashboard</button>}
          </div>
          {!board.cards.length ? <Glass strong pad={16}><Empty>This dashboard is empty. Add a report above, or build a new one.</Empty></Glass> : (
            <div className="rq-board">
              {board.cards.map((c, i) => {
                const spec = byId(c.reportId);
                if (!spec) return null;
                const builtin = spec.id.startsWith('b:');
                return (
                  <Glass key={`${c.reportId}-${i}`} strong pad={14} className={`rep-card rq-cardsz-${c.size}`}>
                    <div className="rep-head">
                      <h2 className="card-h">{spec.name}</h2>
                      <span className="rq-card-tools no-print">
                        <button className="icon-btn" title="Move earlier" aria-label="Move earlier" disabled={i === 0} onClick={() => updateBoard(moveCard(board, i, -1))}><ArrowUp size={14} /></button>
                        <button className="icon-btn" title="Move later" aria-label="Move later" disabled={i === board.cards.length - 1} onClick={() => updateBoard(moveCard(board, i, 1))}><ArrowDown size={14} /></button>
                        <button className="icon-btn" title={`Size: ${SIZE_LABEL[c.size]} (click to change)`} aria-label="Change size" onClick={() => updateBoard({ ...board, cards: board.cards.map((x, j) => (j === i ? { ...x, size: SIZE_NEXT[x.size] } : x)) })}><Maximize2 size={14} /></button>
                        <button className="icon-btn" title={builtin ? 'Copy and edit' : 'Edit'} aria-label={builtin ? 'Copy and edit' : 'Edit'} onClick={() => setEditing(builtin ? { ...spec, id: `r:${uid()}`, name: `${spec.name} (copy)` } : spec)}>{builtin ? <Copy size={14} /> : <Pencil size={14} />}</button>
                        <button className="icon-btn" title="Remove from dashboard" aria-label="Remove from dashboard" onClick={() => updateBoard({ ...board, cards: board.cards.filter((_, j) => j !== i) })}><X size={14} /></button>
                      </span>
                    </div>
                    <ReportView spec={spec} result={run(spec)} height={c.size === 's' ? 200 : 240} />
                  </Glass>
                );
              })}
            </div>
          )}
          {saved.length > 0 && (
            <Glass strong pad={16} className="rep-card no-print">
              <div className="rep-head"><h2 className="card-h">Reports you built</h2></div>
              <div className="rq-saved">
                {saved.map((r) => (
                  <div key={r.id} className="rq-saved-row">
                    <span className="nm"><b>{r.name}</b><span className="small faint">{MEASURES.find((m) => m.value === r.measure)?.label} by {SPLITS.find((s) => s.value === r.split)?.label.toLowerCase()} · {RANGE_LABEL[r.range.preset]}{r.filters.length ? ` · ${r.filters.length} filter${r.filters.length > 1 ? 's' : ''}` : ''}</span></span>
                    <button className="icon-btn" aria-label={`Edit ${r.name}`} title="Edit" onClick={() => setEditing(r)}><Pencil size={14} /></button>
                    <button className="icon-btn" aria-label={`Delete ${r.name}`} title="Delete" onClick={() => { if (window.confirm(`Delete the report “${r.name}”? It is also removed from any dashboard that shows it.`)) deleteSpec(r.id); }}><Trash2 size={14} /></button>
                  </div>
                ))}
              </div>
            </Glass>
          )}
        </div>
      </div>
      {toast && <Toast message={toast} onDone={() => setToast('')} />}
    </div>
  );
}

function Builder({ spec: initial, rep, onCancel, onSave }: { spec: ReportSpec; rep: ReturnType<typeof useReport>; onCancel: () => void; onSave: (s: ReportSpec, addToBoard: boolean) => void }) {
  const { entries, labels, today, first, l } = rep;
  const [s, setS] = useState<ReportSpec>(initial);
  const [add, setAdd] = useState(true);
  const [toast, setToast] = useState('');
  const set = <K extends keyof ReportSpec>(k: K, v: ReportSpec[K]) => setS((x) => ({ ...x, [k]: v }));
  const result = useMemo(() => runSpec(entries, s, labels, today, first), [entries, s, labels, today, first]);
  const max = today.slice(0, 7);
  const custom = s.range.custom ?? { from: max, to: max };
  const valueOptions = (f: FilterField): { value: string; label: string }[] | null => {
    if (f === 'category') return l.categories.filter((c) => !c.archived).map((c) => ({ value: c.id, label: c.name }));
    if (f === 'account') return l.accounts.filter((a) => !a.archived).map((a) => ({ value: a.id, label: a.name }));
    if (f === 'group') return [...new Set(l.categories.map((c) => c.group))].map((g) => ({ value: g, label: g }));
    if (f === 'tag') return [...new Set(l.transactions.flatMap((t) => t.tags))].sort().map((t) => ({ value: t, label: t }));
    return null;
  };
  async function exportCsv() {
    try { setToast(`Saved ${await saveFile(`Northstar_${s.name.replace(/\W+/g, '_')}.csv`, toCsv(specCsv(s, result)), 'text/csv')}`); }
    catch (e) { setToast(`Export failed: ${e instanceof Error ? e.message : e}`); }
  }

  return (
    <div className="fit">
      <PageHeader title={initial.name === 'New report' ? 'New report' : `Edit: ${initial.name}`} sub="Changes show live on the right. Save to keep it.">
        <span className="rq-range no-print">
          <GlassBtn className="btn btn-sm" onClick={() => void exportCsv()}>CSV</GlassBtn>
          <button className="btn btn-ghost btn-sm" onClick={onCancel}>Cancel</button>
          <GlassBtn className="btn btn-primary btn-sm" disabled={!s.name.trim()} onClick={() => onSave({ ...s, name: s.name.trim() }, add)}>Save report</GlassBtn>
        </span>
      </PageHeader>
      <div className="rq-builder fill">
        <Glass strong pad={16} className="scroll-box rq-controls" tabIndex={0} aria-label="Report settings">
          <label className="field"><span className="field-label">Name</span><input className="input" id="rb-name" value={s.name} onChange={(e) => set('name', e.target.value)} /></label>
          <div className="field"><span className="field-label">Measure</span><Segmented label="Measure" value={s.measure} onChange={(v) => set('measure', v)} options={MEASURES} /></div>
          <label className="field"><span className="field-label">Split by</span><select className="input" id="rb-split" value={s.split} onChange={(e) => set('split', e.target.value as Split)}>{SPLITS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
          <div className="field"><span className="field-label">Show</span><Segmented label="Mode" value={s.mode} onChange={(v) => set('mode', v)} options={[{ value: 'total', label: 'Totals' }, { value: 'time', label: 'Month by month' }]} /></div>
          <label className="field"><span className="field-label">Chart</span><select className="input" id="rb-chart" value={s.chart} onChange={(e) => set('chart', e.target.value as ChartKind)}>{CHARTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
          <label className="field"><span className="field-label">Period</span><select className="input" id="rb-range" value={s.range.preset} onChange={(e) => set('range', { ...s.range, preset: e.target.value as RangePreset })}>{PRESETS.map((p) => <option key={p} value={p}>{RANGE_LABEL[p]}{p !== 'custom' ? ' (moves with today)' : ''}</option>)}</select></label>
          {s.range.preset === 'custom' && (
            <div className="rq-two-in">
              <input className="input" type="month" aria-label="From month" max={max} value={custom.from} onChange={(e) => e.target.value && set('range', { preset: 'custom', custom: { from: e.target.value, to: custom.to < e.target.value ? e.target.value : custom.to } })} />
              <input className="input" type="month" aria-label="To month" max={max} value={custom.to} onChange={(e) => e.target.value && set('range', { preset: 'custom', custom: { from: custom.from > e.target.value ? e.target.value : custom.from, to: e.target.value } })} />
            </div>
          )}
          <label className="field"><span className="field-label">Rows before "Everything else"</span><select className="input" id="rb-top" value={s.top} onChange={(e) => set('top', Number(e.target.value))}>{[0, 3, 5, 8, 10, 15, 20].map((n) => <option key={n} value={n}>{n === 0 ? 'Show all' : n}</option>)}</select></label>
          <div className="rq-checks">
            <label><input type="checkbox" checked={s.legend} onChange={(e) => set('legend', e.target.checked)} /> Legend</label>
            <label><input type="checkbox" checked={s.labels} onChange={(e) => set('labels', e.target.checked)} /> Value labels</label>
          </div>
          <div className="field"><span className="field-label">Filters (all must match)</span>
            {s.filters.map((f, i) => {
              const opts = valueOptions(f.field);
              const upd = (patch: Partial<typeof f>) => set('filters', s.filters.map((x, j) => (j === i ? { ...x, ...patch } : x)));
              return (
                <div key={i} className="rq-filter">
                  <select className="input" aria-label="Filter field" value={f.field} onChange={(e) => { const field = e.target.value as FilterField; upd({ field, op: OPS_FOR[field][0]!, value: '' }); }}>{(Object.keys(FIELD_LABEL) as FilterField[]).map((k) => <option key={k} value={k}>{FIELD_LABEL[k]}</option>)}</select>
                  <select className="input" aria-label="Filter condition" value={f.op} onChange={(e) => upd({ op: e.target.value as typeof f.op })}>{OPS_FOR[f.field].map((o) => <option key={o} value={o}>{OP_LABEL[o]}</option>)}</select>
                  {opts ? <select className="input" aria-label="Filter value" value={f.value} onChange={(e) => upd({ value: e.target.value })}><option value="">Choose…</option>{opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                    : <input className="input" aria-label="Filter value" inputMode={f.field === 'amount' ? 'decimal' : undefined} placeholder={f.field === 'amount' ? '₡' : 'text'} value={f.value} onChange={(e) => upd({ value: e.target.value })} />}
                  <button className="icon-btn" aria-label="Remove filter" onClick={() => set('filters', s.filters.filter((_, j) => j !== i))}><X size={14} /></button>
                </div>
              );
            })}
            <button className="btn btn-ghost btn-sm" style={{ justifySelf: 'start' }} onClick={() => set('filters', [...s.filters, { field: 'category', op: 'is', value: '' }])}><Plus size={14} aria-hidden /> Add filter</button>
          </div>
          <label className="rq-checks"><input type="checkbox" checked={add} onChange={(e) => setAdd(e.target.checked)} /> Add to the current dashboard</label>
        </Glass>
        <Glass strong pad={16} className="rep-card scroll-box">
          <div className="rep-head"><h2 className="card-h">{s.name || 'Preview'}</h2><span className="small faint">{rangeText(result.range)} · {result.count} movements · {crc(result.total)}</span></div>
          <ReportView spec={s} result={result} height={360} />
        </Glass>
      </div>
      {toast && <Toast message={toast} onDone={() => setToast('')} />}
    </div>
  );
}

/** The rows of a report as CSV: totals, or one column per month. */
export function specCsv(spec: ReportSpec, r: SpecResult): (string | number)[][] {
  if (spec.mode === 'time') return [['', ...r.months], ...r.rows.map((x) => [x.label, ...r.months.map((m) => csvMoney(x.byMonth.get(m) ?? 0))])];
  return [['Name', 'Total (CRC)', 'Movements'], ...r.rows.map((x) => [labelOf(spec, x.label), csvMoney(x.total), x.count]), ['Total', csvMoney(r.total), r.count]];
}

const labelOf = (spec: ReportSpec, label: string) => (spec.split === 'month' && /^\d{4}-\d{2}$/.test(label) ? mLabel(label) : label);

/** Draws a report result as table, bars, line, area or donut. */
export function ReportView({ spec, result, height }: { spec: ReportSpec; result: SpecResult; height: number }) {
  const pal = usePalette();
  if (!result.rows.length) return <Empty>Nothing matches in {rangeText(result.range)}.</Empty>;
  const color = (i: number, key: string) => (key === '__rest' ? pal.faint : pal.series[i % pal.series.length]);
  const axis = { tick: { fill: pal.axis, fontSize: 11 }, axisLine: false, tickLine: false } as const;
  const money = (v: number) => crc(v * 100);

  if (spec.chart === 'table') {
    return (
      <div className="rq-table-wrap" style={{ maxHeight: height + 40, overflowY: 'auto' }}>
        <table className="rq-table">
          {spec.mode === 'time' ? <>
            <thead><tr><th /> {result.months.map((m) => <th key={m} className="r">{mLabel(m)}</th>)}<th className="r">Total</th></tr></thead>
            <tbody>{result.rows.map((r) => <tr key={r.key}><td>{r.label}</td>{result.months.map((m) => <td key={m} className="r money">{short(r.byMonth.get(m) ?? 0)}</td>)}<td className="r money"><b>{short(r.total)}</b></td></tr>)}</tbody>
          </> : <>
            <thead><tr><th>{SPLITS.find((x) => x.value === spec.split)?.label}</th><th className="r">Total</th><th className="r">Share</th><th className="r">Count</th></tr></thead>
            <tbody>{result.rows.map((r) => <tr key={r.key}><td>{labelOf(spec, r.label)}</td><td className="r money">{crc(r.total)}</td><td className="r">{result.total ? `${Math.round((r.total / result.total) * 100)}%` : ''}</td><td className="r">{r.count}</td></tr>)}
              <tr className="rq-total"><td><b>Total</b></td><td className="r money"><b>{crc(result.total)}</b></td><td /><td className="r">{result.count}</td></tr></tbody>
          </>}
        </table>
      </div>
    );
  }

  if (spec.chart === 'donut') {
    const slices = result.rows.filter((r) => r.total > 0);
    return (
      <div style={{ height }}>
        <ResponsiveContainer>
          <PieChart>
            <Pie data={slices.map((r) => ({ name: labelOf(spec, r.label), value: r.total / 100 }))} dataKey="value" innerRadius="55%" outerRadius="88%" paddingAngle={1} stroke="none" isAnimationActive={false} label={spec.labels ? (p: { value: number }) => short(p.value * 100) : false}>
              {slices.map((r, i) => <Cell key={r.key} fill={color(i, r.key)} />)}
            </Pie>
            <Tooltip formatter={money} />
            {spec.legend && <Legend wrapperStyle={{ fontSize: 11 }} />}
          </PieChart>
        </ResponsiveContainer>
      </div>
    );
  }

  // Bar / line / area: over time (months on x, a series per row) or totals (rows on x).
  const time = spec.mode === 'time';
  const data = time
    ? result.months.map((m) => { const d: Record<string, string | number> = { x: mLabel(m) }; for (const r of result.rows) d[r.key] = (r.byMonth.get(m) ?? 0) / 100; return d; })
    : result.rows.map((r) => ({ x: spec.split === 'weekday' ? WEEKDAYS[Number(r.key)]!.slice(0, 3) : labelOf(spec, r.label), v: r.total / 100, key: r.key }));
  const common = { data, margin: { top: 14, right: 20, left: 0, bottom: 0 } };
  const xa = <XAxis dataKey="x" {...axis} interval={0} angle={!time && data.length > 6 ? -30 : 0} textAnchor={!time && data.length > 6 ? 'end' : 'middle'} height={!time && data.length > 6 ? 60 : 30} />;
  const ya = <YAxis {...axis} width={50} tickFormatter={(v: number) => short(v * 100)} />;
  const grid = <CartesianGrid stroke={pal.grid} vertical={false} />;
  const lbl = spec.labels ? <LabelList position="top" formatter={(v: number) => short(v * 100)} style={{ fontSize: 10, fill: pal.axis }} /> : null;
  const leg = spec.legend && time ? <Legend wrapperStyle={{ fontSize: 11 }} /> : null;
  return (
    <div style={{ height }}>
      <ResponsiveContainer>
        {spec.chart === 'bar' ? (
          <BarChart {...common}>{grid}{xa}{ya}<Tooltip formatter={money} />{leg}
            {time ? result.rows.map((r, i) => <Bar key={r.key} dataKey={r.key} name={r.label} stackId="a" fill={color(i, r.key)} />)
              : <Bar dataKey="v" name={MEASURES.find((m) => m.value === spec.measure)?.label} radius={[4, 4, 0, 0]}>{result.rows.map((r, i) => <Cell key={r.key} fill={spec.measure === 'net' ? (r.total >= 0 ? pal.income : pal.expense) : color(i, r.key)} />)}{lbl}</Bar>}
          </BarChart>
        ) : spec.chart === 'line' ? (
          <LineChart {...common}>{grid}{xa}{ya}<Tooltip formatter={money} />{leg}
            {time ? result.rows.map((r, i) => <Line key={r.key} dataKey={r.key} name={r.label} stroke={color(i, r.key)} strokeWidth={2} dot={false} />)
              : <Line dataKey="v" name={MEASURES.find((m) => m.value === spec.measure)?.label} stroke={pal.accent} strokeWidth={2.5} dot={{ r: 3 }}>{lbl}</Line>}
          </LineChart>
        ) : (
          <AreaChart {...common}>{grid}{xa}{ya}<Tooltip formatter={money} />{leg}
            {time ? result.rows.map((r, i) => <Area key={r.key} dataKey={r.key} name={r.label} stackId="a" fill={color(i, r.key)} stroke={color(i, r.key)} fillOpacity={0.5} />)
              : <Area dataKey="v" name={MEASURES.find((m) => m.value === spec.measure)?.label} fill={pal.accent} stroke={pal.accent} fillOpacity={0.3}>{lbl}</Area>}
          </AreaChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}
