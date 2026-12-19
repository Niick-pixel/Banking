/**
 * Cash flow (v0.39): where the money came from and where it went, as a Sankey, plus income vs living
 * costs month by month with the savings rate. Both come from the same month totals as Home, so the
 * numbers agree everywhere. Click a box to open the movements behind it.
 */
import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Sankey, Tooltip, XAxis, YAxis } from 'recharts';
import { Glass } from '../../design/components';
import { InfoTip } from '../../design/components/InfoTip';
import { cashFlowSankey, csvMoney, monthsBetween, previousRange, shiftMk, sumFlows, type FlowItem } from '../../domain/reportQuery';
import { crc, Empty, mLabel, pct, rangeText, ReportHeader, short, Stat, trimLead, useNarrow, usePalette, useReport } from './kit';

export default function CashFlow() {
  const rep = useReport('this-month');
  const { l, range, entries, labels } = rep;
  const nav = useNavigate();
  const pal = usePalette();
  const narrow = useNarrow();
  const total = useMemo(() => sumFlows(l.flows, range), [l.flows, range]);
  const prev = useMemo(() => sumFlows(l.flows, previousRange(range)), [l.flows, range]);
  const cf = useMemo(() => cashFlowSankey(total, entries, range, labels), [total, entries, range, labels]);
  // The trend shows at least 6 months, ending where the range ends.
  const trendMonths = useMemo(() => { const m = monthsBetween(range.from, range.to); return m.length >= 3 ? m.slice(-24) : monthsBetween(shiftMk(range.to, -5), range.to); }, [range]);
  const trend = trimLead(trendMonths.map((mk) => {
    const f = l.flows.get(mk);
    const income = f?.income ?? 0, living = f?.expenses ?? 0, saved = f?.saved ?? 0;
    return { mk, label: mLabel(mk), income: income / 100, living: living / 100, saved: Math.max(0, saved) / 100, rate: income > 0 ? Math.round((saved / income) * 100) : null };
  }), (t) => !t.income && !t.living);
  const single = range.from === range.to;
  const tone = (t: FlowItem['tone']) => ({ income: pal.income, living: pal.expense, saved: pal.savings, debt: pal.debt, free: pal.accent, other: pal.faint }[t]);

  const nodes = [...cf.ins, { key: 'mid', label: 'Money in', value: cf.total, tone: 'other' as const }, ...cf.outs];
  const mid = cf.ins.length;
  const data = {
    nodes: nodes.map((n) => ({ name: n.label, key: n.key, tone: n.tone })),
    links: [...cf.ins.map((x, i) => ({ source: i, target: mid, value: x.value / 100 })), ...cf.outs.map((x, i) => ({ source: mid, target: mid + 1 + i, value: x.value / 100 }))],
  };

  function open(key: string) {
    const m = single ? `&month=${range.from}` : '';
    if (key.startsWith('in:') && key !== 'in:-') nav(`/transactions?cat=${key.slice(3)}${m}`);
    else if (key.startsWith('grp:') && key !== 'grp:-') nav(`/transactions?group=${encodeURIComponent(key.slice(4))}${m}`);
    else if (key === 'saved') nav('/funds');
    else if (key === 'debt' || key === 'borrowed') nav('/debts');
    else if (key === 'lent') nav('/debts');
  }

  const delta = (now: number, before: number, good: 'up' | 'down') => {
    if (!before && !now) return null;
    const d = now - before; if (Math.abs(d) < 100) return null;
    const better = good === 'up' ? d > 0 : d < 0;
    return <span style={{ color: better ? 'var(--income)' : 'var(--expense)' }}>{d > 0 ? '▲' : '▼'} {short(Math.abs(d))} vs period before</span>;
  };

  const csv = () => [
    ['Period', rangeText(range)], [],
    ['Side', 'Item', 'Amount (CRC)'],
    ...cf.ins.map((x) => ['In', x.label, csvMoney(x.value)]),
    ...cf.outs.map((x) => ['Out', x.label, csvMoney(x.value)]),
    [], ['Month', 'Income', 'Living costs', 'Saved', 'Savings rate %'],
    ...trend.map((t) => [t.mk, (t.income).toFixed(2), (t.living).toFixed(2), (t.saved).toFixed(2), t.rate ?? '']),
  ];

  return (
    <div className="fit">
      <ReportHeader title="Cash flow" sub={<>Where the money came from and where it went · {rangeText(range)}</>} rep={rep} csv={csv} />
      <div className="scroll-box fill print-area" tabIndex={0} aria-label="Cash flow report">
        <div className="rq-page">
          <Glass strong pad={16} className="rq-stats">
            <Stat label="Income" value={crc(cf.income)} tone="var(--income)" note={delta(cf.income, prev.income, 'up')} />
            <Stat label="Living costs" value={crc(cf.living)} tone="var(--expense)" note={delta(cf.living, prev.expenses, 'down')} />
            <Stat label="Earned − spent" value={crc(cf.income - cf.living)} note="before saving and debt" />
            <Stat label="Saved" value={crc(cf.saved)} tone="var(--savings)" note={cf.income > 0 ? `${pct(cf.savingsRate)} of income` : undefined} />
            <Stat label="Left over" value={crc(cf.free)} tone={cf.free < 0 ? 'var(--expense)' : undefined} note={delta(cf.free, prev.freeCash, 'up')} />
          </Glass>

          <Glass strong pad={16} className="rep-card">
            <div className="rep-head"><h2 className="card-h">Where it went <InfoTip text="Left: where money came from. Right: where it went. Both sides always add up to the same total. Living costs are grouped (Fixed, Living, Discretionary, Debt Service); saving, paying debt and lending are money moving, not spending. If you spent more than came in, the gap shows on the left as 'From your balance'. Click a box to see its movements." /></h2>
              <span className="small faint">{crc(cf.total)} moved</span></div>
            {cf.total <= 0 ? <Empty>Nothing logged in {rangeText(range)} yet.</Empty> : narrow ? (
              <div className="rq-flow-list">
                {([['Came in', cf.ins], ['Went to', cf.outs]] as const).map(([title, items]) => (
                  <div key={title}>
                    <div className="stat-label">{title}</div>
                    {items.map((x) => (
                      <button key={x.key} type="button" className="rq-row rq-flow-row" onClick={() => open(x.key)}>
                        <span className="sw" style={{ background: tone(x.tone) }} aria-hidden />
                        <span className="nm">{x.label}<span className="track" aria-hidden><i style={{ width: `${(x.value / cf.total) * 100}%`, background: tone(x.tone) }} /></span></span>
                        <b className="money">{crc(x.value)}</b>
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            ) : (
              <div className="rq-sankey" role="img" aria-label={`Money in: ${cf.ins.map((x) => `${x.label} ${crc(x.value)}`).join(', ')}. Money out: ${cf.outs.map((x) => `${x.label} ${crc(x.value)}`).join(', ')}.`}>
                <ResponsiveContainer width="100%" height={Math.max(300, 34 * Math.max(cf.ins.length, cf.outs.length) + 60)}>
                  <Sankey data={data} nodePadding={18} nodeWidth={12} iterations={0} margin={{ top: 10, right: 150, bottom: 10, left: 150 }}
                    node={(p: NodeProps) => <SankeyNode {...p} color={tone(nodes[p.index]!.tone)} total={cf.total} mid={mid} onOpen={open} />}
                    link={(p: LinkProps) => <SankeyLink {...p} color={tone(p.payload.target.tone as FlowItem['tone'])} />}>
                    <Tooltip formatter={(v: number) => crc(v * 100)} />
                  </Sankey>
                </ResponsiveContainer>
              </div>
            )}
          </Glass>

          <Glass strong pad={16} className="rep-card">
            <div className="rep-head"><h2 className="card-h">Income vs living costs <InfoTip text="Bars: what came in and what you consumed each month. Line: the share of income you saved (right axis)." /></h2>
              <span className="small faint">{trend.length} months</span></div>
            <div style={{ height: 280 }}>
              <ResponsiveContainer>
                <ComposedChart data={trend} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                  onClick={(e) => { const mk = (e?.activePayload?.[0]?.payload as { mk?: string } | undefined)?.mk; if (mk) nav(`/transactions?month=${mk}`); }}>
                  <CartesianGrid stroke={pal.grid} vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: pal.axis, fontSize: 12 }} axisLine={false} tickLine={false} />
                  <YAxis yAxisId="m" tick={{ fill: pal.axis, fontSize: 12 }} axisLine={false} tickLine={false} width={52} tickFormatter={(v: number) => short(v * 100)} />
                  <YAxis yAxisId="r" orientation="right" tick={{ fill: pal.axis, fontSize: 12 }} axisLine={false} tickLine={false} width={40} tickFormatter={(v: number) => `${v}%`} />
                  <Tooltip formatter={(v: number, name: string) => (name === 'Savings rate' ? `${v}%` : crc(v * 100))} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar yAxisId="m" dataKey="income" name="Income" fill={pal.income} radius={[4, 4, 0, 0]} cursor="pointer" />
                  <Bar yAxisId="m" dataKey="living" name="Living costs" fill={pal.expense} radius={[4, 4, 0, 0]} cursor="pointer" />
                  <Line yAxisId="r" dataKey="rate" name="Savings rate" stroke={pal.savings} strokeWidth={2} dot={{ r: 3 }} connectNulls />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <p className="small muted" style={{ margin: 0 }}>Click a month to open its movements.</p>
          </Glass>
        </div>
      </div>
    </div>
  );
}

interface NodeProps { x: number; y: number; width: number; height: number; index: number; payload: { name: string; value: number; key: string } }
interface LinkProps { sourceX: number; targetX: number; sourceY: number; targetY: number; sourceControlX: number; targetControlX: number; linkWidth: number; payload: { target: { tone: string } } }

function SankeyNode({ x, y, width, height, index, payload, color, total, mid, onOpen }: NodeProps & { color: string; total: number; mid: number; onOpen: (key: string) => void }) {
  const isMid = index === mid;
  const left = index < mid;
  const share = total > 0 ? Math.round(((payload.value * 100) / total) * 100) : 0;
  const clickable = !isMid && payload.key !== 'free' && payload.key !== 'stock';
  return (
    <g key={`n${index}`} onClick={clickable ? () => onOpen(payload.key) : undefined} style={{ cursor: clickable ? 'pointer' : 'default' }}>
      <rect x={x} y={y} width={width} height={Math.max(2, height)} rx={3} fill={color} />
      {!isMid && (
        <text x={left ? x - 8 : x + width + 8} y={y + height / 2} textAnchor={left ? 'end' : 'start'} dominantBaseline="middle" className="rq-sk-label">
          <tspan fontWeight={650}>{payload.name}</tspan>
          <tspan x={left ? x - 8 : x + width + 8} dy="1.2em" className="rq-sk-sub">{short(payload.value * 100)} · {share}%</tspan>
        </text>
      )}
    </g>
  );
}

function SankeyLink({ sourceX, targetX, sourceY, targetY, sourceControlX, targetControlX, linkWidth, color }: LinkProps & { color: string }) {
  return (
    <path d={`M${sourceX},${sourceY} C${sourceControlX},${sourceY} ${targetControlX},${targetY} ${targetX},${targetY}`}
      fill="none" stroke={color} strokeOpacity={0.28} strokeWidth={Math.max(1, linkWidth)} />
  );
}
