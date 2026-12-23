// The bridge between React and the liquid glass kit (glass.js / glass.css, kept as delivered).
//
// - glass() on mount, destroy() on unmount: nothing is left behind (no stray <filter>).
// - The map is built one frame after mount, so opening a dialog paints first and doesn't stutter
//   (a dialog-sized map takes ~70 ms to bake the first time; the same size again is free).
// - The app's own settings win over the kit's Windows-only checks:
//     Reduce transparency → no glass at all (the app's solid surfaces stay);
//     Animations off      → no appear() bend.
// - Light or dark text follows the app's theme (data-on), since the kit's default is white text.
import { useEffect, type RefObject } from 'react';
import type { GlassHandle, GlassOptions } from './glass.js';

// The kit reads the browser (CSS.supports, navigator) as soon as it loads, so it's loaded only when the
// first glass appears, in the browser: never in tests or anything else that imports a component.
type Kit = typeof import('./glass.js');
let kit: Kit | null = null;
let loading: Promise<Kit> | null = null;
const loadKit = () => (loading ??= import('./glass.js').then((k) => (kit = k)));

export const GLASS = {
  /** Bars, pills and buttons: the kit's own defaults (liquid glass v2). */
  bar: {} satisfies GlassOptions,
  /** Dialogs, menus and popovers: thicker, frosted in the middle so their text reads (v2 prompt). */
  dialog: { depth: 46, bezel: 38, blur: 18 } satisfies GlassOptions,
};
/** Pieces that hold text to read (dialogs, menus, the toast) get the kit's denser "sheet" fill. */
const isSheet = (o: GlassOptions, el: HTMLElement) => o === GLASS.dialog || el.classList.contains('toast');

const root = () => document.documentElement;
// No glass when the app's Background is Plain, or transparency is reduced (the app's setting or Windows').
const transparencyReduced = () => root().getAttribute('data-backdrop') !== 'glass' || root().getAttribute('data-transparency') === 'reduced' || matchMedia('(prefers-reduced-transparency: reduce)').matches;
const motionOff = () => root().getAttribute('data-motion') === 'off';
const tone = () => (root().getAttribute('data-theme') === 'dark' ? 'dark' : 'light');

const lit = new WeakSet<Element>();
/** The rims catch the pointer, inside the top bar only. The kit's light() re-styles every glass piece under its root
 *  on each mouse move, which re-runs each piece's filter: over a dialog that cost a full refraction per move. */
export function useGlassLight(ref: RefObject<HTMLElement | null>) {
  useEffect(() => { const el = ref.current; if (!el || lit.has(el)) return; lit.add(el); void loadKit().then((k) => k.light(el)); });
}

/** Bending into view re-runs the piece's whole filter on every frame for 0.4 s: only small pieces do it (the
 *  toast, the tab row); dialogs and menus appear at once. */
const SMALL = 90_000; // px², e.g. 450 × 200

/** Turn the element in `ref` into glass while `on` is true. `appear`: bend into view when it mounts.
 *  It follows the app's settings live: Background or Reduce transparency switched in Settings takes
 *  the glass off (or puts it back) at once, and the text follows the theme. */
/** Scrolling anywhere (the page scrolls inside containers, and scroll events don't bubble): for adapt(). */
const anyScroll = { addEventListener: (type: string, fn: EventListener, o?: AddEventListenerOptions) => window.addEventListener(type, fn, { ...o, capture: true }) } as unknown as Window;

/** `adaptive`: small glass that turns light or dark to suit what's under it (content marked with data-tone). */
export function useGlass(ref: RefObject<HTMLElement | null>, opts: GlassOptions, { on = true, appear = false, remount, adaptive = false }: { on?: boolean; appear?: boolean; remount?: unknown; adaptive?: boolean } = {}) {
  useEffect(() => {
    const el = ref.current;
    if (!on || !el) return;
    let g: GlassHandle | null = null;
    let frame = 0;
    let alive = true;
    let adapted = false;
    const off = () => { cancelAnimationFrame(frame); frame = 0; g?.destroy(); g = null; el.classList.remove('lg', 'lg-frost', 'lg-sheet'); delete el.dataset.on; };
    const sync = (first: boolean) => {
      if (transparencyReduced()) { off(); return; }
      el.dataset.on = tone();
      if (g || frame) return;
      const make = () => {
        frame = requestAnimationFrame(() => {
          frame = 0;
          if (!alive || g || transparencyReduced()) return;
          if (isSheet(opts, el)) el.classList.add('lg-sheet');
          g = kit!.glass(el, opts);
          if (first && appear && !motionOff() && el.offsetWidth * el.offsetHeight <= SMALL) g.appear();
          if (adaptive && !adapted) { adapted = true; kit!.adapt(el, anyScroll); }
        });
      };
      if (kit) make(); else { frame = -1; void loadKit().then(() => { frame = 0; if (alive) make(); }); }
    };
    sync(true);
    const mo = new MutationObserver(() => sync(false));
    mo.observe(root(), { attributes: true, attributeFilter: ['data-theme', 'data-transparency', 'data-backdrop'] });
    return () => { alive = false; mo.disconnect(); off(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, on, remount]);
}
