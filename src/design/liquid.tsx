// Northstar's bridge to Liquid Glass UI (src/components/liquid-glass, MIT, copied verbatim).
// The kit draws the switches and the slide that confirms a deletion. Panels, bars, buttons and the
// travelling selection pills are CSS (glass.css). Bars, dialogs and menus are the liquid glass kit (lg/).
import { forwardRef, useRef, useSyncExternalStore, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { motion, type Transition } from 'motion/react';
import { GlassSlideToConfirm, setGlassTempo } from '@/components/liquid-glass';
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



// ── Controls ────────────────────────────────────────────────────────────────────────────

/** Kept for the ~40 places that use it: a plain button. The glass look comes from CSS
 *  (styles/glass.css): tinted, blurred and rimmed, drawn by the compositor instead of a WebGL
 *  canvas per button (canvases flashed black while mounting and ran out of GPU contexts). */
export const GlassBtn = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { children?: ReactNode }>(
  function GlassBtn({ children, ...rest }, ref) {
    return <button ref={ref} {...rest}>{children}</button>;
  },
);

/** The selected option's highlight. All pills of one row share a `group`, so when the selection
 *  changes the pill glides (and stretches) from the old option to the new one instead of jumping.
 *  With Liquid glass it is a glass bubble that clears and lifts while it travels. */
export function GlassPill({ group, className, radius = 999 }: { group: string; className: string; radius?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const t: Transition = document.documentElement.getAttribute('data-motion') === 'off' ? { duration: 0 }
    : appMotion === 'quick' ? { type: 'spring', stiffness: 520, damping: 34 }
    : { type: 'spring', stiffness: 260, damping: 30, mass: 0.9 };
  // While it travels it turns to clear, lifted glass (data-moving, glass.css).
  const moving = (on: boolean) => { if (ref.current) { if (on) ref.current.dataset.moving = ''; else delete ref.current.dataset.moving; } };
  return <motion.span ref={ref} layoutId={`pill-${group}`} className={className} style={{ borderRadius: radius }} transition={t} aria-hidden
    onLayoutAnimationStart={() => moving(true)} onLayoutAnimationComplete={() => moving(false)} />;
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

// ── Liquid glass background (Settings → Appearance → Background) ─────────────────────────
// Glass only shows what it is made of when there is something behind it. "Liquid glass" (the
// default) puts a soft wallpaper behind the app and makes panels, bars and buttons frosted glass:
// the liquid glass kit (lg/) on what floats; calm surfaces for content.
const BACKDROP_KEY = 'aufwind.ui.pref.backdrop';
const WALL_KEY = 'aufwind.ui.pref.wallpaper';
export const WALLPAPERS = [
  { id: 'northstar', label: 'Northstar' },
  { id: 'waves', label: 'Waves' },
  { id: 'ribbons', label: 'Ribbons' },
  { id: 'bubbles', label: 'Bubbles' },
  { id: 'blocks', label: 'Blocks' },
  { id: 'fog', label: 'Fog' },
  { id: 'slate', label: 'Slate' },
  { id: 'stone', label: 'Stone' },
  { id: 'aurora', label: 'Aurora' },
  { id: 'peach', label: 'Peach' },
  { id: 'lagoon', label: 'Lagoon' },
  { id: 'lilac', label: 'Lilac' },
  { id: 'mist', label: 'Mist' },
] as const;
export type Wallpaper = (typeof WALLPAPERS)[number]['id'];
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
let backdropOn = read(BACKDROP_KEY) !== '"plain"';
// v0.55: Northstar (night blue and gold, from the star in the logo) is the default, and everyone moves to it once;
// the older wallpapers stay in Settings → Appearance.
const NORTHSTAR_ONCE = 'aufwind.ui.pref.wallpaper.northstar';
let wallpaper: Wallpaper = (read(NORTHSTAR_ONCE) ? WALLPAPERS.find((w) => `"${w.id}"` === read(WALL_KEY))?.id : undefined) ?? 'northstar';
try { if (!read(NORTHSTAR_ONCE)) { localStorage.setItem(NORTHSTAR_ONCE, '1'); localStorage.setItem(WALL_KEY, JSON.stringify('northstar')); } } catch { /* private mode */ }
const backdropSubs = new Set<() => void>();
const mark = () => {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-backdrop', backdropOn ? 'glass' : 'plain');
  document.documentElement.setAttribute('data-wall', wallpaper);
};
mark();
const emit = () => { mark(); backdropSubs.forEach((f) => f()); };
const sub = (f: () => void) => { backdropSubs.add(f); return () => void backdropSubs.delete(f); };

export function setBackdrop(on: boolean) {
  backdropOn = on;
  try { localStorage.setItem(BACKDROP_KEY, JSON.stringify(on ? 'glass' : 'plain')); } catch { /* private mode */ }
  emit();
}
export function setWallpaper(w: Wallpaper) {
  wallpaper = w;
  try { localStorage.setItem(WALL_KEY, JSON.stringify(w)); } catch { /* private mode */ }
  emit();
}
/** True while the liquid glass background is on. */
export const useBackdrop = (): boolean => useSyncExternalStore(sub, () => backdropOn, () => false);
export const useWallpaper = (): Wallpaper => useSyncExternalStore(sub, () => wallpaper, () => 'northstar');

/** The wallpaper behind everything (its colours live in glass.css, per wallpaper and theme). */
export function GlassBackdrop() {
  return <div className="glass-backdrop lg-backdrop" aria-hidden />; // the kit's backdrop role: what the glass bends
}

/**
 * How a piece of glass arrives (v0.57): it drops in squashed and springs to shape, overshooting a touch, like a
 * drop of water landing; its refraction bends in at the same time (useGlass `appear`). `from` says where it comes
 * from (a menu from the bar above it, the Today drawer from the edge). Animations off: it is just there.
 */
export function glassArrive(from: { x?: number; y?: number; scaleX?: number; scaleY?: number }) {
  if (typeof document !== 'undefined' && (document.documentElement.getAttribute('data-motion') === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches)) {
    return { initial: false as const, animate: { x: 0, y: 0, scaleX: 1, scaleY: 1 } };
  }
  return {
    initial: { x: 0, y: 0, scaleX: 1, scaleY: 1, ...from },
    animate: { x: 0, y: 0, scaleX: 1, scaleY: 1, transition: { type: 'spring' as const, stiffness: 430, damping: 22, mass: 0.75 } },
  };
}
