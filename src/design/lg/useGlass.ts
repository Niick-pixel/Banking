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
const loadKit = () => (loading ??= import('./glass.js').then((k) => ((window as any).__lg = k, kit = k))); // TEMP-LG

export const GLASS = {
  /** Bars, pills and buttons. v0.57: thicker and clearer than the kit's defaults (depth 26, blur 8), so what passes
   *  under the top bar visibly bends at the rims instead of melting into frost. */
  bar: { depth: 34, blur: 4, fringe: .08 } satisfies GlassOptions,
  /** Dialogs, menus and popovers: thicker, frosted in the middle so their text reads (v2 prompt). */
  dialog: { depth: 46, bezel: 38, blur: 18 } satisfies GlassOptions,
  /** The travelling selection of a switch: a clear lens that magnifies a little. The kit's switch thumb
   *  ({ bezel 15, depth 14, zoom .12, fringe .07 }) is made for a 46 px switch; the app's pills are 26–34 px, where
   *  that bent the whole pill and split the words into colours. Scaled to the pill: rim a third of its height. */
  lens: { blur: 0, bezel: 9, depth: 9, zoom: .05, fringe: .025 } satisfies GlassOptions,
};

/** Run `fn` with the kit, loading it on first use. */
export const withKit = (fn: (k: Kit) => void) => { if (kit) fn(kit); else void loadKit().then(fn); };
/** Pieces that hold text to read (dialogs, menus, the toast) get the kit's denser "sheet" fill. */
const isSheet = (o: GlassOptions, el: HTMLElement) => o === GLASS.dialog || el.classList.contains('toast');

const root = () => document.documentElement;
// No glass when the app's Background is Plain, or transparency is reduced (the app's setting or Windows').
export const transparencyReduced = () => root().getAttribute('data-backdrop') !== 'glass' || root().getAttribute('data-transparency') === 'reduced' || matchMedia('(prefers-reduced-transparency: reduce)').matches;
export const motionOff = () => root().getAttribute('data-motion') === 'off';
const tone = () => (root().getAttribute('data-theme') === 'dark' ? 'dark' : 'light');

const lit = new WeakSet<Element>();
/** The rims catch the pointer, inside the top bar only. The kit's light() re-styles every glass piece under its root
 *  on each mouse move, which re-runs each piece's filter: over a dialog that cost a full refraction per move. */
export function useGlassLight(ref: RefObject<HTMLElement | null>) {
  useEffect(() => { const el = ref.current; if (!el || lit.has(el)) return; lit.add(el); void loadKit().then((k) => k.light(el)); });
}

/** Bending into view re-runs the piece's whole filter on every frame for 0.4 s. v0.57: standard dialogs and
 *  menus do it too, as they spring in (glassArrive); measured on the production build it holds 60 fps at these
 *  sizes. Only bigger glass (none today: wide and extra-large dialogs are calm) would skip it. */
const SMALL = 440_000; // px², e.g. a standard 560 × 780 dialog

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
