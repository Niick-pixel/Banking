import { Link, NavLink, useLocation, useOutlet } from 'react-router-dom';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Search, Settings as SettingsIcon, Plus, Sparkles, LayoutDashboard, Gauge, ArrowLeftRight, PieChart, Menu } from 'lucide-react';
import { useSync, chooseFolder, suggestedFolder } from '../sync';
import { isTauri } from '../sync/backends';
import { checkForUpdate, type UpdateInfo } from '../sync/updater';
import { UpdateBanner } from './UpdateBanner';
import { Toast } from '../ui/Sheet';
import { ago } from '../routes/Settings';
import { useCalendar, usePendingReminders } from './useRecurring';
import { usePref } from './prefs';
import { notifyDue, notificationsAllowed, planNative, send } from './reminders';
import { getMirror } from '../db/native';
import { processBankAlerts, useBankAlertSync } from './bankalerts';
import { engineSet, useEngine, windowHidden } from './engine';
import { CommandPalette } from './CommandPalette';
import { todayISO } from '../lib/dates';
import { useQuickAdd } from './QuickAdd';
import { postDueCuotas, postDueRecurring, fixPaydaySavingsRules } from '../db/repo';
import { Aurora, shortMoney } from '../design/components';
import { formatMoney } from '../lib/money';
import { useLedger } from './data';
import { useCoach } from './coach';
import { ALL_PAGES, canonicalPath, SECTIONS, SETTINGS_PATHS, sectionFor } from './nav';
import { GuidedTour } from './Tour';
import { NotificationBell } from './Notifications';
import { FxCalc } from './FxCalc';
import { SPRING, reducedMotion } from '../design/motion';
import { readPersisted, writePersisted, usePersisted } from './persist';
import { GlassBackdrop, GlassBtn, GlassPill, useBackdrop } from '../design/liquid';
import { GLASS, useGlass, useGlassLight } from '../design/lg/useGlass';
import { useTheme } from './theme';

/** Page content fades and rises in; the old page fades out first. */
function AnimatedOutlet() {
  const loc = useLocation();
  const outlet = useOutlet();
  const glass = useBackdrop();
  const rm = reducedMotion();
  // Glass blurs what is behind it. Anything that moves or fades makes the GPU redo that blur on
  // every frame (Budget dropped to ~8 fps), and a fading parent turns glass see-through for a
  // moment. So with glass the panels stand still and only what is inside them comes in (glass.css).
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div key={loc.pathname} className="page-frame"
        initial={glass ? false : rm ? { opacity: 0 } : { opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0, transition: rm ? { duration: 0.12 } : SPRING.soft }}
        exit={glass || rm ? { opacity: glass ? 1 : 0, transition: { duration: glass ? 0 : 0.1 } } : { opacity: 0, y: -10, transition: { duration: 0.16 } }}>
        <div className="page-scroll">{outlet}</div>
      </motion.div>
    </AnimatePresence>
  );
}

/** Tabs for the pages inside the current section. The selection travels as a liquid-glass lens. */
function SectionTabs() {
  const loc = useLocation();
  const s = sectionFor(loc.pathname);
  const bar = useRef<HTMLElement>(null);
  const shown = !!s && s.pages.length >= 2;
  useGlass(bar, GLASS.bar, { on: shown }); // one glass for the row; the selection inside stays its travelling pill
  if (!s || !shown) return null;
  const here = canonicalPath(loc.pathname);
  return (
    <nav ref={bar} className="section-tabs lens-row" role="tablist" aria-label={`${s.label} pages`} data-tour="tabs">
      {s.pages.map((p) => {
        const active = here === p.to;
        return (
          <Link key={p.to} to={p.to} role="tab" aria-selected={active} className={`section-tab ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}>
            {active && <GlassPill group={`tabs-${s.id}`} className="section-tab-pill" />}
            <span className="lens-label">{p.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

/** Top-bar layout: the sections as one row of pills in the middle of the top bar. */
/** What a section's number counts, said on hover. */
const badgeWhy = (id: string, n: number) => id === 'activity' ? `${n} bill${n === 1 ? '' : 's'} waiting for you to confirm (top of Activity)` : id === 'coach' ? `${n} Coach alert${n === 1 ? '' : 's'} worth a look` : `${n} need attention`;

function TopSections({ currentId, badges, entry }: { currentId?: string; badges: Record<string, number>; entry: (s: (typeof SECTIONS)[number]) => string }) {
  const bar = useRef<HTMLElement>(null);
  useGlass(bar, GLASS.bar); // the sections float above the page: one glass bar, the selection keeps its travelling pill
  return (
    <nav ref={bar} className="top-sections lens-row" role="tablist" aria-label="Main" data-tour="sidebar">
      {SECTIONS.map((s) => {
        const active = currentId === s.id;
        const n = badges[s.id] ?? 0;
        return (
          <NavLink key={s.id} to={entry(s)} end role="tab" aria-selected={active} title={s.blurb} className={`top-section ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined} data-tour={`nav-${s.id}`}>
            {active && <GlassPill group="top-sections" className="section-tab-pill" />}
            <span className="lens-label">{s.label}</span>
            {n > 0 && <span className="nav-badge" title={badgeWhy(s.id, n)} aria-label={badgeWhy(s.id, n)}>{n}</span>}
          </NavLink>
        );
      })}
    </nav>
  );
}

export default function Shell() {
  const qa = useQuickAdd();
  const loc = useLocation();
  const { engine, status } = useSync();
  const [suggest, setSuggest] = useState<string | null>(null);
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // When the window is hidden in the tray, a message becomes a Windows notification instead.
  useEffect(() => { const on = (e: Event) => { const msg = (e as CustomEvent<string>).detail; setNote(msg); void windowHidden().then(async (h) => { if (h && (await notificationsAllowed())) await send('Northstar Economy', msg); }); }; window.addEventListener('northstar:toast', on); return () => window.removeEventListener('northstar:toast', on); }, []);
  const [notify] = usePref('notifyBills');
  const [tick, setTick] = useState(0);
  const today = useMemo(() => todayISO(), [tick]); // recomputed on each engine wake-up, so a new day is noticed
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const weekOut = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
  const soon = useCalendar(today, weekOut);
  const pending = usePendingReminders();
  // Desktop: the engine keeps the reminder plan and sends them itself (even with the window closed).
  useEffect(() => { void planNative(soon, pending.length, today, tomorrow, !!notify).then((native) => { if (!native && notify) void notifyDue(soon, pending.length, today, tomorrow); }); }, [notify, soon, pending.length, today, tomorrow]);
  const catchUpRef = useRef<() => void>(() => {});
  useEffect(() => {
    const catchUp = () => {
      void getMirror()?.reconcileNow().catch((e) => getMirror()?.fail(String(e)));
      void processBankAlerts().catch(() => {});
      void postDueCuotas(); void fixPaydaySavingsRules().then(() => postDueRecurring());
    };
    // The background engine decides when (every 15 minutes, after sleep, on a new day, from the tray).
    catchUpRef.current = catchUp;
    void suggestedFolder().then(setSuggest);
  }, []);
  useBankAlertSync();
  useEngine(() => { setTick((n) => n + 1); catchUpRef.current(); }, () => qa.open());
  // The tray icon's tooltip says what's coming up, without opening the window.
  const bills = soon.filter((e) => e.status !== 'posted' && e.status !== 'skipped' && e.tone !== 'info' && e.tone !== 'income');
  const tip = `Northstar Economy · ${bills.length ? `${bills.length} bill${bills.length > 1 ? 's' : ''} in the next 7 days` : 'no bills this week'}${pending.length ? ` · ${pending.length} to confirm` : ''}`;
  useEffect(() => { void engineSet({ tooltip: tip }); }, [tip]);
  useEffect(() => {
    if (!isTauri()) return;
    const run = () => void checkForUpdate().then(setUpdate).catch(() => {});
    const first = setTimeout(run, 8000);
    // Hourly, and whenever the window comes back, so a release shows up the same day it ships.
    const every = setInterval(run, 3600_000);
    const onFocus = () => { if (!document.hidden) run(); };
    document.addEventListener('visibilitychange', onFocus);
    return () => { clearTimeout(first); clearInterval(every); document.removeEventListener('visibilitychange', onFocus); };
  }, []);
  const coach = useCoach();
  const badges: Record<string, number> = { coach: coach?.run?.dispatch.inbox.filter((i) => i.severity === 'warning' || i.severity === 'critical').length ?? 0, activity: pending.length };
  const openPalette = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
  const current = sectionFor(loc.pathname);
  // Each section reopens on the tab you used last (e.g. Activity → Calendar).
  useEffect(() => { if (current && current.pages.some((p) => p.to === loc.pathname)) writePersisted(`lastPage.${current.id}`, loc.pathname); }, [current, loc.pathname]);
  const entry = (s: (typeof SECTIONS)[number]) => { const last = readPersisted<string>(`lastPage.${s.id}`, s.pages[0]!.to); return s.pages.some((p) => p.to === last) ? last : s.pages[0]!.to; };
  const inSettings = SETTINGS_PATHS.includes(loc.pathname);
  const syncDot = !status ? 'var(--text-3)' : status.phase === 'locked' || status.phase === 'syncing' || status.phase === 'offline' || status.dirty ? 'var(--debt)' : status.phase === 'error' ? 'var(--expense)' : 'var(--income)';
  // A dot on Settings only when something needs you: a save problem, a locked file, or no data folder in the desktop app.
  const syncAttention = isTauri() ? (!status || status.phase === 'locked' || status.phase === 'error') : false;
  const syncText = !status ? 'Not saving to a folder' : status.phase === 'locked' ? 'Data file locked' : status.phase === 'error' ? 'Sync problem' : status.phase === 'offline' ? (status.pending ? `Offline · ${status.pending} change${status.pending === 1 ? '' : 's'} waiting` : 'Offline · up to date') : status.phase === 'syncing' || status.dirty ? 'Saving…' : `Saved ${ago(status.lastSyncedAt)}`;

  const glass = useBackdrop();
  // Liquid glass (kit): only the controls that float above the content.
  useGlassLight();
  const { resolved: tone } = useTheme();
  const searchRef = useRef<HTMLButtonElement>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  useGlass(searchRef, GLASS.bar, { on: glass });
  useGlass(toolsRef, GLASS.bar, { on: glass });
  useGlass(addRef, GLASS.bar, { on: glass });
  // Phone: the bottom bar and the + float above the page.
  const tabbarRef = useRef<HTMLElement>(null);
  const fabRef = useRef<HTMLButtonElement>(null);
  useGlass(tabbarRef, GLASS.bar, { on: glass, adaptive: true });
  useGlass(fabRef, GLASS.bar, { on: glass });
  const [layout, setLayout] = usePersisted<'sidebar' | 'top'>('pref.layout', 'sidebar');
  useEffect(() => { const on = (e: Event) => setLayout((e as CustomEvent<'sidebar' | 'top'>).detail); window.addEventListener('northstar:layout', on); return () => window.removeEventListener('northstar:layout', on); }, [setLayout]);
  const tools = (
    <div className="topbar-tools">
      <div ref={toolsRef} className="lg-capsule">
        <Link to="/coach" className="btn ask-coach"><Sparkles size={15} aria-hidden /> Ask Coach</Link>
        <FxCalc /><NotificationBell />
      </div>
      <GlassBtn ref={addRef} className="btn btn-ink lg-tint" aria-label="Add a movement (shortcut N)" data-tour="fab" onClick={() => qa.open()}><Plus size={16} strokeWidth={2.4} aria-hidden /> Add</GlassBtn>
    </div>
  );

  return (
    <>
      <Aurora />
      {glass && <GlassBackdrop />}
      <a href="#main" className="skip-link">Skip to content</a>
      <div className="shell" data-layout={layout}>
        {layout === 'sidebar' && <nav className="glass sidebar" aria-label="Main" data-tour="sidebar">
          <Link to="/" className="brand">
            <img src={`${import.meta.env.BASE_URL}icon.png`} alt="" width={30} height={30} />
            <span>Northstar<small className="brand-tag">Economy · Personal · CRC</small></span>
          </Link>
          <ul className="nav-sections">
            {SECTIONS.map((s) => {
              const active = current?.id === s.id;
              const Icon = s.icon;
              const n = badges[s.id] ?? 0;
              return (
                <li key={s.id}>
                  <NavLink to={entry(s)} end title={s.blurb} className={`nav-item ${active ? 'active' : ''}`} data-tour={`nav-${s.id}`} aria-current={active ? 'page' : undefined}>
                    {active && <GlassPill group="nav" className="nav-pill" radius={12} />}
                    <Icon size={17} strokeWidth={1.9} aria-hidden style={{ position: 'relative' }} />
                    <span style={{ position: 'relative', display: 'grid' }}>{s.label}<small className="nav-blurb">{s.blurb}</small></span>
                    {n > 0 && <span className="nav-badge" title={badgeWhy(s.id, n)} aria-label={badgeWhy(s.id, n)}>{n}</span>}
                  </NavLink>
                </li>
              );
            })}
          </ul>
          <SidebarAccounts syncText={syncText} syncDot={syncDot} />
          <div className="sidebar-bottom">
            <Link to="/settings" title={syncText} className={`nav-item ${inSettings ? 'active' : ''}`} data-tour="settings" aria-current={inSettings ? 'page' : undefined}>
              {inSettings && <GlassPill group="nav" className="nav-pill" radius={12} />}
              <SettingsIcon size={17} strokeWidth={1.9} aria-hidden style={{ position: 'relative' }} />
              <span style={{ position: 'relative', display: 'grid' }}>Settings</span>
              {syncAttention && <span className="sync-dot" style={{ background: syncDot }} title={syncText} role="img" aria-label={syncText} />}
            </Link>
          </div>
        </nav>}
        <main id="main" className="content" data-section={current?.id ?? ''} data-tone={tone}>
          {isTauri() && !engine && !dismissed && (
            <div className="glass glass-strong" style={{ padding: 18, marginBottom: 18, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 240 }}><b>Where should Northstar Economy keep your data?</b><div className="small muted">Pick a folder in OneDrive so it's backed up and shared between your PCs.</div></div>
              {suggest && <GlassBtn className="btn btn-primary" onClick={() => void chooseFolder(suggest)}>Use {suggest}</GlassBtn>}
              <GlassBtn className="btn" onClick={() => void chooseFolder()}>Choose…</GlassBtn>
              <button className="btn btn-ghost btn-sm" onClick={() => setDismissed(true)}>Later</button>
            </div>
          )}
          {layout === 'top' && (
            <header className="topnav">
              <Link to="/" className="brand">
                <img src={`${import.meta.env.BASE_URL}icon.png`} alt="" width={26} height={26} />
                <span>Northstar</span>
              </Link>
              <TopSections currentId={current?.id} badges={badges} entry={entry} />
              {tools}
              <Link to="/settings" title={syncText} aria-label="Settings" className={`btn btn-ghost topnav-settings ${inSettings ? 'active' : ''}`} data-tour="settings" aria-current={inSettings ? 'page' : undefined}>
                <SettingsIcon size={17} strokeWidth={1.9} aria-hidden />
                {syncAttention && <span className="sync-dot" style={{ background: syncDot }} title={syncText} role="img" aria-label={syncText} />}
              </Link>
            </header>
          )}
          <UpdateBanner update={update} />
          <div className="topbar">
            <button ref={searchRef} className="search-pill" onClick={openPalette} data-tour="search" aria-keyshortcuts="Control+K">
              <Search size={15} aria-hidden /><span>Search movements, pages, actions…</span><kbd>Ctrl K</kbd>
            </button>
            <SectionTabs />
            {layout === 'sidebar' && tools}
          </div>
          <AnimatedOutlet />
        </main>
      </div>
      <nav ref={tabbarRef} className="glass tabbar" aria-label="Main (mobile)">
        {/* The phone keeps five: what you check most, then everything else under More. */}
        <NavLink to="/" end className="tab"><LayoutDashboard size={18} aria-hidden />Home</NavLink>
        <NavLink to="/limits" className="tab"><Gauge size={18} aria-hidden />Limits</NavLink>
        <NavLink to="/transactions" className={`tab ${current?.id === 'activity' ? 'active' : ''}`}><ArrowLeftRight size={18} aria-hidden />Activity</NavLink>
        <NavLink to="/tracker" className={`tab ${current?.id === 'budget' ? 'active' : ''}`}><PieChart size={18} aria-hidden />Plan</NavLink>
        <NavLink to="/more" className={`tab ${!['home', 'activity', 'budget'].includes(current?.id ?? '') && loc.pathname !== '/limits' ? 'active' : ''}`}><Menu size={18} aria-hidden />More</NavLink>
      </nav>
      {note && <Toast message={note} onDone={() => setNote(null)} />}
      <CommandPalette pages={ALL_PAGES} />
      <GuidedTour />
      <button ref={fabRef} className="fab fab-mobile lg-tint" aria-label="Quick add (shortcut N)" onClick={() => qa.open()}><Plus size={28} strokeWidth={2.2} /></button>
    </>
  );
}

/** Your main accounts and what's in them, like the bank list at the bottom of a banking app. */
/** "Association - My savings plan (obrero + patronal)" → name "My savings plan", bank "Association"; "BAC Colones (checking)" → "BAC Colones". */
function accountLabel(name: string): { name: string; group?: string } {
  const m = name.match(/^(Association|Asociaci[oó]n)\s*[-–]\s*(.+)$/i);
  const base = (m ? m[2]! : name).replace(/\s*\((checking|savings|ahorro|corriente)\)\s*$/i, '').replace(/\s*\(([^)]*)\)\s*$/, '').trim();
  return { name: base || name, group: m ? 'Association' : undefined };
}

function SidebarAccounts({ syncText, syncDot }: { syncText: string; syncDot: string }) {
  const l = useLedger();
  const all = l.accounts.filter((a) => !a.archived && a.type !== 'receivable')
    .map((a) => ({ a, bal: l.balances.get(a.id)?.total ?? 0 }))
    .filter((x) => x.bal !== 0 || x.a.type !== 'credit_card')
    .sort((x, y) => Number(y.a.isLiquid) - Number(x.a.isLiquid) || Math.abs(y.bal) - Math.abs(x.bal));
  const list = all.slice(0, 5);
  if (!list.length) return null;
  const TYPE: Record<string, string> = { checking: 'Checking', savings: 'Savings', goal_savings: 'Goal savings', cash: 'Cash', credit_card: 'Card', association_voluntary: 'Savings plan', association_cesantia: 'Cesantía', investment: 'Investment', loan_fund: 'Loan fund' };
  const total = all.filter((x) => x.a.currency === 'CRC').reduce((s0, x) => s0 + x.bal, 0);
  const maxAbs = Math.max(1, ...list.map((x) => Math.abs(x.bal)));
  return (
    <div className="side-accounts">
      <div className="side-accounts-h"><span>Accounts</span><Link to="/accounts" aria-label={all.length > list.length ? `All ${all.length} accounts` : "Add or edit accounts"}>{all.length > list.length ? `All ${all.length}` : "+"}</Link></div>
      <ul>
        {list.map(({ a, bal }, i) => {
          const lab = accountLabel(a.name);
          const initials = lab.name.replace(/[^A-Za-zÁÉÍÓÚáéíóúñÑ0-9 ]/g, '').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '•';
          return (
            <li key={a.id}>
              <Link to="/accounts" title={`${a.name}: ${formatMoney(bal, a.currency)}`}>
                <span className={`acc-avatar c${i % 4}`} aria-hidden>{initials}</span>
                <span className="acc-name">
                  <b>{lab.name}</b>
                  <span className="acc-line"><small>{lab.group ? `${lab.group} · ` : ''}{TYPE[a.type] ?? a.type}{a.currency === 'USD' ? ' · USD' : ''}</small><span className={`acc-bal ${bal < 0 ? 'neg' : ''}`}>{shortMoney(bal, a.currency)}</span></span>
                  <span className="acc-meter" aria-hidden><span style={{ width: `${(Math.abs(bal) / maxAbs) * 100}%` }} className={bal < 0 ? 'neg' : ''} /></span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <div className="side-total"><span>Total in colones</span><b className={total < 0 ? 'neg' : ''}>{shortMoney(total)}</b></div>
      <div className="side-sync"><i style={{ background: syncDot }} aria-hidden />{syncText}</div>
    </div>
  );
}
