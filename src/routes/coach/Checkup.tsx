/**
 * Checkup (v0.42): a quarterly health check filled in from your own data. Ten pillars scored 0–10
 * against published thresholds, each with the next step. The quarter's score is saved once (and
 * refreshed while the quarter runs), so the trend shows whether things are getting better.
 */
import { useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useCoach } from '../../app/coach';
import { usePref } from '../../app/prefs';
import { Glass, Pill } from '../../design/components';
import { InfoTip } from '../../design/components/InfoTip';
import { PageHeader } from '../../ui/Sheet';
import { checkup, toRecord, type Pillar } from '../../coach/checkup';
import { todayISO } from '../../lib/dates';
import { Empty, Stat, usePalette } from '../reports/kit';

const tone = (s: number | null) => (s === null ? 'rgb(var(--shadow-rgb) / .35)' : s >= 7 ? 'rgb(var(--win))' : s >= 4 ? 'rgb(var(--amber))' : 'rgb(var(--loss))');
const grade = (t: number) => (t >= 80 ? 'Strong' : t >= 60 ? 'Steady' : t >= 40 ? 'Shaky' : 'Fragile');

export default function Checkup() {
  const { run } = useCoach();
  const pal = usePalette();
  const [records, setRecords] = usePref('checkups');
  const res = useMemo(() => (run ? checkup(run.ctx) : null), [run]);

  // One record per quarter: written the first time you open it, refreshed while the quarter runs.
  useEffect(() => {
    if (!res) return;
    const rec = toRecord(res, todayISO());
    const prev = records.find((r) => r.quarter === rec.quarter);
    if (prev && prev.total === rec.total && JSON.stringify(prev.pillars) === JSON.stringify(rec.pillars)) return;
    void setRecords([...records.filter((r) => r.quarter !== rec.quarter), rec].sort((a, b) => a.quarter.localeCompare(b.quarter)).slice(-20));
  }, [res]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!res) return <div className="fit"><PageHeader title="Checkup" /><Empty>Getting your numbers ready…</Empty></div>;
  const scored = res.pillars.filter((p) => p.score !== null);
  const weakest = [...scored].sort((a, b) => a.score! - b.score!).slice(0, 3);
  const prev = records.filter((r) => r.quarter < res.quarter).at(-1);
  const chart = records.map((r) => ({ q: r.quarter.replace('-', ' '), total: r.total }));

  return (
    <div className="fit">
      <PageHeader title="Checkup" sub={`Your ${res.quarter.replace('-', ' ')} money health check, from your own movements. Ten pillars, each with a clear bar to clear.`} />
      <div className="scroll-box fill" tabIndex={0} aria-label="Checkup">
        <div className="rq-page">
          <Glass strong pad={16} className="rep-card">
            <div className="rq-stats">
              <Stat label="Score" value={<>{res.total}<span className="faint" style={{ fontSize: '.6em' }}> / 100</span></>} tone={tone(res.total / 10)} note={grade(res.total)} />
              <Stat label="Since last quarter" value={prev ? `${res.total - prev.total >= 0 ? '+' : ''}${res.total - prev.total}` : '—'} tone={prev ? (res.total >= prev.total ? 'rgb(var(--win))' : 'rgb(var(--loss))') : undefined} note={prev ? `${prev.quarter.replace('-', ' ')}: ${prev.total}` : 'First checkup'} />
              <Stat label="Pillars scored" value={`${scored.length} of ${res.pillars.length}`} note="The rest need more data" />
              <Stat label="Work on first" value={weakest[0]?.label ?? '—'} note={weakest[0] ? `${weakest[0].score} / 10` : undefined} />
            </div>
          </Glass>

          <Glass strong pad={16} className="rep-card">
            <div className="rep-head"><h2 className="card-h">Pillars <InfoTip text="Each pillar scores 0 to 10 in a straight line between a weak and a strong value, shown under it. The total is the average of the pillars that have enough data, times 10." /></h2></div>
            <div className="ck-grid">
              {res.pillars.map((p) => <PillarCard key={p.id} p={p} weak={weakest.includes(p)} />)}
            </div>
          </Glass>

          <Glass strong pad={16} className="rep-card">
            <div className="rep-head"><h2 className="card-h">By quarter</h2></div>
            {chart.length < 2 ? <p className="small faint" style={{ margin: 0 }}>Each quarter's score is kept here. Come back next quarter to see the trend.</p> : (
              <div style={{ height: 220 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chart} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                    <CartesianGrid stroke={pal.grid} vertical={false} />
                    <XAxis dataKey="q" tick={{ fill: pal.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis domain={[0, 100]} tick={{ fill: pal.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                    <Tooltip />
                    <Line type="monotone" dataKey="total" name="Score" stroke={pal.accent} strokeWidth={2.5} dot={{ r: 4 }} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </Glass>
        </div>
      </div>
    </div>
  );
}

function PillarCard({ p, weak }: { p: Pillar; weak: boolean }) {
  return (
    <div className={`ck-pillar ${weak ? 'weak' : ''}`}>
      <div className="ck-top"><b>{p.label}</b><span className="ck-score" style={{ color: tone(p.score) }}>{p.score === null ? '—' : p.score}<span className="faint">/10</span></span></div>
      <span className="track"><i style={{ width: `${(p.score ?? 0) * 10}%`, background: tone(p.score) }} /></span>
      <div className="small">{p.value}</div>
      <div className="small faint">{p.threshold}</div>
      <div className="ck-foot"><span className="small faint" title={p.why}>{p.why}</span>{weak && <Pill tone="expense">focus</Pill>}<Link className="btn btn-ghost btn-sm" to={p.next.to}>{p.next.label} →</Link></div>
    </div>
  );
}
