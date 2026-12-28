import { glassArrive } from '../design/liquid';
/**
 * Pieces of the centered layout (v0.50): the section tabs that sit in each page's header, the icon
 * row of sections in the middle of the top bar, the two buttons in the bottom-left corner, and the
 * "Today" drawer on the right edge.
 */
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { CalendarClock, Moon, Palette, SlidersHorizontal, Sun, X } from 'lucide-react';
import { openThemeStudio } from './ThemeStudio';
import { LiquidRow } from '../design/LiquidRow';
import { GLASS, useGlass } from '../design/lg/useGlass';
import { canonicalPath, SECTIONS, SETTINGS_PATHS, sectionFor } from './nav';
import { useTheme } from './theme';
import { useLedger } from './data';
import { useCoach } from './coach';
import { useCalendar, usePendingReminders } from './useRecurring';
import { addDays, formatDateCR, todayISO } from '../lib/dates';
import { formatMoney } from '../lib/money';
import { PaydaySection } from './PaydayRoutine';
import { pageLabel, secBlurb, secLabel, t, useT } from '../i18n';

export type ShellLayout = 'center' | 'sidebar';
/** The layout in use, and a way for page headers to say "I show the section tabs" (so the shell doesn't). */
export const ShellCtx = createContext<{ layout: ShellLayout; claim: () => () => void; tabsBox?: HTMLElement }>({ layout: 'sidebar', claim: () => () => {} });

/** Tabs for the pages inside the current section. The selection travels as a liquid-glass lens. */
export function SectionTabs() {
  useT();
  const loc = useLocation();
  const s = sectionFor(loc.pathname);
  if (!s || s.pages.length < 2) return null;
  const here = canonicalPath(loc.pathname);
  // One floating liquid row (LiquidRow): the selection is a lens that travels, stretches and springs to the tab.
  return (
    <LiquidRow as="nav" floating className="section-tabs" role="tablist" aria-label={t('shell.tabsOf', { section: secLabel(s) })} data-tour="tabs">
      {s.pages.map((p) => {
        const active = here === p.to;
        return (
          <Link key={p.to} to={p.to} role="tab" data-lq aria-selected={active} className={`section-tab ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}>
            <span className="lens-label">{pageLabel(p)}</span>
          </Link>
        );
      })}
    </LiquidRow>
  );
}

/** In the centered layout, a page header shows its section's tabs on the right, before its own buttons.
    The tabs aren't the page's own: the shell keeps ONE tab row alive across pages (SectionTabsBox) and it is
    moved into this slot. So a tab change doesn't rebuild the glass or remount the row (which flickered); the
    selection just slides to the new tab. */
export function HeadTabs() {
  const { layout, claim } = useContext(ShellCtx);
  useLayoutEffect(() => (layout === 'center' ? claim() : undefined), [layout, claim]);
  return layout === 'center' ? <TabsSlot /> : null;
}

/** Where the shell's tab row goes: an empty box that the row's container is moved into. */
export function TabsSlot() {
  const { tabsBox } = useContext(ShellCtx);
  const slot = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = slot.current;
    if (!el || !tabsBox) return;
    el.appendChild(tabsBox);
    return () => { if (tabsBox.parentNode === el) el.removeChild(tabsBox); };
  }, [tabsBox]);
  return <span ref={slot} className="tabs-slot" />;
}

/** The one tab row of the centered layout, rendered into a container that lives outside any page. */
export function useTabsBox() {
  return useMemo(() => Object.assign(document.createElement('span'), { className: 'tabs-box' }), []);
}
export function SectionTabsBox({ box }: { box: HTMLElement }) {
  return createPortal(<SectionTabs />, box);
}

/** What a section's number counts, said on hover. */
export const badgeWhy = (id: string, n: number) => id === 'activity' ? t.n('shell.badge.bills', n) : id === 'coach' ? t.n('shell.badge.coach', n) : `${n}`;

/** The sections as icons in one capsule; the current one also shows its name. */
export function IconNav({ currentId, badges, entry }: { currentId?: string; badges: Record<string, number>; entry: (s: (typeof SECTIONS)[number]) => string }) {
  useT();
  return (
    <LiquidRow as="nav" floating adaptive className="icon-nav" aria-label={t('shell.main')} data-tour="sidebar">
      {SECTIONS.map((s) => {
        const active = currentId === s.id;
        const n = badges[s.id] ?? 0;
        const Icon = s.icon;
        return (
          <NavLink key={s.id} to={entry(s)} end data-lq title={`${secLabel(s)}: ${secBlurb(s)}`} aria-label={n ? `${secLabel(s)}, ${badgeWhy(s.id, n)}` : secLabel(s)}
            className={`icon-nav-item ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined} data-tour={`nav-${s.id}`}>
            <Icon size={17} strokeWidth={1.9} aria-hidden />
            {active && <span className="icon-nav-label">{secLabel(s)}</span>}
            {n > 0 && <span className="icon-nav-badge" aria-hidden>{n > 9 ? '9+' : n}</span>}
          </NavLink>
        );
      })}
    </LiquidRow>
  );
}

/** Bottom-left corner: light/dark, and Settings (with a dot when saving needs you). */
export function CornerTools({ syncText, syncDot, attention }: { syncText: string; syncDot: string; attention: boolean }) {
  const { resolved, setTheme } = useTheme();
  const t = useT();
  const loc = useLocation();
  const inSettings = SETTINGS_PATHS.includes(loc.pathname);
  const dark = resolved === 'dark';
  return (
    <div className="corner-tools">
      <button type="button" className="corner-btn" onClick={() => setTheme(dark ? 'light' : 'dark')} aria-label={dark ? t('shell.toLight') : t('shell.toDark')} title={dark ? t('shell.light') : t('shell.dark')}>
        {dark ? <Sun size={16} aria-hidden /> : <Moon size={16} aria-hidden />}
      </button>
      <button type="button" className="corner-btn" onClick={openThemeStudio} aria-label={t('shell.themeStudio')} title={t('shell.themeStudio')}>
        <Palette size={16} aria-hidden />
      </button>
      <Link to="/settings" className={`corner-btn ${inSettings ? 'active' : ''}`} aria-label={t('shell.settings')} title={`${t('shell.settings')} · ${syncText}`} data-tour="settings" aria-current={inSettings ? 'page' : undefined}>
        <SlidersHorizontal size={16} aria-hidden />
        {attention && <span className="sync-dot" style={{ background: syncDot }} role="img" aria-label={syncText} />}
      </Link>
    </div>
  );
}

/** The right edge: a "Today" tab that opens what today holds. */
export function TodayDrawer() {
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const tab = useRef<HTMLButtonElement>(null);
  const t = useT();
  useGlass(panel, GLASS.dialog, { on: open, appear: true });
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); tab.current?.focus(); } };
    const onDown = (e: MouseEvent) => { if (!panel.current?.contains(e.target as Node) && !tab.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('keydown', onKey); window.addEventListener('mousedown', onDown);
    queueMicrotask(() => panel.current?.querySelector<HTMLElement>('button, a')?.focus());
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('mousedown', onDown); };
  }, [open]);
  return (
    <>
      <button ref={tab} type="button" className="today-tab" aria-expanded={open} aria-controls="today-panel" onClick={() => setOpen((x) => !x)}>{t('today.tab')}</button>
      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div ref={panel} id="today-panel" role="dialog" aria-label={t('today.tab')} className="glass glass-strong today-panel"
              {...glassArrive({ x: 36, scaleX: 0.86, scaleY: 0.97 })} exit={{ x: 24, scaleX: 0.94, opacity: 0, transition: { duration: 0.12 } }}>
              <TodayBody onClose={() => setOpen(false)} />
            </motion.div>
          )}
        </AnimatePresence>, document.body)}
    </>
  );
}

function TodayBody({ onClose }: { onClose: () => void }) {
  const l = useLedger();
  const t = useT();
  const coach = useCoach();
  const today = todayISO();
  const pending = usePendingReminders();
  const week = useCalendar(today, addDays(today, 7));
  const due = week.filter((e) => e.status !== 'posted' && e.status !== 'skipped' && e.tone !== 'info' && e.tone !== 'income').slice(0, 6);
  let spent = 0, n = 0;
  for (const t of l.transactions) {
    if (t.date < today) break; // newest first
    if (t.date === today && t.kind === 'expense' && t.currency === 'CRC') { spent += t.amount; n++; }
  }
  const safe = coach?.run?.safe;
  const Row = ({ k, v, sub }: { k: ReactNode; v: ReactNode; sub?: ReactNode }) => <div className="today-row"><span>{k}{sub && <small>{sub}</small>}</span><b className="money">{v}</b></div>;
  return (
    <>
      <div className="today-head">
        <div><div className="label">{t('today.tab')}</div><h2>{formatDateCR(today)}</h2></div>
        <button className="btn btn-ghost btn-sm" aria-label={t('common.close')} onClick={onClose}><X size={16} aria-hidden /></button>
      </div>
      <Row k={t('today.spent')} v={formatMoney(spent, 'CRC')} sub={t.n('common.movements', n)} />
      {safe && <Row k={t('today.safe')} v={formatMoney(safe.value, 'CRC')} sub={t('today.until', { date: formatDateCR(safe.until) })} />}
      <PaydaySection onClose={onClose} />
      <div className="today-sec">
        <div className="label">{t('today.toConfirm')} · {pending.length}</div>
        {pending.length === 0 ? <p className="small muted">{t('today.nothingWaiting')}</p>
          : <Link className="btn btn-sm" to="/calendar" onClick={onClose}>{t.n('today.checkBills', pending.length)}</Link>}
      </div>
      <div className="today-sec">
        <div className="label">{t('today.due7')}</div>
        {due.length === 0 ? <p className="small muted">{t('today.noBills')}</p> : (
          <ul className="today-list">
            {due.map((e, i) => <li key={i}><CalendarClock size={14} aria-hidden /><span>{e.title}<small>{e.date === today ? t('common.today') : formatDateCR(e.date)}</small></span>{e.amount !== undefined && <b className="money">{formatMoney(e.amount, 'CRC')}</b>}</li>)}
          </ul>
        )}
        <Link to="/calendar" className="small" onClick={onClose}>{t('today.openCalendar')}</Link>
      </div>
    </>
  );
}
