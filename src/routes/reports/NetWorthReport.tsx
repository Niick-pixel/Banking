/**
 * Net worth over time (v0.39): the line, or stacked by account (what you own above zero, what you owe
 * below), and why it moved each month: what you earned minus what you spent, against everything else
 * (corrections, statement differences, dollar rates). Saving and paying debt move money between your
 * own books, so they don't change net worth.
 */
import { useMemo, useState } from 'react';
import { Area, AreaChart, CartesianGrid, Legend, Line, ComposedChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Glass, Segmented } from '../../design/components';
import { InfoTip } from '../../design/components/InfoTip';
import { netWorthSeries } from '../../domain/networth';
import { csvMoney } from '../../domain/reportQuery';
import { crc, Empty, mLabel, rangeText, ReportHeader, short, Stat, usePalette, useReport } from './kit';

interface Row { mk: string; assets: number; owed: number; net: number; change?: number; earned: number; other?: number; byAccount: Map<string, number> }

export default function NetWorthReport() {
  const rep = useReport('last-12');
  const { l, range, today } = rep;
  const pal = usePalette();
  const [view, setView] = useState<'trend' | 'stacked'>('trend');

  const rows = useMemo<Row[]>(() => {
    const inp = { accounts: l.accounts, snapshots: l.snapshots, transactions: l.transactions, debts: l.debts, installments: l.installments, toCRC: l.toCRC };
    const out: Row[] = [];
    const y0 = Number(range.from.slice(0, 4)) - 1, y1 = Number(range.to.slice(0, 4));
    for (let y = y0; y <= y1; y++) {
      for (const b of netWorthSeries(inp, y, today)) {
        if (b.month > range.to) continue;
        const byAccount = new Map<string, number>();
        let assets = 0, cards = 0;
        for (const a of b.accounts) {
          const acc = l.account.get(a.accountId);
          const v = acc ? l.toCRC(a.balance, acc.currency) : a.balance;
          if (acc?.type === 'credit_card') cards += -v;
          else { assets += v; byAccount.set(a.accountId, v); }
        }
        const debts = b.debts.reduce((s, d) => { const debt = l.debts.find((x) => x.id === d.debtId); return s + (debt ? l.toCRC(d.balance, debt.currency) : d.balance); }, 0);
        const owed = debts + Math.max(0, cards) + b.tasaCeroPending;
        out.push({ mk: b.month, assets, owed, net: assets - owed, earned: l.flows.get(b.month)?.net ?? 0, byAccount });
      }
    }
    out.sort((a, b) => a.mk.localeCompare(b.mk));
    for (let i = 1; i < out.length; i++) { const r = out[i]!; r.change = r.net - out[i - 1]!.net; r.other = r.change - r.earned; }
    return out.filter((r) => r.mk >= range.from);
  }, [l, range, today]);

  const accountIds = useMemo(() => {
    const tot = new Map<string, number>();
    for (const r of rows) for (const [id, v] of r.byAccount) tot.set(id, Math.max(tot.get(id) ?? 0, Math.abs(v)));
    return [...tot.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([id]) => id);
  }, [rows]);
  const shown = accountIds.slice(0, 6), rest = accountIds.slice(6);
  const data = rows.map((r) => {
    const d: Record<string, number | string> = { mk: r.mk, label: mLabel(r.mk), net: r.net / 100, assets: r.assets / 100, owed: -r.owed / 100 };
    for (const id of shown) d[id] = (r.byAccount.get(id) ?? 0) / 100;
    if (rest.length) d.__rest = rest.reduce((s, id) => s + (r.byAccount.get(id) ?? 0), 0) / 100;
    return d;
  });
  const last = rows.at(-1), first = rows[0];
  const span = last && first && rows.length > 1 ? last.net - first.net : 0;
  const earnedSum = rows.slice(1).reduce((s, r) => s + r.earned, 0);
  const otherSum = rows.slice(1).reduce((s, r) => s + (r.other ?? 0), 0);

  const csv = () => [
    ['Period', rangeText(range)], ['Amounts in colones at today\'s rate'], [],
    ['Month', 'Own', 'Owe', 'Net worth', 'Change', 'Earned − spent', 'Other changes', ...accountIds.map((id) => l.account.get(id)?.name ?? id)],
    ...rows.map((r) => [r.mk, csvMoney(r.assets), csvMoney(r.owed), csvMoney(r.net), r.change === undefined ? '' : csvMoney(r.change), csvMoney(r.earned), r.other === undefined ? '' : csvMoney(r.other), ...accountIds.map((id) => csvMoney(r.byAccount.get(id) ?? 0))]),
  ];

  const axis = { tick: { fill: pal.axis, fontSize: 12 }, axisLine: false, tickLine: false } as const;
  return (
    <div className="fit">
      <ReportHeader title="Net worth" sub={<>What you own minus what you owe, and why it moved · {rangeText(range)}</>} rep={rep} csv={csv}
        extra={<Segmented label="Chart" value={view} onChange={setView} options={[{ value: 'trend', label: 'Trend' }, { value: 'stacked', label: 'By account' }]} />} />
      <div className="scroll-box fill print-area" tabIndex={0} aria-label="Net worth report">
        <div className="rq-page">
          {!last ? <Glass strong pad={16}><Empty>No accounts with history in {rangeText(range)}.</Empty></Glass> : <>
            <Glass strong pad={16} className="rq-stats">
              <Stat label={`Net worth · ${mLabel(last.mk)}`} value={crc(last.net)} tone={last.net < 0 ? 'var(--expense)' : undefined} />
              <Stat label="You own" value={crc(last.assets)} tone="var(--income)" />
              <Stat label="You owe" value={crc(last.owed)} tone="var(--debt)" note="debts, cards, Tasa Cero" />
              {rows.length > 1 && <Stat label="Change in the period" value={`${span >= 0 ? '+' : '−'}${crc(Math.abs(span))}`} tone={span >= 0 ? 'var(--income)' : 'var(--expense)'}
                note={<>earned − spent {short(earnedSum)} · other {short(otherSum)}</>} />}
            </Glass>

            <Glass strong pad={16} className="rep-card">
              <div className="rep-head"><h2 className="card-h">{view === 'trend' ? 'Net worth by month' : 'By account'} <InfoTip text={view === 'trend' ? 'The line is net worth at each month end; the shaded areas are what you own (above zero) and what you owe (below). Past months use the statement balance you entered when there is one.' : 'Each account at month end, stacked above zero; everything you owe stacked below. Dollar accounts are shown in colones at today\'s rate.'} /></h2></div>
              <div style={{ height: 300 }}>
                <ResponsiveContainer>
                  {view === 'trend' ? (
                    <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} stackOffset="sign">
                      <CartesianGrid stroke={pal.grid} vertical={false} />
                      <XAxis dataKey="label" {...axis} />
                      <YAxis {...axis} width={56} tickFormatter={(v: number) => short(v * 100)} />
                      <Tooltip formatter={(v: number) => crc(v * 100)} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <ReferenceLine y={0} stroke={pal.axis} />
                      <Area dataKey="assets" name="Own" fill={pal.income} fillOpacity={0.18} stroke="none" />
                      <Area dataKey="owed" name="Owe" fill={pal.debt} fillOpacity={0.22} stroke="none" />
                      <Line dataKey="net" name="Net worth" stroke={pal.accent} strokeWidth={2.5} dot={{ r: 3 }} />
                    </ComposedChart>
                  ) : (
                    <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} stackOffset="sign">
                      <CartesianGrid stroke={pal.grid} vertical={false} />
                      <XAxis dataKey="label" {...axis} />
                      <YAxis {...axis} width={56} tickFormatter={(v: number) => short(v * 100)} />
                      <Tooltip formatter={(v: number) => crc(v * 100)} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <ReferenceLine y={0} stroke={pal.axis} />
                      {shown.map((id, i) => <Area key={id} dataKey={id} name={l.account.get(id)?.name ?? id} stackId="a" fill={pal.series[i % pal.series.length]} stroke={pal.series[i % pal.series.length]} fillOpacity={0.55} />)}
                      {rest.length > 0 && <Area dataKey="__rest" name={`${rest.length} more`} stackId="a" fill={pal.faint} stroke={pal.faint} fillOpacity={0.4} />}
                      <Area dataKey="owed" name="Owe" stackId="a" fill={pal.debt} stroke={pal.debt} fillOpacity={0.5} />
                    </AreaChart>
                  )}
                </ResponsiveContainer>
              </div>
            </Glass>

            <Glass strong pad={16} className="rep-card">
              <div className="rep-head"><h2 className="card-h">Why it moved <InfoTip text="Each month's change split in two. Earned − spent: income minus living costs, the part you control. Other: everything else that changed a balance (corrections from check-ins, statement balances, dollar rates, opening balances). Saving and paying debt don't change net worth: they move money between your own books." /></h2></div>
              <div className="rq-table-wrap">
                <table className="rq-table">
                  <thead><tr><th>Month</th><th className="r">Own</th><th className="r">Owe</th><th className="r">Net worth</th><th className="r">Change</th><th className="r">Earned − spent</th><th className="r">Other</th></tr></thead>
                  <tbody>{[...rows].reverse().map((r) => (
                    <tr key={r.mk}>
                      <td>{mLabel(r.mk)}</td><td className="r money">{crc(r.assets)}</td><td className="r money">{crc(r.owed)}</td><td className="r money"><b>{crc(r.net)}</b></td>
                      <td className="r money" style={{ color: r.change === undefined ? undefined : r.change >= 0 ? 'var(--income)' : 'var(--expense)' }}>{r.change === undefined ? '—' : `${r.change >= 0 ? '+' : '−'}${short(Math.abs(r.change))}`}</td>
                      <td className="r money">{short(r.earned)}</td><td className="r money faint">{r.other === undefined ? '—' : short(r.other)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </Glass>
          </>}
        </div>
      </div>
    </div>
  );
}
