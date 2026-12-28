import { usePrivacy } from '../app/Privacy';
import { setPrivate } from '../lib/money';
import { Fragment, useEffect, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import { openThemeStudio } from '../app/ThemeStudio';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import { Bell, Landmark, Coins, Compass, ArrowUp, ArrowDown, Database, DollarSign, HelpCircle, LayoutDashboard, Palette, PieChart, RefreshCw, Shield, type LucideIcon } from 'lucide-react';
import { Glass, Pill, Segmented } from '../design/components';
import { PageHeader } from '../ui/Sheet';
import { APP_VERSION, chooseFolder, leaveOneDrive, connectOneDrive, hasSavedFolderNeedingPermission, openDataFolder, reconnectFolder, suggestedFolder, useSync } from '../sync';
import { isTauri, supportsFolderAccess } from '../sync/backends';
import { checkForUpdate, type UpdateInfo } from '../sync/updater';
import { PALETTES, useTheme, type Appearance } from '../app/theme';
import { SPRING } from '../design/motion';
import { healthKey, useHealth, useHealthAll, useLedger } from '../app/data';
import { backupIsEncrypted, restoreFromFileText } from '../sync/backup';
import { EncryptionPanel } from './EncryptionPanel';
import { LockPanel } from './LockPanel';
import { saveFile } from '../export/download';
import { todayISO } from '../lib/dates';
import { usePref } from '../app/prefs';
import { notificationsAllowed } from '../app/reminders';
import { checkNow, useEngineStatus } from '../app/engine';
import { backupNow, getMirror, type MirrorStatus } from '../db/native';
import { mailCheckNow, mailConnect, mailDisconnect, mailGoogleCancel, mailGoogleClient, mailGoogleSignIn, mailStatus, processBankAlerts, type MailStatus } from '../app/bankalerts';
import { DASH_CARDS, type FxPrefs } from '../domain/prefs';
import { formatMoney, parseAmountInput } from '../lib/money';
import { CATEGORY_GROUPS, type Category } from '../domain/schemas';
import { saveCategory } from '../db/repo';
import { rateWithInfo } from '../app/fx';
import { lastKnownRate, rateLabel } from '../fx/rateLabel';
import { downloadBackup, useLastBackup } from '../app/backupReminder';
import { backupAgeText } from '../domain/backupReminder';
import { startTour } from '../app/Tour';
import { ChipGroup } from '../design/components/ChipGroup';
import { readPersisted, usePersisted, writePersisted } from '../app/persist';
import { RULES } from '../coach/rules';
import { reportText } from '../app/report';
import { lastRepair } from '../db/repo';
import { COACH_DEFAULTS } from '../coach/prefs';
import type { CoachPrefs, WindfallTarget } from '../coach/types';
import { GlassBtn, GlassSwitch, setBackdrop, setWallpaper, useBackdrop, useWallpaper, WALLPAPERS } from '../design/liquid';

export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

export const ago = (ms?: number) => {
  if (!ms) return 'never';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString('es-CR');
};

function backupLabel(n: string) {
  const m = /^(\d{4}-\d{2}-\d{2})\.aufwind$/.exec(n);
  if (m) return `Daily · ${m[1]!.split('-').reverse().join('/')}`;
  const e = /^(pre-update|pre-import|pre-restore|pre-merge|merged|corrupt)-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})/.exec(n);
  if (e) return `${{ 'pre-update': 'Before update', 'pre-import': 'Before import', 'pre-restore': 'Before restore', 'pre-merge': 'Before merge', merged: 'Merged copy', corrupt: 'Damaged copy' }[e[1]!]} · ${e[2]!.split('-').reverse().join('/')} ${e[3]}:${e[4]} UTC`;
  return n;
}

type CatId = 'coach' | 'appearance' | 'dashboard' | 'money' | 'budgets' | 'fx' | 'notifications' | 'bank' | 'data' | 'security' | 'updates' | 'help';
const CATS: { id: CatId; label: string; icon: LucideIcon; blurb: string; desktopOnly?: boolean }[] = [
  { id: 'appearance', label: 'Appearance', icon: Palette, blurb: 'Themes, size, motion' },
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, blurb: 'Which cards to show' },
  { id: 'coach', label: 'Coach', icon: Compass, blurb: 'Rules, tone, alerts' },
  { id: 'money', label: 'Money & targets', icon: Coins, blurb: 'Savings, payroll, rates' },
  { id: 'budgets', label: 'Budgets & categories', icon: PieChart, blurb: 'Alerts, names, groups' },
  { id: 'fx', label: 'Exchange rates', icon: DollarSign, blurb: 'BCCR and dollar expenses' },
  { id: 'notifications', label: 'Notifications', icon: Bell, blurb: 'Bills and due dates' },
  { id: 'bank', label: 'Bank alerts', icon: Landmark, blurb: 'BAC emails become movements', desktopOnly: true },
  { id: 'data', label: 'Data & sync', icon: Database, blurb: 'Folder, backups, import' },
  { id: 'security', label: 'Security', icon: Shield, blurb: 'Encryption and app lock' },
  { id: 'updates', label: 'Updates', icon: RefreshCw, blurb: 'Version and updates', desktopOnly: true },
  { id: 'help', label: 'Help & about', icon: HelpCircle, blurb: 'Guided tour, shortcuts' },
];

/** A titled block inside a category. */
function Section({ title, sub, children, id }: { title: string; sub?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <Glass strong style={{ display: 'grid', gap: 12 }} id={id}>
      <div>
        <h2 style={{ margin: 0, fontSize: 18 }}>{title}</h2>
        {sub && <p className="muted small" style={{ margin: '4px 0 0' }}>{sub}</p>}
      </div>
      {children}
    </Glass>
  );
}

/** A label + control row. */
function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="set-row">
      <div><div>{label}</div>{hint && <div className="small muted">{hint}</div>}</div>
      <div className="set-ctl">{children}</div>
    </div>
  );
}

/** Money input that saves on blur (céntimos). */
function MoneyField({ value, onSave, label }: { value: number; onSave: (v: number) => void; label: string }) {
  const [raw, setRaw] = useState(String(value / 100));
  useEffect(() => setRaw(String(value / 100)), [value]);
  return <input className="input" style={{ width: 160, textAlign: 'right' }} aria-label={label} inputMode="decimal" value={raw} onChange={(e) => setRaw(e.target.value)}
    onBlur={() => { const v = parseAmountInput(raw, 'CRC'); if (v !== null && v !== value) onSave(v); else setRaw(String(value / 100)); }} />;
}

function NumberField({ value, onSave, label, min, max, step = 1, suffix }: { value: number; onSave: (v: number) => void; label: string; min: number; max: number; step?: number; suffix?: string }) {
  const [raw, setRaw] = useState(String(value));
  useEffect(() => setRaw(String(value)), [value]);
  return <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><input className="input" style={{ width: 90, textAlign: 'right' }} aria-label={label} type="number" min={min} max={max} step={step} value={raw} onChange={(e) => setRaw(e.target.value)}
    onBlur={() => { const v = Number(raw); if (Number.isFinite(v) && v >= min && v <= max) onSave(v); else setRaw(String(value)); }} />{suffix && <span className="muted small">{suffix}</span>}</span>;
}

// ── Appearance ────────────────────────────────────────────────────────────
function AppearancePanel() {
  const privacy = usePrivacy();
  const { appearance: a, set, resolved } = useTheme();
  const card = (p: (typeof PALETTES)[number]) => {
    const selected = a.palette === p.id;
    const sw = resolved === 'dark' ? p.dark : p.light;
    return (
      <button key={p.id} type="button" className={`theme-card ${selected ? 'selected' : ''}`} aria-pressed={selected} onClick={() => set({ palette: p.id })}>
        <span className="theme-preview" style={{ background: sw[0] }}>
          <span className="theme-preview-glass" style={{ background: sw[1], borderColor: `${sw[3]}22` }}>
            <span style={{ display: 'block', margin: '10px 10px 6px', height: 6, width: '55%', borderRadius: 3, background: sw[3], opacity: .8 }} />
            <span style={{ display: 'block', margin: '0 10px', height: 14, width: '38%', borderRadius: 7, background: sw[2] }} />
          </span>
        </span>
        <span className="theme-name">{p.name}{selected && <Pill tone="income">In use</Pill>}</span>
        <span className="small muted">{p.blurb}</span>
      </button>
    );
  };
  return (
    <>
      <Section title="Mode" sub={a.mode === 'auto' ? `Following Windows, now ${resolved}. Every theme has a light and a dark side.` : 'Every theme has a light and a dark side.'}>
        <Segmented<Appearance['mode']> label="Mode" value={a.mode} onChange={(mode) => set({ mode })} options={[{ value: 'auto', label: 'Match Windows' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />
      </Section>
      <Section title="Theme">
        <div className="ts-invite">
          <span><b>Theme studio</b><span className="small muted">Theme, accent, glass, type, size and wallpaper in one window, with a live preview of your own numbers. Save the result as a look.</span></span>
          <button type="button" className="btn btn-primary btn-sm" onClick={openThemeStudio}><Palette size={14} aria-hidden /> Open the Theme studio</button>
        </div>
        <div className="theme-grid">{PALETTES.map(card)}</div>
      </Section>
      <Section title="Layout">
        <Row label="Content width" hint="Full uses the whole screen; Centered keeps lines short on very wide monitors.">
          <Segmented<Appearance['width']> label="Content width" value={a.width} onChange={(width) => set({ width })} options={[{ value: 'full', label: 'Full' }, { value: 'wide', label: 'Wide' }, { value: 'centered', label: 'Centered' }]} />
        </Row>
        <LayoutRow />
        <BackdropRow />
        <ActivityViewRow />
        <Row label="Density" hint="Compact fits more on screen.">
          <Segmented<Appearance['density']> label="Density" value={a.density} onChange={(density) => set({ density })} options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]} />
        </Row>
        <Row label="Text & control size" hint={isTauri() ? 'Auto makes everything a little larger on 2K and 4K monitors.' : 'Applies in the Windows app. In a browser, use Ctrl + and Ctrl −.'}>
          <Segmented label="Size" value={String(a.uiScale)} onChange={(v) => set({ uiScale: Number(v) })} options={[{ value: '0', label: 'Auto' }, { value: '0.9', label: 'S' }, { value: '1', label: 'M' }, { value: '1.12', label: 'L' }, { value: '1.25', label: 'XL' }]} />
        </Row>
      </Section>
      <Section title="Glass & motion">
        <Row label="Transparency" hint="Crisp: still background and panels, the sharpest text on Windows (ClearType). Frosted: blurred moving glass, softer text. Solid: fully opaque panels.">
          <Segmented<Appearance['transparency']> label="Transparency" value={a.transparency} onChange={(transparency) => set({ transparency })} options={[{ value: 'auto', label: 'Crisp' }, { value: 'frosted', label: 'Frosted' }, { value: 'reduced', label: 'Solid' }]} />
        </Row>
        <Row label="Privacy mode" hint="Hides every amount as ₡•••••, for using the app in public or showing it to someone. Also the eye next to the bell, or Ctrl+Shift+H. This device only.">
          <GlassSwitch label="Hide amounts" checked={privacy} onChange={(on) => setPrivate(on)} />
        </Row>
        <Row label="Keyboard hints" hint="Small keycaps next to buttons and chips (N, Enter, 1–9, Ctrl K). The shortcuts work either way.">
          <GlassSwitch label="Show keyboard hints" checked={a.keyHints} onChange={(keyHints) => set({ keyHints })} />
        </Row>
        <Row label="Animations" hint="Smooth: pages, windows and cards glide in everywhere. Quick: the same, faster. Like Windows: follows Windows' 'Animation effects' setting (off there means off here). Off: instant.">
          <Segmented<Appearance['motion']> label="Animations" value={a.motion} onChange={(motion) => set({ motion })} options={[{ value: 'smooth', label: 'Smooth' }, { value: 'quick', label: 'Quick' }, { value: 'system', label: 'Like Windows' }, { value: 'off', label: 'Off' }]} />
        </Row>
        <p className="small muted" style={{ margin: 0 }}>Appearance is saved on this PC only, so each device can look its best.</p>
      </Section>
    </>
  );
}

/** Activity: two columns (spending | money moves) or one plain list. */
function BackdropRow() {
  const on = useBackdrop();
  const wall = useWallpaper();
  return (
    <>
      <Row label="Background" hint="Liquid glass: a soft wallpaper behind the app, and panels, bars and buttons become frosted glass whose rim bends the colour behind it. Plain: the calm grey page with solid cards.">
        <Segmented<'plain' | 'glass'> label="Background" value={on ? 'glass' : 'plain'} onChange={(v) => setBackdrop(v === 'glass')} options={[{ value: 'glass', label: 'Liquid glass' }, { value: 'plain', label: 'Plain' }]} />
      </Row>
      {on && (
        <Row label="Wallpaper" hint="What the glass looks through. Northstar (the default) is night blue and gold, from the star in the logo. Waves, Ribbons, Bubbles and Blocks have crisp shapes, so you can see the rims bend them; Fog, Slate and Stone are the same shapes in calm light gray; the others are soft light. Each has a day and a night version.">
          <div className="wall-picker" role="radiogroup" aria-label="Wallpaper">
            {WALLPAPERS.map((w) => (
              <button key={w.id} type="button" role="radio" aria-checked={wall === w.id} className={`wall-swatch ${wall === w.id ? 'on' : ''}`} onClick={() => setWallpaper(w.id)}>
                <span className="wall-thumb" aria-hidden><i className="wall-prev" data-w={w.id} /></span>
                <span>{w.label}</span>
              </button>
            ))}
          </div>
        </Row>
      )}
    </>
  );
}

function LayoutRow() {
  const [layout, setLayout] = usePersisted<'center' | 'sidebar'>('pref.shell', 'center');
  const change = (v: 'center' | 'sidebar') => { setLayout(v); window.dispatchEvent(new CustomEvent('northstar:layout', { detail: v })); };
  return (
    <Row label="Menu" hint="Centered: the sections as icons in the middle of the top bar, each page's tabs beside its title, the pages centered. Sidebar: the sections down the left, with your accounts under them.">
      <Segmented<'center' | 'sidebar'> label="Menu" value={layout} onChange={change} options={[{ value: 'center', label: 'Centered' }, { value: 'sidebar', label: 'Sidebar' }]} />
    </Row>
  );
}

function ActivityViewRow() {
  const [view, setView] = usePersisted<'columns' | 'list'>('pref.activityView', 'columns');
  return (
    <Row label="Activity layout" hint="Two columns: what you spent on the left, income and money moves (debt paid, savings, her money) on the right. One list: every movement by date.">
      <Segmented<'columns' | 'list'> label="Activity layout" value={view} onChange={setView} options={[{ value: 'columns', label: 'Two columns' }, { value: 'list', label: 'One list' }]} />
    </Row>
  );
}

function DashboardPanel() {
  const [hidden, setHidden] = usePref('dashHidden');
  return (
    <Section title="Dashboard cards" sub="Turn off the cards you don't use. The month figures at the top always show.">
      <ChipGroup<string> multi label="Show on the dashboard" aside={`${DASH_CARDS.length - hidden.length} of ${DASH_CARDS.length}`}
        value={DASH_CARDS.map((c) => c.id).filter((id) => !hidden.includes(id))} onChange={(on) => void setHidden(DASH_CARDS.map((c) => c.id).filter((id) => !on.includes(id)))}
        options={DASH_CARDS.map((c) => ({ value: c.id, label: c.label }))} spread={false} />
    </Section>
  );
}

const WINDFALL_LABEL: Record<WindfallTarget, string> = { replenish: 'Replenish self-loans', hers: 'Her loan fund', emergency: 'Emergency fund', sinking: 'Year-end funds (marchamo, December)', free: 'Free money (capped)' };

function CoachPanel() {
  const [c, setC] = usePref('coach');
  const [st, setSt] = usePref('coachState');
  const save = (patch: Partial<CoachPrefs>) => void setC({ ...c, ...patch });
  const ruleCfg = (id: string) => c.rules[id] ?? {};
  const setRule = (id: string, patch: Record<string, number | boolean>) => save({ rules: { ...c.rules, [id]: { ...ruleCfg(id), ...patch } } });
  const move = (i: number, d: -1 | 1) => { const o = [...c.windfallOrder]; const j = i + d; if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j]!, o[i]!]; save({ windfallOrder: o }); };
  return (
    <>
      <Section title="Coach" sub="Deterministic rules over your own data. Nothing leaves this device, and nothing changes unless you tap an action.">
        <Row label="Coach on"><GlassSwitch bare label="Coach on" checked={c.enabled} onChange={(enabled) => save({ enabled })} /></Row>
        <Row label="Tone" hint="Direct: blunt, numbers first. Gentle: same numbers, softer words.">
          <Segmented<CoachPrefs['tone']> label="Tone" value={c.tone} onChange={(tone) => save({ tone })} options={[{ value: 'direct', label: 'Direct' }, { value: 'gentle', label: 'Gentle' }]} />
        </Row>
        <Row label="Buffer" hint="Kept aside in safe-to-spend and the forecast."><MoneyField label="Buffer" value={c.buffer} onSave={(v) => save({ buffer: v })} /></Row>
        <Row label="Work hours per month" hint="For “≈ N hours of work” next to purchases."><NumberField label="Work hours" value={c.workHoursPerMonth} min={40} max={320} onSave={(v) => save({ workHoursPerMonth: v })} /></Row>
        <Row label="Show hours of work from"><MoneyField label="Hours note threshold" value={c.hoursNoteMin} onSave={(v) => save({ hoursNoteMin: v })} /></Row>
      </Section>
      <Section title="Alerts on your desktop" sub="Only warnings and critical alerts are pushed. Everything else waits in the Inbox.">
        <Row label="Send notifications"><GlassSwitch bare label="Send notifications" checked={c.push} onChange={async (push) => { if (push && !(await notificationsAllowed(true))) return; save({ push }); }} /></Row>
        <Row label="At most per day"><NumberField label="Pushes per day" value={c.maxPushPerDay} min={0} max={10} onSave={(v) => save({ maxPushPerDay: v })} /></Row>
        <Row label="Quiet hours" hint="No notifications in this window.">
          <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}><NumberField label="Quiet from" value={c.quietStart} min={0} max={23} suffix=":00 to" onSave={(v) => save({ quietStart: v })} /><NumberField label="Quiet until" value={c.quietEnd} min={0} max={23} suffix=":00" onSave={(v) => save({ quietEnd: v })} /></span>
        </Row>
        <Row label="Repeat a warning after"><NumberField label="Warning cooldown" value={c.cooldownWarningDays} min={1} max={30} suffix="days" onSave={(v) => save({ cooldownWarningDays: v })} /></Row>
        <Row label="Repeat a critical alert after"><NumberField label="Critical cooldown" value={c.cooldownCriticalDays} min={1} max={30} suffix="days" onSave={(v) => save({ cooldownCriticalDays: v })} /></Row>
      </Section>
      <Section title="Cooling-off list">
        <Row label="Wait for items from"><MoneyField label="Cooling-off minimum" value={c.coolingMin} onSave={(v) => save({ coolingMin: v })} /></Row>
        <Row label="…for"><NumberField label="Short wait" value={c.coolingShortHours} min={1} max={240} suffix="hours" onSave={(v) => save({ coolingShortHours: v })} /></Row>
        <Row label="Longer wait from"><MoneyField label="Long wait threshold" value={c.coolingLong} onSave={(v) => save({ coolingLong: v })} /></Row>
        <Row label="…for"><NumberField label="Long wait" value={c.coolingLongDays} min={1} max={60} suffix="days" onSave={(v) => save({ coolingLongDays: v })} /></Row>
      </Section>
      <Section title="Windfall splitter" sub="When extra money arrives (aguinaldo, quinquenio, a sale), the Coach proposes a split in this order. Anything left after every need goes to the emergency fund.">
        <ol style={{ margin: 0, paddingLeft: 0, listStyle: 'none', display: 'grid', gap: 6 }}>
          {c.windfallOrder.map((t, i) => (
            <li key={t} className="check-card" style={{ justifyContent: 'space-between' }}>
              <span><b>{i + 1}.</b> {WINDFALL_LABEL[t]}</span>
              <span><button className="icon-btn" aria-label={`Move ${WINDFALL_LABEL[t]} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={16} /></button><button className="icon-btn" aria-label={`Move ${WINDFALL_LABEL[t]} down`} disabled={i === c.windfallOrder.length - 1} onClick={() => move(i, 1)}><ArrowDown size={16} /></button></span>
            </li>
          ))}
        </ol>
        <Row label="Free money at most"><NumberField label="Free money cap" value={Math.round(c.windfallFreeMaxPct * 100)} min={0} max={100} suffix="%" onSave={(v) => save({ windfallFreeMaxPct: v / 100 })} /></Row>
      </Section>
      <Section title="Rules" sub={<>Turn rules on or off and tune their thresholds. Marking an alert “not useful” 3 times halves that rule's weight. <button className="btn btn-ghost btn-sm" onClick={() => void setSt({ ...st, notUseful: {}, weights: {} })}>Reset weights</button> <button className="btn btn-ghost btn-sm" onClick={() => save({ rules: {} })}>Reset thresholds</button></>}>
        <div style={{ display: 'grid', gap: 10 }}>
          {RULES.map((r) => {
            const cfg = ruleCfg(r.id);
            const on = cfg.on !== false;
            const votes = st.notUseful[r.id] ?? 0;
            return (
              <div key={r.id} className="rule-row" style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                <input type="checkbox" style={{ marginTop: 4 }} aria-label={`${r.name} on`} checked={on} onChange={(e) => setRule(r.id, { on: e.target.checked })} />
              <details style={{ flex: 1 }}>
                <summary>
                  <span style={{ flex: 1 }}><b>{r.id} · {r.name}</b><br /><span className="small muted">{r.trigger}</span></span>
                  {votes > 0 && <Pill>{votes} not useful · weight {Math.pow(0.5, Math.floor(votes / 3))}</Pill>}
                </summary>
                {Object.keys(r.defaults).length > 0 && (
                  <div style={{ display: 'grid', gap: 4, padding: '8px 0 4px' }}>
                    {Object.entries(r.defaults).map(([k, def]) => {
                      const val = typeof cfg[k] === 'number' ? (cfg[k] as number) : def;
                      const money = /marchamo|december/.test(k);
                      const label = (r.labels as Record<string, string> | undefined)?.[k] ?? k;
                      return <Row key={k} label={label} hint={`Default ${money ? formatMoney(def as never, 'CRC') : def}`}>{money ? <MoneyField label={label} value={val} onSave={(v) => setRule(r.id, { [k]: v })} /> : <NumberField label={label} value={val} min={0} max={100000} step={def % 1 ? 0.01 : 1} onSave={(v) => setRule(r.id, { [k]: v })} />}</Row>;
                    })}
                  </div>
                )}
              </details>
              </div>
            );
          })}
        </div>
      </Section>
      <p className="small muted">Defaults: buffer {formatMoney(COACH_DEFAULTS.buffer as never, 'CRC')}, {COACH_DEFAULTS.workHoursPerMonth} h/month, quiet {COACH_DEFAULTS.quietStart}:00–{COACH_DEFAULTS.quietEnd}:00, max {COACH_DEFAULTS.maxPushPerDay} pushes a day.</p>
    </>
  );
}

function MoneyPanel() {
  const [rate, setRate] = usePref('savingsRateTarget');
  const [ef, setEf] = usePref('efTargetMonths');
  const [payroll, setPayroll] = usePref('payroll');
  const [calc, setCalc] = usePref('calcRates');
  return (
    <>
      <Section title="Targets">
        <Row label="Savings rate target" hint="Share of income you aim to save each month."><NumberField label="Savings rate target" value={Math.round(rate * 100)} min={0} max={90} suffix="%" onSave={(v) => void setRate(v / 100)} /></Row>
        <Row label="Emergency fund target" hint="Months of essential spending."><NumberField label="Emergency fund months" value={ef} min={1} max={24} suffix="months" onSave={(v) => void setEf(v)} /></Row>
      </Section>
      <Section title="Payroll" sub="Used for savings suggestions in Bills and the payroll savings floor in Savings & goals.">
        <Row label="My savings per quincena"><MoneyField label="My savings per quincena" value={payroll.mySavingsPerQuincena} onSave={(v) => void setPayroll({ ...payroll, mySavingsPerQuincena: v })} /></Row>
        <Row label="Association plan per quincena"><MoneyField label="Association plan per quincena" value={payroll.associationPerQuincena} onSave={(v) => void setPayroll({ ...payroll, associationPerQuincena: v })} /></Row>
        <Row label="Aporte obrero (monthly)"><MoneyField label="Aporte obrero" value={payroll.aporteObreroMonthly} onSave={(v) => void setPayroll({ ...payroll, aporteObreroMonthly: v })} /></Row>
        <Row label="Aporte patronal (monthly)"><MoneyField label="Aporte patronal" value={payroll.aportePatronalMonthly} onSave={(v) => void setPayroll({ ...payroll, aportePatronalMonthly: v })} /></Row>
      </Section>
      <Section title="Calculator rates" sub="Defaults for the CDP and programmed-savings calculators. Check your bank's current rates.">
        <Row label="CDP annual rate"><NumberField label="CDP annual rate" value={calc.cdpAnnualRatePct} min={0} max={30} step={0.05} suffix="%" onSave={(v) => void setCalc({ ...calc, cdpAnnualRatePct: v, cdpVerifiedOn: todayISO() })} /></Row>
        <Row label="Programmed savings annual rate"><NumberField label="Programmed savings rate" value={calc.programmedAnnualRatePct} min={0} max={30} step={0.05} suffix="%" onSave={(v) => void setCalc({ ...calc, programmedAnnualRatePct: v, programmedVerifiedOn: todayISO() })} /></Row>
        <Row label="Tax withheld on interest"><NumberField label="Withholding" value={calc.withholdingPct} min={0} max={50} step={0.5} suffix="%" onSave={(v) => void setCalc({ ...calc, withholdingPct: v })} /></Row>
      </Section>
    </>
  );
}

function BudgetsPanel() {
  const [warn, setWarn] = usePref('budgetWarnPct');
  const l = useLedger();
  const [showArchived, setShowArchived] = useState(false);
  const cats = l.categories.filter((c) => showArchived || !c.archived);
  const update = (c: Category, patch: Partial<Category>) => void saveCategory({ ...c, ...patch, updatedAt: Date.now() });
  return (
    <>
      <Section title="Budget alerts">
        <Row label="Warn me at" hint="Tracker and Dashboard flag a category when it reaches this share of its budget; 100% is always flagged.">
          <NumberField label="Budget warning threshold" value={Math.round(warn * 100)} min={50} max={99} suffix="% of budget" onSave={(v) => void setWarn(v / 100)} />
        </Row>
        <p className="small muted" style={{ margin: 0 }}>Add, rename, budget or merge categories in <Link to="/categories">Budget → Categories</Link>. One-month budgets: click any amount in <Link to="/tracker">the Tracker</Link>.</p>
      </Section>
      <Section title="Categories" sub="Rename, regroup, mark as avoidable (used by insights), or archive a category you no longer use. History keeps its category.">
        <label className="small" style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived</label>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Name</th><th>Group</th><th>Avoidable</th><th>Archived</th></tr></thead>
            <tbody>
              {cats.map((c) => (
                <tr key={c.id} style={{ opacity: c.archived ? 0.55 : 1 }}>
                  <td><input className="input" aria-label={`Name of ${c.name}`} defaultValue={c.name} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== c.name) update(c, { name: v }); else e.target.value = c.name; }} /></td>
                  <td><select className="input" aria-label={`Group of ${c.name}`} value={c.group} onChange={(e) => update(c, { group: e.target.value as Category['group'] })}>{CATEGORY_GROUPS.map((g) => <option key={g}>{g}</option>)}</select></td>
                  <td><input type="checkbox" aria-label={`${c.name} is avoidable`} checked={c.discretionary} onChange={(e) => update(c, { discretionary: e.target.checked })} /></td>
                  <td><input type="checkbox" aria-label={`Archive ${c.name}`} checked={c.archived} onChange={(e) => update(c, { archived: e.target.checked })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </>
  );
}

function FxPanel() {
  const [fx, setFx] = usePref('fx');
  const l = useLedger();
  const [test, setTest] = useState<string>('');
  const save = (patch: Partial<FxPrefs>) => void setFx({ ...fx, ...patch });
  const today = todayISO();
  const saved = lastKnownRate(l.rates, today, fx.side);
  return (
    <>
      <Section title="Dollar expenses" sub="When you add an expense in dollars, Northstar Economy converts it to colones at the rate of the day it was made. The rate, its date and source are saved with the expense, and you can always type your own (e.g. the exact rate on your card statement).">
        <Row label="Latest saved rate" hint="The newest rate on this device. Used when you're offline.">
          <span className="fx-saved">{saved ? <><b className="money">{formatMoney(saved.rate, 'CRC', { decimals: 2 })}</b> per $1 <span className="small muted">· {rateLabel({ ...saved.info, origin: 'fresh' }, today)}</span></> : <span className="muted small">None yet: one is saved the first time a rate is fetched.</span>}</span>
        </Row>
        <Row label="Where rates come from">
          <Segmented<FxPrefs['source']> label="Rate source" value={fx.source} onChange={(source) => save({ source })} options={[{ value: 'auto', label: 'BCCR, then market' }, { value: 'bccr', label: 'BCCR only' }, { value: 'market', label: 'Market only' }, { value: 'manual', label: 'I type it' }]} />
        </Row>
        <Row label="Which BCCR rate" hint="Card purchases in dollars are usually charged near the sell (venta) rate.">
          <Segmented<FxPrefs['side']> label="BCCR side" value={fx.side} onChange={(side) => save({ side })} options={[{ value: 'sell', label: 'Sell (venta)' }, { value: 'buy', label: 'Buy (compra)' }]} />
        </Row>
      </Section>
      <Section title="BCCR web service" sub={<>The Banco Central publishes the official rate for free. Subscribe once at <b>gee.bccr.fi.cr → Indicadores → Servicio web</b>; they email you a token. Without it, Northstar Economy uses a free market rate, which is close to but not exactly BCCR's.</>}>
        <Row label="Name"><input className="input" aria-label="BCCR name" defaultValue={fx.bccrName} onBlur={(e) => save({ bccrName: e.target.value.trim() })} /></Row>
        <Row label="Email you subscribed with"><input className="input" type="email" aria-label="BCCR email" defaultValue={fx.bccrEmail} onBlur={(e) => save({ bccrEmail: e.target.value.trim() })} /></Row>
        <Row label="Token" hint="Stored in your data file (encrypted if you turned encryption on)."><input className="input" aria-label="BCCR token" defaultValue={fx.bccrToken} autoComplete="off" spellCheck={false} onBlur={(e) => save({ bccrToken: e.target.value.trim() })} /></Row>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <GlassBtn className="btn" onClick={async () => { setTest('Checking…'); try { const q = await rateWithInfo(todayISO(), fx); setTest(q ? `${formatMoney(q.rate, 'CRC', { decimals: 2 })} per $1 · ${rateLabel(q.info, todayISO())}` : 'No rate available right now. You can still type rates by hand.'); } catch (e) { setTest(`Failed: ${e}`); } }}>Test: get today's rate</GlassBtn>
          {test && <span className="small" role="status">{test}</span>}
        </div>
      </Section>
    </>
  );
}

const REASON: Record<string, string> = { start: 'when the app started', schedule: 'on schedule', resume: 'after the PC woke up', 'new-day': 'at the start of a new day', manual: 'because you asked' };
const clock = (unix: number) => new Date(unix * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function EnginePanel() {
  const [st, set] = useEngineStatus();
  const [busy, setBusy] = useState(false);
  if (!isTauri()) return (
    <Section title="Background engine" sub="Only in the Windows app.">{null}<span className="small muted">In the browser, checks run every 15 minutes while the tab is open.</span></Section>
  );
  return (
    <Section title="Background engine" sub="Northstar Economy keeps working from the tray, next to the clock: it posts bills and cuotas when they're due, turns card and loan payments logged as spending into payments, and sends reminders even when the window is closed.">
      <Row label="Start with Windows" hint="Opens quietly in the tray when you sign in.">
        <GlassSwitch bare label="Start with Windows" checked={!!st?.startWithWindows} disabled={!st} onChange={(v) => void set({ startWithWindows: v })} />
      </Row>
      <Row label="Keep running when I close the window" hint="Off: closing the window quits, and reminders stop until you open it again.">
        <GlassSwitch bare label="Keep running when I close the window" checked={!!st?.closeToTray} disabled={!st} onChange={(v) => void set({ closeToTray: v })} />
      </Row>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <span className="small" role="status">
          {!st ? 'Starting…' : st.lastTick ? <>Last check at <b>{clock(st.lastTick)}</b> {REASON[st.lastReason] ?? ''} · next by <b>{clock(st.nextTick)}</b> · {st.ticks} check{st.ticks === 1 ? '' : 's'} since start{st.startedInBackground ? ' · started with Windows' : ''}</> : 'First check in a few seconds…'}
        </span>
        <GlassBtn className="btn" disabled={busy} onClick={async () => { setBusy(true); await checkNow(); setTimeout(() => setBusy(false), 800); }}>Check now</GlassBtn>
      </div>
    </Section>
  );
}

function NotificationsPanel({ onMsg }: { onMsg: (m: string) => void }) {
  const [notify, setNotify] = usePref('notifyBills');
  const [payday, setPayday] = usePref('paydayRoutine');
  const [backup, setBackup] = usePref('backupReminder');
  return (
    <>
      <Section title="Reminders" sub={isTauri() ? 'Shown in the Windows notification center, also while Northstar Economy runs in the tray.' : 'In the browser, notifications only appear while Northstar Economy is open in a tab.'}>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input type="checkbox" checked={notify} onChange={async (e) => { if (e.target.checked) { const ok = await notificationsAllowed(true); if (!ok) { onMsg('Notifications are blocked. Allow them for Northstar Economy in your system settings.'); return; } } await setNotify(e.target.checked); }} />
          Notify me about bills, card due dates and pay due today or tomorrow, and about items waiting for confirmation
        </label>
      </Section>
      <Section title="In the bell" sub="Gentle reminders inside the app. They never send a system notification.">
        <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input type="checkbox" checked={payday.enabled} onChange={(e) => void setPayday({ ...payday, enabled: e.target.checked })} />
          Payday routine: on the 15th and the last day of the month, a short checklist (salary, bills, savings, check-in, budget)
        </label>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input type="checkbox" checked={backup} onChange={(e) => void setBackup(e.target.checked)} />
          Remind me to download a backup file when I haven't in 30 days (not needed with a data folder or in the Windows app, which back up by themselves)
        </label>
      </Section>
    </>
  );
}

const kb = (b: number) => (b > 1_048_576 ? `${(b / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const when = (ms?: number | null) => (ms ? new Date(ms).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

const openExternal = (url: string) => (e: MouseEvent) => { e.preventDefault(); void import('@tauri-apps/plugin-opener').then((o) => o.openUrl(url)); };

/** Google's "G", for the sign-in button (Google's sign-in branding guidelines). */
function GoogleG() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

function GoogleClientForm({ st, onSaved }: { st: MailStatus | null; onSaved: () => void }) {
  const [id, setId] = useState(st?.googleClientId ?? '');
  const [secret, setSecret] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    try { await mailGoogleClient(id, secret); setSecret(''); onSaved(); } catch (x) { setErr(String(x)); }
  };
  return (
    <form style={{ display: 'grid', gap: 10 }} onSubmit={(e) => void save(e)}>
      <p className="small" style={{ margin: 0 }}>“Sign in with Google” needs a Google <b>client ID</b>: your app's own key with Google, free, made once (about 5 minutes). Only your Google account can use it.</p>
      <ol className="small" style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 4, listStyle: 'decimal' }}>
        <li>Open the <a href="https://console.cloud.google.com/projectcreate" onClick={openExternal('https://console.cloud.google.com/projectcreate')}>Google Cloud console</a> and create a project named <b>Northstar</b>.</li>
        <li>In <a href="https://console.cloud.google.com/apis/library/gmail.googleapis.com" onClick={openExternal('https://console.cloud.google.com/apis/library/gmail.googleapis.com')}>APIs &amp; Services → Gmail API</a>, press <b>Enable</b>.</li>
        <li>Open <a href="https://console.cloud.google.com/auth/overview" onClick={openExternal('https://console.cloud.google.com/auth/overview')}>Google Auth Platform</a> → <b>Get started</b>: app name <b>Northstar</b>, your Gmail as support and contact email, audience <b>External</b>.</li>
        <li>In <b>Audience</b>, press <b>Publish app</b> (In production). Otherwise Google ends the sign-in every 7 days. Google will call the app “unverified”: that's normal for a personal app.</li>
        <li>In <a href="https://console.cloud.google.com/auth/clients" onClick={openExternal('https://console.cloud.google.com/auth/clients')}>Clients</a> → <b>Create client</b> → type <b>Desktop app</b>, name <b>Northstar</b>. Copy the client ID and client secret here.</li>
      </ol>
      <div className="grid2">
        <div className="field"><label htmlFor="gc-id">Client ID</label><input id="gc-id" className="input" autoComplete="off" spellCheck={false} placeholder="1234…apps.googleusercontent.com" value={id} onChange={(e) => setId(e.target.value)} required /></div>
        <div className="field"><label htmlFor="gc-s">Client secret</label><input id="gc-s" className="input" type="password" autoComplete="off" spellCheck={false} placeholder="GOCSPX-…" value={secret} onChange={(e) => setSecret(e.target.value)} /></div>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <GlassBtn className="btn btn-ink" type="submit" disabled={!id.trim()}>Save client</GlassBtn>
        {st?.googleClientId && <button className="btn btn-ghost" type="button" onClick={() => void mailGoogleClient('', '').then(onSaved)}>Remove</button>}
        {err && <span className="small" role="alert" style={{ color: 'var(--expense)' }}>{err}</span>}
      </div>
    </form>
  );
}

function BankPanel() {
  const [st, setSt] = useState<MailStatus | null>(null);
  const [user, setUser] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState<null | 'google' | 'other'>(null);
  const [editClient, setEditClient] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const refresh = () => void mailStatus().then(setSt);
  useEffect(() => { refresh(); window.addEventListener('northstar:bank-alerts', refresh); return () => window.removeEventListener('northstar:bank-alerts', refresh); }, []);
  const run = async (fn: () => Promise<string>, kind: 'google' | 'other' = 'other') => {
    setBusy(kind); setMsg(null);
    try { setMsg({ ok: true, text: await fn() }); } catch (e) { setMsg({ ok: false, text: String(e) }); } finally { setBusy(null); refresh(); }
  };
  const after = async (n: number) => { const r = await processBankAlerts(); return n ? `Found ${n} new BAC movement${n > 1 ? 's' : ''}: ${r.logged} logged, ${r.duplicates} already there, ${r.waiting} waiting on Activity.` : 'Connected. No new BAC movements right now.'; };
  const google = () => void run(async () => after(await mailGoogleSignIn()), 'google');
  const signInButton = (label: string) => busy === 'google' ? (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      <span className="small" role="status">Waiting for you in the browser… choose your account and press <b>Continue</b> / <b>Allow</b>.</span>
      <button className="btn btn-ghost" type="button" onClick={() => void mailGoogleCancel()}>Cancel</button>
    </div>
  ) : (
    <GlassBtn className="btn google-btn" type="button" disabled={!!busy} onClick={google}><GoogleG /> {label}</GlassBtn>
  );
  const passwordForm = (
    <form style={{ display: 'grid', gap: 10 }} onSubmit={(e) => { e.preventDefault(); void run(async () => { const n = await mailConnect(user, pw); setPw(''); return after(n); }); }}>
      <p className="small" style={{ margin: 0 }}>With 2-Step Verification on, create an <b>app password</b> named “Northstar” at <a href="https://myaccount.google.com/apppasswords" onClick={openExternal('https://myaccount.google.com/apppasswords')}>myaccount.google.com/apppasswords</a> and type it here with your Gmail address. It's kept in Windows Credential Manager.</p>
      <div className="grid2">
        <div className="field"><label htmlFor="bk-u">Gmail address</label><input id="bk-u" className="input" type="email" autoComplete="email" value={user} onChange={(e) => setUser(e.target.value)} required /></div>
        <div className="field"><label htmlFor="bk-p">App password</label><input id="bk-p" className="input" type="password" autoComplete="off" spellCheck={false} placeholder="xxxx xxxx xxxx xxxx" value={pw} onChange={(e) => setPw(e.target.value)} required /></div>
      </div>
      <div><GlassBtn className="btn" type="submit" disabled={!!busy || !user || pw.replace(/\s/g, '').length < 16}>{busy === 'other' ? 'Connecting…' : 'Connect with app password'}</GlassBtn></div>
    </form>
  );
  const viaGoogle = st?.auth === 'google';
  return (
    <>
      <Section title="BAC alerts from your email" sub="BAC emails you every card movement and every SINPE Móvil you receive. The background engine reads those emails (only from BAC: notificacionesbaccr.com and baccredomatic.cr, without marking them read) every 15 minutes, and each one becomes a movement: logged for you when the card and the place are known, otherwise waiting on Activity for one tap.">
        {st?.connected ? (
          <div style={{ display: 'grid', gap: 8 }}>
            <span className="small" role="status">{viaGoogle ? <>Signed in with Google as</> : <>Connected with an app password as</>} <b>{st.user}</b> · last check {st.lastCheck ? new Date(st.lastCheck).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'} · {st.total} alert{st.total === 1 ? '' : 's'} read · {st.waiting} waiting{st.checking ? ' · checking…' : ''}</span>
            {st.lastError && (
              <div style={{ display: 'grid', gap: 6 }}>
                <span className="small" role="alert" style={{ color: 'var(--expense)' }}>Last check failed: {st.lastError}</span>
                {viaGoogle && /sign in with google/i.test(st.lastError) && st.googleReady && <div>{signInButton('Sign in with Google again')}</div>}
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <GlassBtn className="btn" disabled={!!busy} onClick={() => void run(async () => after(await mailCheckNow()))}>Check now</GlassBtn>
              {!viaGoogle && st.googleReady && signInButton('Switch to Sign in with Google')}
              <button className="btn btn-ghost" disabled={!!busy} onClick={() => void run(async () => { await mailDisconnect(); return viaGoogle ? 'Signed out. Google access was revoked and removed from this PC.' : 'Disconnected. The app password was removed from this PC.'; })}>{viaGoogle ? 'Sign out' : 'Disconnect'}</button>
            </div>
          </div>
        ) : st?.googleReady && !editClient ? (
          <div style={{ display: 'grid', gap: 10 }}>
            <p className="small" style={{ margin: 0 }}>Your browser opens Google's own sign-in page. Sign in there (your password and 2-Step stay with Google) and allow access. The app gets a revocable key, kept in <b>Windows Credential Manager</b>, and only ever reads BAC's emails.</p>
            <div>{signInButton('Sign in with Google')}</div>
          </div>
        ) : st && !st.googleReady ? (
          <GoogleClientForm st={st} onSaved={() => { setEditClient(false); refresh(); }} />
        ) : editClient ? <GoogleClientForm st={st} onSaved={() => { setEditClient(false); refresh(); }} /> : <span className="small muted">Loading…</span>}
        {msg && <p className="small" role={msg.ok ? 'status' : 'alert'} style={{ margin: 0, color: msg.ok ? undefined : 'var(--expense)' }}>{msg.text}</p>}
        {!st?.connected && st && (
          <details className="small">
            <summary>Other ways to connect</summary>
            <div style={{ display: 'grid', gap: 12, marginTop: 8 }}>
              {st.googleReady && !st.googleBuiltIn && !editClient && <span>Google client: <code>{st.googleClientId?.slice(0, 14)}…</code> <button className="btn btn-sm btn-ghost" type="button" onClick={() => setEditClient(true)}>Change</button></span>}
              {passwordForm}
            </div>
          </details>
        )}
      </Section>
      <Section title="Get an email for every movement" sub="BAC only emails the movements you ask for. To catch everything:">
        <ol className="small" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4 }}>
          <li>In BAC <b>Banca en Línea</b> (or the app), open <b>Notificaciones / Alertas</b>.</li>
          <li>For <b>each card</b> (credit and debit), turn on transaction alerts <b>by email</b> with the minimum amount at <b>₡0</b>, for purchases, withdrawals and online purchases.</li>
          <li>Add each card's last 4 digits in Debts &amp; cards → edit card (or Accounts) so alerts land on the right account. The app also asks the first time it sees a new card.</li>
        </ol>
      </Section>
    </>
  );
}

function DatabasePanel({ run }: { run: (label: string, fn: () => Promise<unknown>) => Promise<void> }) {
  const [st, setSt] = useState<MirrorStatus>(getMirror()?.status ?? { phase: 'off' });
  useEffect(() => { const m = getMirror(); if (!m) return; void m.refreshInfo(); const off = m.subscribe(setSt); return () => { off(); }; }, []);
  if (!isTauri()) return null;
  const i = st.info;
  const folder = i?.path.replace(/[\\/][^\\/]+$/, '');
  return (
    <Section title="App database" sub="Your data is saved in the app's own SQLite database, owned by the background engine. Every change is written within a moment, in one transaction, so a crash or power cut can't leave it half-saved. It's backed up every day (the last 14 days are kept) and checked for damage on start.">
      {st.phase === 'error' && <p className="small" role="alert" style={{ color: 'var(--expense)', margin: 0 }}>Couldn't save to the database: {st.message}. Your changes are kept in the window and saved on the next try.</p>}
      {i ? (
        <div className="small" style={{ display: 'grid', gap: 4 }}>
          <span><b>{i.records.toLocaleString()}</b> records · {kb(i.bytes)} · health check: <b style={{ color: i.integrity === 'ok' ? 'var(--income)' : 'var(--expense)' }}>{i.integrity === 'ok' ? 'OK' : i.integrity}</b></span>
          <span>Last saved {when(st.lastSaved ?? i.lastWrite)} · moved in {when(i.migratedAt)}</span>
          <span>Last backup: {i.lastBackup ? i.lastBackup.replace('northstar-', '').replace('.db', '') : 'none yet (made on the next check)'} · {i.backups.length} kept</span>
          <span className="muted" style={{ wordBreak: 'break-all' }}>{i.path}</span>
        </div>
      ) : <span className="small muted">{st.phase === 'starting' ? 'Opening…' : 'Not available.'}</span>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <GlassBtn className="btn" onClick={() => void run('Database backed up', async () => { await backupNow(todayISO()); await getMirror()?.refreshInfo(); })}>Back up now</GlassBtn>
        <GlassBtn className="btn" onClick={() => void run('Checked', async () => { await getMirror()?.reconcileNow(); await getMirror()?.refreshInfo(); })}>Check and re-save everything</GlassBtn>
        {folder && <GlassBtn className="btn" onClick={async () => { const { openPath } = await import('@tauri-apps/plugin-opener'); await openPath(folder); }}>Open folder</GlassBtn>}
      </div>
    </Section>
  );
}

/**
 * Phone (or any browser without folder access): use the same vault file through OneDrive.
 * 1. the app's Microsoft client ID (built in, or typed once)  2. sign in  3. pick the folder with the vault.
 */
function OneDrivePanel({ run, connected }: { run: (label: string, fn: () => Promise<unknown>) => Promise<void>; connected: boolean }) {
  const [id, setId] = useState<string | null>(null);
  const [who, setWho] = useState<string | null | undefined>(undefined);
  const [spots, setSpots] = useState<import('../sync/onedrive').VaultSpot[] | null>(null);
  const [typed, setTyped] = useState('');
  const [path, setPath] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    void import('../sync/onedrive').then(async (od) => {
      setId(od.clientId());
      try { const a = await od.signedInAccount(); setWho(a ? a.username || a.name || 'you' : null); } catch (e) { setErr((e as Error).message); setWho(null); }
    });
  }, []);
  useEffect(() => {
    if (!who || connected) return;
    void import('../sync/onedrive').then((od) => od.findVaults()).then(setSpots).catch((e) => setErr((e as Error).message));
  }, [who, connected]);
  if (connected) return null;
  return (
    <Section title="OneDrive (phone)" sub={<>Use the app on your phone with the same data: it reads and writes the vault file the PC keeps in OneDrive. The file is encrypted on your devices with your data password, so Microsoft only stores scrambled data. Step-by-step setup: <a href="https://github.com/Niick-pixel/Banking/blob/main/docs/PHONE.md" target="_blank" rel="noreferrer">docs/PHONE.md</a>.</>}>
      {err && <Pill tone="expense">{err}</Pill>}
      {!id ? (
        <div style={{ display: 'grid', gap: 8 }}>
          <span className="small muted">1 · Paste the Application (client) ID of your Microsoft app registration.</span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input className="input" style={{ flex: '1 1 260px' }} aria-label="Application (client) ID" placeholder="00000000-0000-0000-0000-000000000000" value={typed} onChange={(e) => setTyped(e.target.value)} />
            <GlassBtn className="btn btn-primary" disabled={!/^[0-9a-f-]{36}$/i.test(typed.trim())} onClick={() => void import('../sync/onedrive').then((od) => { od.setClientId(typed); setId(typed.trim()); setWho(null); })}>Save</GlassBtn>
          </div>
        </div>
      ) : who === undefined ? <span className="small muted">Checking sign-in…</span>
        : !who ? <GlassBtn className="btn btn-primary" onClick={() => void run('Opening Microsoft sign-in', () => import('../sync/onedrive').then((od) => od.signIn()))}>Sign in with Microsoft</GlassBtn>
        : (
          <div style={{ display: 'grid', gap: 10 }}>
            <span className="small">Signed in as <b>{who}</b>. Pick the folder that holds your data:</span>
            {spots === null ? <span className="small muted">Looking for <code>aufwind-data.aufwind</code> in your OneDrive…</span>
              : spots.length ? spots.map((sp) => (
                <GlassBtn key={sp.folderId} className="btn btn-primary" onClick={() => void run('Connected to OneDrive', () => connectOneDrive(sp))}>Use OneDrive{sp.folderPath}{sp.modified ? ` · saved ${sp.modified.slice(0, 10)}` : ''}</GlassBtn>
              )) : <span className="small muted">Not found by search yet (new files can take a few minutes to be indexed). Type the folder instead:</span>}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input className="input" style={{ flex: '1 1 220px' }} aria-label="Folder in OneDrive" placeholder="Folder in OneDrive, e.g. Northstar Economy" value={path} onChange={(e) => setPath(e.target.value)} />
              <GlassBtn className="btn" disabled={!path.trim()} onClick={() => void run('Connected to OneDrive', async () => { const od = await import('../sync/onedrive'); const sp = await od.spotByPath(path); if (!sp) throw new Error(`No folder "${path}" in your OneDrive.`); await connectOneDrive(sp); })}>Use this folder</GlassBtn>
            </div>
          </div>
        )}
    </Section>
  );
}

function DataPanel({ run }: { run: (label: string, fn: () => Promise<unknown>) => Promise<void> }) {
  const { engine, status } = useSync();
  const lastBackup = useLastBackup();
  const [backups, setBackups] = useState<string[]>([]);
  const [suggest, setSuggest] = useState<string | null>(null);
  const [needsPerm, setNeedsPerm] = useState(false);
  const health = useHealth();
  const healthAll = useHealthAll();
  const [healthDismissed, setHealthDismissed] = usePref('healthDismissed');
  const dismissedHealth = healthAll.filter((h) => healthDismissed.includes(healthKey(h)));
  useEffect(() => { void suggestedFolder().then(setSuggest); void hasSavedFolderNeedingPermission().then(setNeedsPerm); }, []);
  useEffect(() => { if (engine) void engine.listBackups().then(setBackups); }, [engine, status?.revision]);
  return (
    <>
      <Section title="Data folder" sub={<>Your data is saved as one file, <code>aufwind-data.aufwind</code>, in a folder you choose. Put it in OneDrive and it's backed up and shared between your PCs. Daily backups live in its <code>backups</code> subfolder.</>}>
        {!engine && !needsPerm && (
          isTauri() || (supportsFolderAccess() && !isIOS()) ? (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {suggest && <GlassBtn className="btn btn-primary" onClick={() => void run('Data folder set', () => chooseFolder(suggest))}>Use {suggest}</GlassBtn>}
              <GlassBtn className={`btn ${suggest ? '' : 'btn-primary'}`} onClick={() => void run('Data folder set', () => chooseFolder())}>Choose folder…</GlassBtn>
            </div>
          ) : <Pill tone="debt">This browser can't open a folder: connect OneDrive below instead.</Pill>
        )}
        {needsPerm && <GlassBtn className="btn btn-primary" onClick={() => void run('Reconnected', reconnectFolder)}>Reconnect data folder</GlassBtn>}
        {engine && status && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '6px 16px' }} className="small">
              <span className="muted">Location</span><code style={{ wordBreak: 'break-all' }}>{status.location}</code>
              <span className="muted">Status</span>
              <span>{status.phase === 'locked' ? <Pill tone="debt">Encrypted: enter the password in Security</Pill> : status.phase === 'error' ? <Pill tone="expense">{status.message}</Pill> : status.phase === 'offline' ? <Pill tone="debt">Offline: {status.pending ? `${status.pending} change${status.pending === 1 ? '' : 's'} kept on this device, saved when you're back online` : 'nothing waiting'}</Pill> : status.phase === 'syncing' ? 'Saving…' : status.dirty ? `Changes waiting to save${status.pending ? ` (${status.pending})` : ''}` : <Pill tone="income">✓ Saved {ago(status.lastSyncedAt)}</Pill>}</span>
              <span className="muted">Revision</span><span>{status.revision ?? '—'}{status.lastRemoteDevice && <span className="muted"> · last change from {status.lastRemoteDevice}</span>}</span>
            </div>
            {status.location?.startsWith('OneDrive') && status.encrypted === false && <Pill tone="debt">This vault isn't encrypted. On the PC, set a data password (Settings → Security) so OneDrive only stores scrambled data.</Pill>}
            {status.conflicts.length > 0 && <Pill tone="debt">{status.conflicts.length} record(s) were edited on two devices. The newer edit was kept, and the vault before the merge is in backups.</Pill>}
            {status.conflictedCopies.map((c) => (
              <div key={c} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <Pill tone="debt">OneDrive made a conflict copy: {c}</Pill>
                <GlassBtn className="btn btn-sm" onClick={() => void run('Copy merged', () => engine.mergeConflictedCopy(c))}>Merge it in</GlassBtn>
              </div>
            ))}
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <GlassBtn className="btn" onClick={() => void run('Saved', () => engine.syncNow())}>Save now</GlassBtn>
              {isTauri() && <GlassBtn className="btn" onClick={() => void openDataFolder()}>Open folder</GlassBtn>}
              {status.location?.startsWith('OneDrive') ? <button className="btn btn-ghost" onClick={() => { if (confirm('Stop syncing this device with OneDrive? The data on this device stays.')) void run('OneDrive disconnected', leaveOneDrive); }}>Disconnect OneDrive</button>
                : <button className="btn btn-ghost" onClick={() => void run('Data folder changed', () => chooseFolder())}>Change folder…</button>}
            </div>
          </>
        )}
      </Section>

      {!isTauri() && !(engine && !status?.location?.startsWith('OneDrive')) && <OneDrivePanel run={run} connected={!!engine} />}

      {engine && (
        <Section title="Backups" sub="Kept: the last 30 days, the first of each month for a year, and the last 20 safety copies (before imports, updates, restores). Restoring makes that backup the data on every device; the current data is backed up first.">
          {backups.length === 0 ? <p className="muted" style={{ margin: 0 }}>None yet. The first daily backup appears tomorrow.</p> : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6, maxHeight: 320, overflow: 'auto' }}>
              {backups.map((b) => (
                <li key={b} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                  <span>{backupLabel(b)}</span>
                  <GlassBtn className="btn btn-sm" onClick={() => { if (confirm(`Restore "${backupLabel(b)}" on all devices? Your current data is backed up first.`)) void run('Restored', () => engine.restore(b)); }}>Restore</GlassBtn>
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      <Section title="Backup file" sub="A complete copy of your data in one file, the same format as the data folder. Restoring replaces the data on every synced device; your current data is backed up first when a folder is set.">
        <span className="small muted">{backupAgeText(lastBackup, Date.now())}</span>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <GlassBtn className="btn" onClick={() => void run('Backup saved', downloadBackup)}>Download backup</GlassBtn>
          <label className="btn">Restore from file…<input type="file" accept=".aufwind,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f && confirm(`Replace all current data with "${f.name}"?`)) void run('Restored from file', async () => { const text = await f.text(); const pw = backupIsEncrypted(text) ? prompt('This backup is encrypted. Enter its data password:') ?? '' : undefined; return restoreFromFileText(text, pw); }); e.target.value = ''; }} /></label>
        </div>
      </Section>

      <Section title="Check and repair my data" sub="Finds movements logged before the new counting rules (like a payment to her saved as spending) and shows each change before anything is saved. A backup is made first and the last repair can be undone.">
        <RepairLink />
      </Section>

      <Section title="Report a problem" sub="Copies a short report: app version, record counts, which checks fail and recent errors. It never includes amounts, names, notes or accounts. Paste it in a message and add what happened.">
        <ReportButton />
      </Section>

      <Section title="Import workbook" sub="Bring in the Excel workbook you used before. It's previewed and checked against its own Tracker first, and every import can be undone.">
        <Link to="/import" className="btn" style={{ justifySelf: 'start' }}>Open import…</Link>
      </Section>

      <Section title="Data health" id="health">
        {health.length === 0 ? <Pill tone="income">✓ Nothing to check.{dismissedHealth.length ? ` ${dismissedHealth.length} dismissed.` : ' Totals, funds, debts and statements agree.'}</Pill> : (<>
          <p className="small muted" style={{ margin: 0 }}>Things in your data that look off. Fix them with Go, or Dismiss the ones you know about: a dismissed check comes back only if its numbers change.</p>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 10 }}>
            {health.map((h) => (
              <li key={h.id} style={{ display: 'flex', gap: 10, alignItems: 'baseline' }}>
                <Pill tone={h.level === 'error' ? 'expense' : h.level === 'warn' ? 'debt' : 'neutral'}>{h.level === 'error' ? 'fix' : h.level === 'warn' ? 'check' : 'info'}</Pill>
                <span style={{ flex: 1 }}><b>{h.title}</b><br /><span className="small muted">{h.detail}</span> <Link className="small" to={h.to}>Go →</Link></span>
                <button className="btn btn-sm btn-ghost" onClick={() => void setHealthDismissed([...healthDismissed, healthKey(h)])}>Dismiss</button>
              </li>
            ))}
          </ul>
          <GlassBtn className="btn btn-sm" style={{ justifySelf: 'start' }} onClick={() => void setHealthDismissed([...healthDismissed, ...health.map(healthKey)])}>Dismiss all</GlassBtn>
        </>)}
        {dismissedHealth.length > 0 && <button className="btn btn-sm btn-ghost" style={{ justifySelf: 'start' }} onClick={() => void setHealthDismissed([])}>Show the {dismissedHealth.length} dismissed again</button>}
      </Section>
    </>
  );
}

function RepairLink() {
  const [last, setLast] = useState<string | null>(null);
  useEffect(() => { void lastRepair().then((r) => setLast(r ? `Last repair: ${r.count} movement(s) on ${new Date(r.at).toLocaleDateString()}` : null)); }, []);
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
      <Link to="/repair" className="btn btn-primary">Check and repair…</Link>
      {last && <span className="small muted">{last}</span>}
    </div>
  );
}

function ReportButton() {
  const l = useLedger();
  const health = useHealthAll();
  const [msg, setMsg] = useState('');
  const copy = async () => {
    const info = getMirror()?.status.info;
    const text = reportText({
      version: APP_VERSION,
      platform: isTauri() ? 'Windows app' : navigator.userAgent.includes('Mobile') ? 'phone browser' : 'browser',
      counts: { movements: l?.transactions.length ?? 0, accounts: l?.accounts.length ?? 0, debts: l?.debts.length ?? 0, funds: l?.pots.length ?? 0, rates: l?.rates.length ?? 0 },
      health,
      db: info ? { integrity: info.integrity, records: info.records, lastBackup: info.lastBackup } : undefined,
    });
    try { await navigator.clipboard.writeText(text); setMsg('Copied. Paste it in a message and add what happened.'); }
    catch { await saveFile(`northstar-report-${todayISO()}.txt`, text, 'text/plain'); setMsg('Saved as a text file.'); }
  };
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
      <GlassBtn className="btn" onClick={() => void copy()}>Copy problem report</GlassBtn>
      {msg && <span className="small muted" role="status">{msg}</span>}
    </div>
  );
}

function SecurityPanel() {
  const { engine, status } = useSync();
  return (
    <>
      {engine && status ? <EncryptionPanel /> : <Section title="Encryption" sub="Choose a data folder first (Data & sync); then you can encrypt the data file with a password." ><span /></Section>}
      <LockPanel />
    </>
  );
}

function UpdatesPanel({ onMsg }: { onMsg: (m: string) => void }) {
  const [upd, setUpd] = useState<UpdateInfo | null | 'none' | 'checking'>(null);
  const [pct, setPct] = useState<number | null>(null);
  return (
    <Section title="Updates" sub="Northstar Economy checks for updates on start and every 6 hours. Updates are signed; anything that fails the signature check is discarded. Your data is backed up before installing.">
      <Row label="Installed version"><b>{APP_VERSION}</b></Row>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <GlassBtn className="btn" disabled={upd === 'checking'} onClick={async () => { setUpd('checking'); try { setUpd((await checkForUpdate()) ?? 'none'); } catch (e) { setUpd(null); onMsg(`Update check failed: ${e}`); } }}>Check now</GlassBtn>
        {upd === 'none' && <Pill tone="income">You're on the latest version</Pill>}
        {upd && typeof upd === 'object' && (
          <>
            <Pill tone="savings">Version {upd.version} available</Pill>
            <GlassBtn className="btn btn-primary" disabled={pct !== null} onClick={() => void upd.install(setPct)}>{pct === null ? 'Install & restart' : `Installing ${pct}%`}</GlassBtn>
          </>
        )}
      </div>
      {upd && typeof upd === 'object' && upd.notes && <pre style={{ whiteSpace: 'pre-wrap', font: 'inherit', margin: 0 }} className="small">{upd.notes}</pre>}
    </Section>
  );
}

function HelpPanel() {
  const keys: [string, string][] = [['N', 'Quick add'], ['Ctrl K', 'Search pages and run commands'], ['Esc', 'Close a sheet or dialog'], ['← →', 'Move through the guided tour']];
  return (
    <>
      <Section title="Guided tour" sub="A short walk through every section: what it's for and how to use it.">
        <GlassBtn className="btn btn-primary" style={{ justifySelf: 'start' }} onClick={() => startTour()}>Start the tour</GlassBtn>
      </Section>
      <Section title="Keyboard shortcuts">
        <div style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '8px 18px' }}>
          {keys.map(([k, v]) => <Fragment key={k}><kbd className="kbd">{k}</kbd><span>{v}</span></Fragment>)}
        </div>
      </Section>
      <Section title="About Northstar Economy" sub="Rise on what you already have.">
        <p className="small" style={{ margin: 0 }}>Version {APP_VERSION}{isTauri() ? ' · Windows app' : ' · web'}. Your data stays on your devices and in the folder you choose; nothing is sent anywhere, except asking BCCR or the market-rate service for an exchange rate when you add a dollar expense.</p>
      </Section>
    </>
  );
}

export default function Settings() {
  const loc = useLocation();
  const nav = useNavigate();
  const cats = CATS.filter((c) => !c.desktopOnly || isTauri());
  const fromUrl = new URLSearchParams(loc.search).get('c') as CatId | null;
  const lastCat = readPersisted<CatId>('settings.cat', 'appearance');
  const cat: CatId = loc.hash === '#health' ? 'data' : fromUrl && cats.some((c) => c.id === fromUrl) ? fromUrl : cats.some((c) => c.id === lastCat) ? lastCat : 'appearance';
  useEffect(() => writePersisted('settings.cat', cat), [cat]);
  const [msg, setMsg] = useState('');
  const current = cats.find((c) => c.id === cat)!;

  useEffect(() => { if (loc.hash) setTimeout(() => document.querySelector(loc.hash)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 400); }, [loc.hash]);

  async function run(label: string, fn: () => Promise<unknown>) {
    setMsg('');
    try { await fn(); setMsg(label); } catch (e) { setMsg(`Failed: ${e instanceof Error ? e.message : e}`); }
  }

  return (
    <div className="fit">
      <PageHeader title="Settings" sub={`Northstar Economy ${APP_VERSION}${isTauri() ? ' · Windows app' : ' · web'}`} />
      <div className="settings-layout fill">
        <nav className="glass settings-cats scroll-box" aria-label="Settings categories">
          {cats.map((c) => {
            const Icon = c.icon;
            const active = c.id === cat;
            return (
              <button key={c.id} type="button" className={`settings-cat ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined} onClick={() => { setMsg(''); nav(`/settings?c=${c.id}`, { replace: true }); }}>
                {active && <motion.span layoutId="settings-cat-pill" className="settings-cat-pill" transition={SPRING.snappy} />}
                <Icon size={16} aria-hidden style={{ position: 'relative' }} />
                <span style={{ position: 'relative', display: 'grid' }}>{c.label}<small className="muted">{c.blurb}</small></span>
              </button>
            );
          })}
        </nav>
        <div className="scroll-box" style={{ minWidth: 0, height: '100%', paddingRight: 4 }} tabIndex={0} aria-label={current.label}>
          {msg && <Glass strong pad={12} style={{ marginBottom: 12 }} role="status">{msg}</Glass>}
          {/* v0.61: switches at once (it faded out, then in: a blank gap on every switch). */}
          <div key={cat} className="settings-panel" aria-label={current.label}>
              {cat === 'appearance' && <AppearancePanel />}
              {cat === 'dashboard' && <DashboardPanel />}
              {cat === 'coach' && <CoachPanel />}
              {cat === 'money' && <MoneyPanel />}
              {cat === 'budgets' && <BudgetsPanel />}
              {cat === 'fx' && <FxPanel />}
              {cat === 'notifications' && <><EnginePanel /><NotificationsPanel onMsg={setMsg} /></>}
              {cat === 'bank' && <BankPanel />}
              {cat === 'data' && <><DatabasePanel run={run} /><DataPanel run={run} /></>}
              {cat === 'security' && <SecurityPanel />}
              {cat === 'updates' && <UpdatesPanel onMsg={setMsg} />}
              {cat === 'help' && <HelpPanel />}
          </div>
        </div>
      </div>
    </div>
  );
}
