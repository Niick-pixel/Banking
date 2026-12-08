import { Link, NavLink, useLocation, useOutlet } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Search, Settings as SettingsIcon, Plus, Sparkles } from 'lucide-react';
import { useSync, chooseFolder, suggestedFolder } from '../sync';
import { isTauri } from '../sync/backends';
import { checkForUpdate, type UpdateInfo } from '../sync/updater';
import { Toast } from '../ui/Sheet';
import { ago } from '../routes/Settings';
import { useCalendar, usePendingReminders } from './useRecurring';
import { usePref } from './prefs';
import { notifyDue } from './reminders';
import { CommandPalette } from './CommandPalette';
import { todayISO } from '../lib/dates';
import { useQuickAdd } from './QuickAdd';
import { postDueCuotas, postDueRecurring, fixPaydaySavingsRules } from '../db/repo';
import { Aurora, GlassDefs, shortMoney } from '../design/components';
import { useLedger } from './data';
import { useCoach } from './coach';
import { ALL_PAGES, canonicalPath, SECTIONS, SETTINGS_PATHS, sectionFor } from './nav';
import { GuidedTour } from './Tour';
import { NotificationBell } from './Notifications';
import { FxCalc } from './FxCalc';
import { SPRING, reducedMotion } from '../design/motion';
import { readPersisted, writePersisted } from './persist';

/** Page content fades and rises in; the old page fades out first. */
function AnimatedOutlet() {
  const loc = useLocation();
  const outlet = useOutlet();
  const rm = reducedMotion();
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div key={loc.pathname} className="page-frame"
        initial={rm ? { opacity: 0 } : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0, transition: rm ? { duration: 0.12 } : SPRING.base }}
        exit={rm ? { opacity: 0 } : { opacity: 0, y: -6, transition: { duration: 0.13 } }}>
        <div className="page-scroll">{outlet}</div>
      </motion.div>
    </AnimatePresence>
  );
}

/** Tabs for the pages inside the current section, with a sliding highlight. */
function SectionTabs() {
  const loc = useLocation();
  const s = sectionFor(loc.pathname);
  if (!s || s.pages.length < 2) return null;
  return (
    <nav className="section-tabs" aria-label={`${s.label} pages`} data-tour="tabs">
      {s.pages.map((p) => {
        const active = canonicalPath(loc.pathname) === p.to;
        return (
          <Link key={p.to} to={p.to} className={`section-tab ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}>
            {active && <motion.span layoutId="section-tab-pill" className="section-tab-pill" transition={SPRING.snappy} />}
            <span style={{ position: 'relative' }}>{p.label}</span>
          </Link>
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
  useEffect(() => { const on = (e: Event) => setNote((e as CustomEvent<string>).detail); window.addEventListener('northstar:toast', on); return () => window.removeEventListener('northstar:toast', on); }, []);
  const [notify] = usePref('notifyBills');
  const today = todayISO();
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const weekOut = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
  const soon = useCalendar(today, weekOut);
  const pending = usePendingReminders();
  useEffect(() => { if (notify) void notifyDue(soon, pending.length, today, tomorrow); }, [notify, soon, pending.length, today, tomorrow]);
  useEffect(() => {
    const catchUp = () => { void postDueCuotas(); void fixPaydaySavingsRules().then(() => postDueRecurring()); };
    catchUp(); void suggestedFolder().then(setSuggest);
    const t = setInterval(catchUp, 3600_000); // also catches up when the app stays open past midnight
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!isTauri()) return;
    const run = () => void checkForUpdate().then(setUpdate).catch(() => {});
    const first = setTimeout(run, 8000);
    const every = setInterval(run, 6 * 3600_000);
    return () => { clearTimeout(first); clearInterval(every); };
  }, []);
  const coach = useCoach();
  const badges: Record<string, number> = { coach: coach?.run?.dispatch.inbox.filter((i) => i.severity === 'warning' || i.severity === 'critical').length ?? 0, activity: pending.length };
  const openPalette = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
  const current = sectionFor(loc.pathname);
  // Each section reopens on the tab you used last (e.g. Activity → Calendar).
  useEffect(() => { if (current && current.pages.some((p) => p.to === loc.pathname)) writePersisted(`lastPage.${current.id}`, loc.pathname); }, [current, loc.pathname]);
  const entry = (s: (typeof SECTIONS)[number]) => { const last = readPersisted<string>(`lastPage.${s.id}`, s.pages[0]!.to); return s.pages.some((p) => p.to === last) ? last : s.pages[0]!.to; };
  const inSettings = SETTINGS_PATHS.includes(loc.pathname);
  const syncDot = !status ? 'var(--text-3)' : status.phase === 'locked' || status.phase === 'syncing' || status.dirty ? 'var(--debt)' : status.phase === 'error' ? 'var(--expense)' : 'var(--income)';
  // A dot on Settings only when something needs you: a save problem, a locked file, or no data folder in the desktop app.
  const syncAttention = isTauri() ? (!status || status.phase === 'locked' || status.phase === 'error') : false;
  const syncText = !status ? 'Not saving to a folder' : status.phase === 'locked' ? 'Data file locked' : status.phase === 'error' ? 'Sync problem' : status.phase === 'syncing' || status.dirty ? 'Saving…' : `Saved ${ago(status.lastSyncedAt)}`;

  return (
    <>
      <Aurora />
      <GlassDefs />
      <a href="#main" className="skip-link">Skip to content</a>
      <div className="shell">
        <nav className="glass sidebar" aria-label="Main" data-tour="sidebar">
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
                    {active && <motion.span layoutId="nav-pill" className="nav-pill" transition={SPRING.snappy} />}
                    <Icon size={17} strokeWidth={1.9} aria-hidden style={{ position: 'relative' }} />
                    <span style={{ position: 'relative', display: 'grid' }}>{s.label}<small className="nav-blurb">{s.blurb}</small></span>
                    {n > 0 && <span className="nav-badge" aria-label={`${n} need attention`}>{n}</span>}
                  </NavLink>
                </li>
              );
            })}
          </ul>
          <SidebarAccounts syncText={syncText} syncDot={syncDot} />
          <div className="sidebar-bottom">
            <Link to="/settings" title={syncText} className={`nav-item ${inSettings ? 'active' : ''}`} data-tour="settings" aria-current={inSettings ? 'page' : undefined}>
              {inSettings && <motion.span layoutId="nav-pill" className="nav-pill" transition={SPRING.snappy} />}
              <SettingsIcon size={17} strokeWidth={1.9} aria-hidden style={{ position: 'relative' }} />
              <span style={{ position: 'relative', display: 'grid' }}>Settings</span>
              {syncAttention && <span className="sync-dot" style={{ background: syncDot }} title={syncText} role="img" aria-label={syncText} />}
            </Link>
          </div>
        </nav>
        <main id="main" className="content">
          {isTauri() && !engine && !dismissed && (
            <div className="glass glass-strong" style={{ padding: 18, marginBottom: 18, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 240 }}><b>Where should Northstar Economy keep your data?</b><div className="small muted">Pick a folder in OneDrive so it's backed up and shared between your PCs.</div></div>
              {suggest && <button className="btn btn-primary" onClick={() => void chooseFolder(suggest)}>Use {suggest}</button>}
              <button className="btn" onClick={() => void chooseFolder()}>Choose…</button>
              <button className="btn btn-ghost btn-sm" onClick={() => setDismissed(true)}>Later</button>
            </div>
          )}
          <div className="topbar">
            <button className="search-pill" onClick={openPalette} data-tour="search" aria-keyshortcuts="Control+K">
              <Search size={15} aria-hidden /><span>Search movements, pages, actions…</span><kbd>Ctrl K</kbd>
            </button>
            <SectionTabs />
            <div className="topbar-tools">
              <Link to="/coach" className="btn ask-coach"><Sparkles size={15} aria-hidden /> Ask Coach</Link>
              <FxCalc /><NotificationBell />
              <button className="btn btn-ink" aria-label="Add a movement (shortcut N)" data-tour="fab" onClick={() => qa.open()}><Plus size={16} strokeWidth={2.4} aria-hidden /> Add</button>
            </div>
          </div>
          <AnimatedOutlet />
        </main>
      </div>
      <nav className="glass tabbar" aria-label="Main (mobile)">
        {SECTIONS.map((s) => { const Icon = s.icon; return <NavLink key={s.id} to={entry(s)} end className={`tab ${current?.id === s.id ? 'active' : ''}`}><Icon size={18} aria-hidden />{s.label.split(' ')[0]}</NavLink>; })}
        <NavLink to="/settings" className="tab"><SettingsIcon size={18} aria-hidden />Settings</NavLink>
      </nav>
      {note && <Toast message={note} onDone={() => setNote(null)} />}
      {update && <Toast message={`Update ${update.version} is ready`} action="Install & restart" onAction={() => void update.install()} onDone={() => setUpdate(null)} />}
      <CommandPalette pages={ALL_PAGES} />
      <GuidedTour />
      <button className="fab fab-mobile" aria-label="Quick add (shortcut N)" onClick={() => qa.open()}><Plus size={28} strokeWidth={2.2} /></button>
    </>
  );
}

/** Your main accounts and what's in them, like the bank list at the bottom of a banking app. */
function SidebarAccounts({ syncText, syncDot }: { syncText: string; syncDot: string }) {
  const l = useLedger();
  const list = l.accounts.filter((a) => !a.archived && a.type !== 'receivable')
    .map((a) => ({ a, bal: l.balances.get(a.id)?.total ?? 0 }))
    .filter((x) => x.bal !== 0 || x.a.type !== 'credit_card')
    .sort((x, y) => Number(y.a.isLiquid) - Number(x.a.isLiquid) || Math.abs(y.bal) - Math.abs(x.bal))
    .slice(0, 4);
  if (!list.length) return null;
  const TYPE: Record<string, string> = { checking: 'Checking', savings: 'Savings', goal_savings: 'Goal savings', cash: 'Cash', credit_card: 'Card', association_voluntary: 'Association', association_cesantia: 'Cesantía', investment: 'Investment', loan_fund: 'Loan fund' };
  return (
    <div className="side-accounts">
      <div className="side-accounts-h"><span>Accounts</span><Link to="/accounts" aria-label="All accounts">+</Link></div>
      <ul>
        {list.map(({ a, bal }, i) => (
          <li key={a.id}>
            <Link to="/accounts">
              <span className={`acc-avatar c${i % 4}`} aria-hidden>{a.name.replace(/[^A-Za-zÁÉÍÓÚáéíóúñÑ ]/g, '').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '•'}</span>
              <span className="acc-name"><b>{a.name}</b><small>{TYPE[a.type] ?? a.type}{a.currency === 'USD' ? ' · USD' : ''}</small></span>
              <span className="acc-bal">{shortMoney(bal, a.currency)}</span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="side-sync"><i style={{ background: syncDot }} aria-hidden />{syncText}</div>
    </div>
  );
}
