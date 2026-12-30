// Liquid selection (v0.57): the travelling "selected" pill of every switch in the app — the section tabs, the
// icon row of sections, Weekly/Monthly, 3 mo/6 mo/12 mo, the chip trays.
//
// It is the kit's own switch behaviour (glass.js glassSwitch) rebuilt for React rows of links and buttons:
// - when the selection changes, the pill lifts into a clear lens (it magnifies and bends what's under it),
//   stretches along the way it moves in proportion to its speed, and springs into place, overshooting a little;
// - it can be dragged: press anywhere on the row and slide, the lens follows the finger, and letting go picks
//   the nearest option (a plain click still works the normal way);
// - rows of different widths, rows that wrap, and rows whose items change width (the icon row shows the
//   current section's name) all work: the pill measures the item it goes to and springs its size too.
//
// The lens is real kit glass only where glass may be: never inside another glass piece (a dialog), never with
// Reduce transparency, Background → Plain or the app's Animations off. There the pill still moves the same way,
// just as a plain pill. Rows that float (the tab row, the icon row) keep their lens built; content rows (chip
// trays in cards and forms) build it as the move starts and take it down when the pill rests, so a page full of
// switches holds no extra glass at rest.
import { useEffect, type RefObject } from 'react';
import { GLASS, motionOff, transparencyReduced, withKit } from './lg/useGlass';
import type { GlassHandle } from './lg/glass.js';

const SELECTED = '[aria-selected="true"], [aria-checked="true"], [aria-current="page"], .active, .on';

export interface LiquidOptions {
  /** 'kept': the thumb is already glass (built by the component with useGlass); 'moving': build it only while it
   *  moves; 'never': a plain pill that moves the same way. */
  lens?: 'kept' | 'moving' | 'never';
}

/* Every switch on screen measures itself in ONE shared frame callback: all reads first, then all writes. Measuring
 * straight from the observers forced a full layout of the half-built page for each switch, many times per page switch
 * (profiled v0.64: ~250 ms of forced layout over four section switches with the CPU slowed 4×). */
type Job = { measure: () => (() => void) | void };
const jobs = new Map<object, Job>();
let batch = 0;
const flush = () => {
  batch = 0;
  const list = [...jobs.values()]; jobs.clear();
  const writes = list.map((j) => j.measure());
  for (const w of writes) w?.();
};
const schedule = (key: object, job: Job) => { jobs.set(key, job); if (!batch) batch = requestAnimationFrame(flush); };

export function useLiquidSwitch(rootRef: RefObject<HTMLElement | null>, { lens = 'moving' }: LiquidOptions = {}) {
  useEffect(() => {
    const root = rootRef.current;
    const thumb = root?.querySelector<HTMLElement>(':scope > .lq-thumb, :scope > .lg-thumb');
    if (!root || !thumb) return;
    const items = () => [...root.querySelectorAll<HTMLElement>('[data-lq]')];
    const box = (n: HTMLElement) => {
      const r = root.getBoundingClientRect(), b = n.getBoundingClientRect();
      // Rects include any scale the row itself is under (the page's slide-in); offsets are what the thumb lives in.
      const k = root.offsetWidth ? r.width / root.offsetWidth : 1;
      return { x: (b.left - r.left) / k, y: (b.top - r.top) / k, w: b.width / k, h: b.height / k };
    };

    // Spring state: position and size of the pill, each with its velocity.
    const s = { x: 0, y: 0, w: 0, h: 0, vx: 0, vy: 0, vw: 0, vh: 0 };
    const goal = { x: 0, y: 0, w: 0, h: 0 };
    let elW = 0, elH = 0; // the element's real size (set to the goal size; the scale makes up the difference)
    let held = false, moved = false, startX = 0, startY = 0, frame = 0, last = 0, now = -1, count = 0;
    let g: GlassHandle | null = null, building = false;
    const insideGlass = () => !!root.parentElement?.closest('.lg');
    const canLens = () => lens !== 'never' && !transparencyReduced() && !motionOff() && !insideGlass();

    const lensOn = () => {
      root.classList.add('lifted');
      if (lens !== 'moving' || g || building || !canLens()) return;
      building = true;
      withKit((k) => { building = false; if (root.classList.contains('lifted') && !g && thumb.isConnected) g = k.glass(thumb, GLASS.lens); });
    };
    const lensOff = () => {
      root.classList.remove('lifted');
      if (g) { g.destroy(); g = null; thumb.classList.remove('lg'); }
    };

    const paint = () => {
      const stretch = Math.min(.28, Math.hypot(s.vx, s.vy) / 5200);
      const lift = root.classList.contains('lifted') && !motionOff() ? 1.1 : 1;
      const along = Math.abs(s.vx) >= Math.abs(s.vy);
      const sx = (s.w / (elW || 1)) * lift * (1 + (along ? stretch : -stretch * .5));
      const sy = (s.h / (elH || 1)) * lift * (1 + (along ? -stretch * .5 : stretch));
      const tx = s.x - (elW * sx - s.w) / 2, ty = s.y - (elH * sy - s.h) / 2;
      thumb.style.transform = `translate(${tx}px, ${ty}px) scale(${sx}, ${sy})`;
    };
    const size = (w: number, h: number) => {
      if (Math.abs(w - elW) < .5 && Math.abs(h - elH) < .5) return;
      elW = w; elH = h; thumb.style.width = `${w}px`; thumb.style.height = `${h}px`;
    };
    const tick = (t: number) => {
      const dt = Math.min(.032, (t - last) / 1000 || .016);
      last = t;
      const k = held ? 900 : 260, d = held ? 52 : 22;
      for (let i = 0; i < 4; i++) {
        for (const [p, v] of [['x', 'vx'], ['y', 'vy'], ['w', 'vw'], ['h', 'vh']] as const) {
          s[v] += ((goal[p] - s[p]) * k - s[v] * d) * dt / 4;
          s[p] += s[v] * dt / 4;
        }
      }
      const rest = !held && (['x', 'y', 'w', 'h'] as const).every((p) => Math.abs(goal[p] - s[p]) < .3) && Math.hypot(s.vx, s.vy, s.vw, s.vh) < 6;
      if (rest) {
        Object.assign(s, goal, { vx: 0, vy: 0, vw: 0, vh: 0 });
        frame = 0; lensOff(); paint(); return;
      }
      paint();
      frame = requestAnimationFrame(tick);
    };
    const run = () => { if (!frame) { last = performance.now(); frame = requestAnimationFrame(tick); } };
    const snap = () => { Object.assign(s, goal, { vx: 0, vy: 0, vw: 0, vh: 0 }); cancelAnimationFrame(frame); frame = 0; lensOff(); paint(); };

    /** Point the pill at the selected item. `animate`: travel there (lifted); otherwise jump. Batched: see schedule. */
    let wantAnimate = false;
    const follow = (animate: boolean) => {
      wantAnimate = wantAnimate || animate;
      schedule(key, { measure: () => { const a = wantAnimate; wantAnimate = false; return measure(a); } });
    };
    const key = {};
    const measure = (animate: boolean): (() => void) | void => {
      if (!root.isConnected) return;
      const list = items(), i = list.findIndex((n) => n.matches(SELECTED));
      // The same row as before? Count the options, not their words: the icon row writes the current section's name
      // into itself, so comparing words made it a "new" row on every click and the pill always jumped.
      const sameRow = list.length === count;
      count = list.length;
      if (i < 0) { now = -1; return () => { thumb.style.visibility = 'hidden'; }; }
      const b = box(list[i]!);
      return () => {
        thumb.style.visibility = '';
        Object.assign(goal, b);
        size(b.w, b.h);
        const changed = i !== now;
        now = i;
        if (!animate || !sameRow || motionOff() || matchMedia('(prefers-reduced-motion: reduce)').matches || !s.w) return snap();
        if (changed) { lensOn(); run(); } else if (!frame) snap();
      };
    };

    const nearest = (cx: number, cy: number) => {
      const list = items();
      let best = 0, bd = Infinity;
      list.forEach((n, i) => { const b = box(n), d = Math.hypot(b.x + b.w / 2 - cx, (b.y + b.h / 2 - cy) * 2); if (d < bd) { bd = d; best = i; } });
      return best;
    };
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const item = (e.target as HTMLElement).closest<HTMLElement>('[data-lq]');
      if (!item || item.matches(':disabled, [aria-disabled="true"]') || now < 0) return;
      held = true; moved = false; startX = e.clientX; startY = e.clientY;
      lensOn(); run();
    };
    const onMove = (e: PointerEvent) => {
      if (!held) return;
      if (!moved && Math.hypot(e.clientX - startX, e.clientY - startY) > 6) { moved = true; root.setPointerCapture(e.pointerId); }
      if (!moved) return;
      const r = root.getBoundingClientRect(), k = root.offsetWidth ? r.width / root.offsetWidth : 1;
      const list = items(), first = box(list[0]!), lastB = box(list[list.length - 1]!);
      goal.x = Math.max(first.x, Math.min(lastB.x + lastB.w - s.w, (e.clientX - r.left) / k - s.w / 2));
      goal.y = Math.max(0, Math.min(root.offsetHeight - s.h, (e.clientY - r.top) / k - s.h / 2));
    };
    const onUp = (e: PointerEvent) => {
      if (!held) return;
      held = false;
      if (moved && e.type === 'pointerup') {
        const i = nearest(goal.x + s.w / 2, goal.y + s.h / 2), list = items();
        if (i !== now) list[i]!.click(); // the item's own handler (a route change, a value change) does the rest
        else follow(true);
        if (i === now) { Object.assign(goal, box(list[i]!)); run(); }
      } else if (moved) { follow(true); Object.assign(goal, box(items()[now]!)); run(); }
      // A plain press: the native click picks it; the observer below moves the pill.
      moved = false;
    };
    // The row reports its own changes: a new selection (aria-*, .active/.on), new items, a resize.
    // Changes to the row itself and to the pill (its 'lifted', its glass class) are ours: ignore them.
    const mo = new MutationObserver((recs) => { if (recs.some((r) => r.target !== root && r.target !== thumb)) follow(true); });
    mo.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-selected', 'aria-checked', 'aria-current', 'class'] });
    const ro = new ResizeObserver(() => { if (!frame) follow(false); });
    ro.observe(root);
    items().forEach((n) => ro.observe(n));
    root.addEventListener('pointerdown', onDown);
    root.addEventListener('pointermove', onMove);
    root.addEventListener('pointerup', onUp);
    root.addEventListener('pointercancel', onUp);
    if (!s.w) thumb.style.visibility = 'hidden'; // until the first batched measure places it
    follow(false);
    return () => {
      mo.disconnect(); ro.disconnect(); cancelAnimationFrame(frame); jobs.delete(key); lensOff();
      root.removeEventListener('pointerdown', onDown); root.removeEventListener('pointermove', onMove);
      root.removeEventListener('pointerup', onUp); root.removeEventListener('pointercancel', onUp);
    };
  }, [rootRef, lens]);
}
