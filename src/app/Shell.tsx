import { Link, NavLink, useLocation, useOutlet } from 'react-router-dom';
import { ThemeStudio, useThemeStudio } from './ThemeStudio';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { addDays, formatDateCR, todayISO } from '../lib/dates';
import { useQuickAdd } from './QuickAdd';
import { postDueCuotas, postDueRecurring, fixPaydaySavingsRules } from '../db/repo';
import { Aurora, shortMoney } from '../design/components';
import { startCardTint } from '../design/cardTint';
import { formatMoney } from '../lib/money';
import { useLedger } from './data';
import { useCoach } from './coach';
import { ALL_PAGES, SECTIONS, SETTINGS_PATHS, canonicalPath, sectionFor } from './nav';
import { GuidedTour } from './Tour';
import { NotificationBell } from './Notifications';
import { FxCalc } from './FxCalc';
import { PrivacyButton } from './Privacy';
import { readPersisted, writePersisted, usePersisted } from './persist';
import { GlassBackdrop, GlassBtn, GlassPill, useBackdrop } from '../design/liquid';
import { GLASS, useGlass, useGlassLight } from '../design/lg/useGlass';
import { useTheme } from './theme';
import { secBlurb, secLabel, t, useT } from '../i18n';
import { CornerTools, IconNav, SectionTabs, SectionTabsBox, ShellCtx, TabsSlot, TodayDrawer, badgeWhy, useTabsBox, type ShellLayout } from './ShellParts';

/** The current page. It swaps in at once: no fade, no rise, no crossfade (they made every tab change feel slow
    and re-drew the glass on each frame). The loading boundary stays mounted across pages, so React keeps the
    current page on screen until the next one is ready instead of flashing a blank placeholder. */
/** Where a page sits in the app's order: the sections left to right, each section's tabs left to right
    (Settings last). Going to a page further along slides the new one in from the right, going back from the left. */
const PAGE_ORDER = [...SECTIONS.flatMap((s) => s.pages.map((p) => p.to)), ...SETTINGS_PATHS];
const pageIndex = (path: string) => PAGE_ORDER.indexOf(canonicalPath(path));
/** 'right' | 'left' for the page just switched to; nothing on the first page (the app opens at once). Kept in a
    ref so a second render of the same switch gives the same answer. */
function useEnterDirection(path: string): 'right' | 'left' | 'same' | undefined {
  const last = useRef<{ path: string; dir?: 'right' | 'left' | 'same' }>({ path });
  if (last.current.path !== path) {
    const a = pageIndex(last.current.path), b = pageIndex(path);
    last.current = { path, dir: a < 0 || b < 0 || a === b ? 'same' : b > a ? 'right' : 'left' };
  }
  return last.current.dir;
}

function PageOutlet() {
  const loc = useLocation();
  const outlet = useOutlet();
  const enter = useEnterDirection(loc.pathname);
  return (
    <Suspense fallback={<div className="page-frame"><div className="page-scroll"><div className="page-loading" aria-busy="true" /></div></div>}>
      <div key={loc.pathname} className="page-frame" data-enter={enter}><div className="page-scroll">{outlet}</div></div>
    </Suspense>
  );
}

export default function Shell() {
  useT();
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
  useEffect(() => startCardTint(), []); // the wallpaper's colour inside each card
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
  const syncText = !status ? t('sync.none') : status.phase === 'locked' ? t('sync.locked') : status.phase === 'error' ? t('sync.error') : status.phase === 'offline' ? (status.pending ? t.n('sync.offlineWaiting', status.pending) : t('sync.offlineOk')) : status.phase === 'syncing' || status.dirty ? t('sync.saving') : t('sync.saved', { ago: ago(status.lastSyncedAt) });

  const glass = useBackdrop();
  // Liquid glass (kit): only the controls that float above the content.
  const barRef = useRef<HTMLDivElement>(null); // the top bar: where the glass catches the pointer
  useGlassLight(barRef);
  const { resolved: tone } = useTheme();
  const searchRef = useRef<HTMLButtonElement>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  useGlass(toolsRef, GLASS.bar, { on: glass, adaptive: true });
  useGlass(addRef, GLASS.bar, { on: glass });
  // Phone: the bottom bar and the + float above the page.
  const tabbarRef = useRef<HTMLElement>(null);
  const fabRef = useRef<HTMLButtonElement>(null);
  useGlass(tabbarRef, GLASS.bar, { on: glass, adaptive: true });
  useGlass(fabRef, GLASS.bar, { on: glass });
  // v0.50: the centered layout is the default; the sidebar stays one click away in Settings.
  const [layout, setLayout] = usePersisted<ShellLayout>('pref.shell', 'center');
  useEffect(() => { const on = (e: Event) => setLayout((e as CustomEvent<ShellLayout>).detail); window.addEventListener('northstar:layout', on); return () => window.removeEventListener('northstar:layout', on); }, [setLayout]);
  // Page headers that show the section tabs say so; otherwise the shell shows them above the page.
  const [claims, setClaims] = useState(0);
  const claim = useCallback(() => { setClaims((n) => n + 1); return () => setClaims((n) => n - 1); }, []);
  const tabsBox = useTabsBox();
  const shellCtx = useMemo(() => ({ layout, claim, tabsBox }), [layout, claim, tabsBox]);
  const center = layout === 'center';
  // Centered layout: the name and the search are one glass piece (the page scrolls under the bar, so the
  // name can't sit bare on top of the content). The sidebar layout keeps the search pill as its own glass.
  const leftRef = useRef<HTMLDivElement>(null);
  // The page scrolls underneath the top bar (liquid glass v2). The bar's height varies (Sidebar layout's tabs can
  // wrap), so it's measured and handed to CSS as --bar-h: how far the page starts below the top of its scroller.
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const main = mainRef.current; const bar = main?.querySelector<HTMLElement>(':scope > .topnav-c, :scope > .topbar');
    if (!main || !bar) return;
    const measure = () => { const top = main.getBoundingClientRect().top + parseFloat(getComputedStyle(main).paddingTop); main.style.setProperty('--bar-h', `${Math.ceil(bar.getBoundingClientRect().bottom - parseFloat(getComputedStyle(bar).paddingBottom) - top + 6)}px`); }; // to the bottom of its pills, not its padding
    const ro = new ResizeObserver(measure); ro.observe(bar); measure();
    return () => { ro.disconnect(); main.style.removeProperty('--bar-h'); };
  }, [layout]);
  // Only on the desktop: on the phone the search is hidden and the name sits in a header that scrolls away, so it stays plain.
  const [wide, setWide] = useState(() => matchMedia('(min-width: 861px)').matches);
  useEffect(() => { const mq = matchMedia('(min-width: 861px)'); const on = () => setWide(mq.matches); mq.addEventListener('change', on); return () => mq.removeEventListener('change', on); }, []);
  useGlass(leftRef, GLASS.bar, { on: glass && center && wide, adaptive: true, remount: layout });
  useGlass(searchRef, GLASS.bar, { on: glass && !center, adaptive: true, remount: layout });
  const month = useCalendar(today, addDays(today, 31));
  const nextBill = month.find((e) => e.status !== 'posted' && e.status !== 'skipped' && e.tone !== 'info' && e.tone !== 'income');
  const tools = (
    <div className="topbar-tools">
      <div ref={toolsRef} className="lg-capsule">
        <Link to="/coach" className="btn ask-coach"><Sparkles size={15} aria-hidden /> {t('shell.askCoach')}</Link>
        <PrivacyButton /><FxCalc /><NotificationBell />
        {center && (
          <Link to="/calendar" className="status-line" title={syncText}>
            <i className="status-dot" style={{ background: syncDot }} aria-hidden />
            <span>{nextBill ? <>{t('shell.next')} {nextBill.title}{nextBill.amount !== undefined ? ` ${shortMoney(nextBill.amount)}` : ''} · {nextBill.date === today ? t('shell.todayLc') : nextBill.date === tomorrow ? t('shell.tomorrowLc') : formatDateCR(nextBill.date).slice(0, 5)}</> : t('shell.noBillsMonth')}</span>
          </Link>
        )}
      </div>
      <GlassBtn ref={addRef} className="btn btn-ink lg-tint" aria-label={t('shell.addAria')} data-tour="fab" onClick={() => qa.open()}><Plus size={16} strokeWidth={2.4} aria-hidden /> {t('shell.add')}</GlassBtn>
    </div>
  );

  return (
    <>
      <Aurora />
      {glass && <GlassBackdrop />}
      <a href="#main" className="skip-link">{t('shell.skip')}</a>
      <ShellCtx.Provider value={shellCtx}>
      <div className="shell" data-layout={layout}>
        {!center && <nav className="glass sidebar" aria-label={t('shell.main')} data-tour="sidebar">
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
                  <NavLink to={entry(s)} end title={secBlurb(s)} className={`nav-item ${active ? 'active' : ''}`} data-tour={`nav-${s.id}`} aria-current={active ? 'page' : undefined}>
                    {active && <GlassPill group="nav" className="nav-pill" radius={12} />}
                    <Icon size={17} strokeWidth={1.9} aria-hidden style={{ position: 'relative' }} />
                    <span style={{ position: 'relative', display: 'grid' }}>{secLabel(s)}<small className="nav-blurb">{secBlurb(s)}</small></span>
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
              <span style={{ position: 'relative', display: 'grid' }}>{t('shell.settings')}</span>
              {syncAttention && <span className="sync-dot" style={{ background: syncDot }} title={syncText} role="img" aria-label={syncText} />}
            </Link>
          </div>
        </nav>}
        <main ref={mainRef} id="main" className="content" data-section={current?.id ?? ''} data-tone={tone}>
          {isTauri() && !engine && !dismissed && (
            <div className="glass glass-strong" style={{ padding: 18, marginBottom: 18, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 240 }}><b>{t('shell.folderQ')}</b><div className="small muted">{t('shell.folderHint')}</div></div>
              {suggest && <GlassBtn className="btn btn-primary" onClick={() => void chooseFolder(suggest)}>{t('shell.use', { folder: suggest })}</GlassBtn>}
              <GlassBtn className="btn" onClick={() => void chooseFolder()}>{t('shell.choose')}</GlassBtn>
              <button className="btn btn-ghost btn-sm" onClick={() => setDismissed(true)}>{t('shell.later')}</button>
            </div>
          )}
          {center && (
            <header ref={barRef} className="topnav topnav-c" data-tauri-drag-region>
              <div ref={leftRef} className="topnav-left">
                <Link to="/" className="brand" aria-label={t('shell.brandHome')}>
                  <img src={`${import.meta.env.BASE_URL}icon.png`} alt="" width={24} height={24} />
                  <span>Northstar</span>
                </Link>
                <button ref={searchRef} className="search-pill" onClick={openPalette} data-tour="search" aria-keyshortcuts="Control+K">
                  <Search size={14} aria-hidden /><span>{t('shell.search')}</span><kbd>Ctrl K</kbd>
                </button>
              </div>
              <IconNav currentId={current?.id} badges={badges} entry={entry} />
              {tools}
            </header>
          )}
          <UpdateBanner update={update} />
          {!center ? (
            <div ref={barRef} className="topbar" data-tauri-drag-region>
              <button ref={searchRef} className="search-pill" onClick={openPalette} data-tour="search" aria-keyshortcuts="Control+K">
                <Search size={15} aria-hidden /><span>{t('shell.searchLong')}</span><kbd>Ctrl K</kbd>
              </button>
              <SectionTabs />
              {tools}
            </div>
          ) : claims === 0 && <div className="subnav"><TabsSlot /></div>}
          <PageOutlet />
        </main>
      </div>
      {layout === 'center' && <SectionTabsBox box={tabsBox} />}
      <ThemeStudioHost />
      {center && <><CornerTools syncText={syncText} syncDot={syncDot} attention={syncAttention} /><TodayDrawer /></>}
      </ShellCtx.Provider>
      <nav ref={tabbarRef} className="glass tabbar" aria-label={t('shell.mainMobile')}>
        {/* The phone keeps five: what you check most, then everything else under More. */}
        <NavLink to="/" end className="tab"><LayoutDashboard size={18} aria-hidden />{t('nav.home')}</NavLink>
        <NavLink to="/limits" className="tab"><Gauge size={18} aria-hidden />{t('tabbar.limits')}</NavLink>
        <NavLink to="/transactions" className={`tab ${current?.id === 'activity' ? 'active' : ''}`}><ArrowLeftRight size={18} aria-hidden />{t('nav.activity')}</NavLink>
        <NavLink to="/tracker" className={`tab ${current?.id === 'budget' ? 'active' : ''}`}><PieChart size={18} aria-hidden />{t('nav.budget')}</NavLink>
        <NavLink to="/more" className={`tab ${!['home', 'activity', 'budget'].includes(current?.id ?? '') && loc.pathname !== '/limits' ? 'active' : ''}`}><Menu size={18} aria-hidden />{t('tabbar.more')}</NavLink>
      </nav>
      {note && <Toast message={note} onDone={() => setNote(null)} />}
      <CommandPalette pages={ALL_PAGES} />
      <GuidedTour />
      <button ref={fabRef} className="fab fab-mobile lg-tint" aria-label={t('shell.quickAddAria')} onClick={() => qa.open()}><Plus size={28} strokeWidth={2.2} /></button>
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
  useT();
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
      <div className="side-accounts-h"><span>{t('side.accounts')}</span><Link to="/accounts" aria-label={all.length > list.length ? `All ${all.length} accounts` : "Add or edit accounts"}>{all.length > list.length ? `All ${all.length}` : "+"}</Link></div>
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
      <div className="side-total"><span>{t('side.totalCrc')}</span><b className={total < 0 ? 'neg' : ''}>{shortMoney(total)}</b></div>
      <div className="side-sync"><i style={{ background: syncDot }} aria-hidden />{syncText}</div>
    </div>
  );
}

/** The Theme studio window, opened from the corner, Settings or the search palette. */
function ThemeStudioHost() {
  const [open, setOpen] = useThemeStudio();
  return <ThemeStudio open={open} onClose={() => setOpen(false)} />;
}
