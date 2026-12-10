// Northstar's bridge to Liquid Glass UI (src/components/liquid-glass, MIT, copied verbatim).
// The kit draws real refracting glass in WebGL2 behind our own elements. Rule of thumb, from the
// kit's own guidance and Apple's: glass on the controls (tabs, main buttons, switches, the
// slide that confirms a deletion), plain calm panels for the money itself.
import { createContext, forwardRef, useSyncExternalStore, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { GlassLayer, GlassLens, GlassStyles, GlassSlideToConfirm, setGlassTempo } from '@/components/liquid-glass';
import { SPRINGS } from '@/components/liquid-glass/engine';
import { Switch as KitSwitch } from '@/components/liquid-glass/controls/Switch';
import type { MotionPref } from '@/app/theme';

// ── Motion bridge ───────────────────────────────────────────────────────────────────────
// The kit freezes its springs when Windows reports reduced motion. Our Animations setting
// wins instead (Smooth, Quick, Off; only "Like Windows" listens to Windows), so we answer
// the kit's reduced-motion question with the app's own setting.
let appMotion: MotionPref = 'smooth';
const REDUCED = /prefers-reduced-motion\s*:\s*reduce/;
const nativeMatchMedia = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia.bind(window) : null;

function fixedQuery(media: string, matches: boolean): MediaQueryList {
  const noop = () => {};
  return { matches, media, onchange: null, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop, dispatchEvent: () => false } as MediaQueryList;
}

if (nativeMatchMedia) {
  window.matchMedia = (query: string) =>
    appMotion !== 'system' && REDUCED.test(query) ? fixedQuery(query, appMotion === 'off') : nativeMatchMedia(query);
}

/** Windows' own reduced-motion answer, whatever the app setting is. */
export const windowsReducedMotion = () => !!nativeMatchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Called by the theme whenever the Animations setting changes. */
export function setAppMotion(pref: MotionPref) {
  appMotion = pref;
  setGlassTempo(pref === 'quick' ? 'quick' : 'default');
  // Smooth: the lens glides over about twice the kit's time and lands without a bounce.
  // Quick keeps the kit's own spring. (The springs are read on every frame, so this is live.)
  (SPRINGS as unknown as Record<string, { omega: number; zeta: number }>).slide = pref === 'quick' ? KIT_SLIDE : SMOOTH_SLIDE;
}
const KIT_SLIDE = { ...SPRINGS.slide };
const SMOOTH_SLIDE = { omega: 7.5, zeta: 0.86 };


/** True when glass should draw at all (Off keeps the plain look: no canvas, no GPU). */
export const glassOn = () => appMotion !== 'off' && !(appMotion === 'system' && windowsReducedMotion());

// ── Controls ────────────────────────────────────────────────────────────────────────────

/** Our own button with tinted liquid glass inside it: keeps every class, size and handler,
 *  the glass takes the button's CSS background colour (accent or ink) and swells under the pointer. */
export const GlassBtn = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { children?: ReactNode }>(
  function GlassBtn({ children, ...rest }, ref) {
    if (!glassOn()) return <button ref={ref} {...rest}>{children}</button>;
    return (
      <button ref={ref} data-glass-host="" {...rest}>
        <GlassLayer material="tinted" disabled={rest.disabled || !glassOn()} />
        <GlassStyles />
        {children}
      </button>
    );
  },
);

/** A row of options (tabs or a segmented control) with the kit's travelling lens. Put it first in
 *  a `relative isolate` container whose options carry role="tab"/"radio" and whose selected option
 *  holds a `data-glass-highlight` element. */
export function Lens({ value }: { value: string | null }) {
  return <GlassLens value={value} disabled={!glassOn()} />;
}

/** An on/off setting. The kit's switch wants a real colour, not a CSS variable, so we read the accent. */
export function GlassSwitch({ checked, onChange, label, description, disabled, bare }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string; disabled?: boolean; /** The row already shows the label: keep it for screen readers only. */ bare?: boolean }) {
  const accent = typeof document !== 'undefined' ? `rgb(${getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().split(/\s+/).join(',')})` : undefined;
  const sw = <KitSwitch checked={checked} onChange={onChange} label={label} description={description} disabled={disabled} size="sm" color={accent} />;
  return bare ? <span className="lg-switch-bare">{sw}</span> : sw;
}

/** Slide to confirm, for the few actions that cannot be taken back. */
export function SlideToConfirm({ children, onConfirm, successLabel = 'Done' }: { children: string; onConfirm: () => unknown; successLabel?: string }) {
  return (
    <GlassSlideToConfirm onConfirm={onConfirm} pendingLabel="Working" successLabel={successLabel} errorLabel="That didn't work. Try again." fillClassName="slide-fill" className="slide-confirm">
      {children}
    </GlassSlideToConfirm>
  );
}

// ── Colour glass background (Settings → Appearance → Background) ────────────────────────
// Glass panels only show what they are made of when there is colour behind them. This option puts
// a field of flat coloured pills behind the app and makes the panels real frosted glass. To keep
// it fast, the glass only ever looks at that coloured layer: the app's own content is marked
// data-glass-skip, so a data change never makes a panel re-photograph the page (the 38 s import).
const BACKDROP_KEY = 'aufwind.ui.pref.backdrop';
let backdropOn = (() => { try { return localStorage.getItem(BACKDROP_KEY) === '"colour"'; } catch { return false; } })();
const backdropSubs = new Set<() => void>();
const markBackdrop = () => { if (typeof document !== 'undefined') document.documentElement.setAttribute('data-backdrop', backdropOn ? 'colour' : 'plain'); };
markBackdrop();

export function setBackdrop(on: boolean) {
  backdropOn = on;
  try { localStorage.setItem(BACKDROP_KEY, JSON.stringify(on ? 'colour' : 'plain')); } catch { /* private mode */ }
  markBackdrop();
  backdropSubs.forEach((f) => f());
}
/** True while the colour glass background is on (and glass is drawn at all). */
export function useBackdrop(): boolean {
  const on = useSyncExternalStore((f) => { backdropSubs.add(f); return () => void backdropSubs.delete(f); }, () => backdropOn, () => false);
  return on && glassOn();
}
/** Inside a glass panel (or a window): panels nested in it stay plain, so glass never sits on glass. */
export const InGlass = createContext(false);

/** Panels that moved without changing size (a page that finished coming in, content above that
 *  loaded) tell their glass to look again, so the colours behind them line up. */
export function remeasureGlass() {
  document.querySelectorAll('.lg-panel[data-glass-host]').forEach((h) => h.dispatchEvent(new Event('glass-measure')));
}

const PILLS = [
  // [left vw, top vh, width px, height px, colour index]
  [-4, 4, 300, 120, 0], [24, 2, 220, 120, 1], [44, 6, 340, 120, 2], [76, 3, 260, 120, 3],
  [6, 26, 260, 120, 4], [34, 24, 300, 120, 5], [62, 27, 220, 120, 0], [84, 22, 300, 120, 1],
  [-6, 48, 320, 120, 2], [22, 50, 240, 120, 3], [48, 46, 320, 120, 4], [78, 49, 260, 120, 5],
  [8, 72, 240, 120, 1], [32, 70, 340, 120, 0], [64, 73, 260, 120, 2], [88, 69, 220, 120, 4],
  [-2, 92, 300, 120, 5], [30, 94, 260, 120, 3], [56, 91, 320, 120, 1], [84, 93, 260, 120, 0],
] as const;

/** The coloured field behind everything: flat colour and plain DOM only (the glass cannot see gradients, filters or rotation). */
export function GlassBackdrop() {
  return (
    <div className="glass-backdrop" aria-hidden>
      {PILLS.map(([x, y, w, h, c], i) => (
        <span key={i} className={`glass-pill gp${c}`} style={{ left: `${x}vw`, top: `${y}vh`, width: w, height: h }} />
      ))}
    </div>
  );
}
