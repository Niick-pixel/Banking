// Edge refraction for the CSS liquid glass (glass.css).
//
// Each top-level glass surface blurs what is behind it with `backdrop-filter`. This module adds the
// part that makes it read as glass rather than frosted plastic: near the rim the background is
// pulled in from just outside the edge, the way a thick rounded pane bends light. It is an SVG
// feDisplacementMap whose map is baked per surface size (a small PNG, scaled up by the filter) and
// referenced from CSS as `--lg-refract: url(#…)`. Chromium (Edge WebView2, the desktop app) runs it on
// the GPU; browsers that cannot use SVG in backdrop-filter simply keep the blur.
import { useEffect } from 'react';

/** Surfaces that get refraction, and how frosted their middle is (px of blur). */
const KINDS: [string, number][] = [
  ['.btn, .search-pill, .section-tab, .ask-coach', 6],
  ['.top-sections', 4],
  ['.h-tile', 14],
  ['.glass, .home-card', 16],
  ['.sheet', 26],
];
const SURF = KINDS.map(([q]) => q).join(', ');
// .lg: the liquid glass kit draws it now. The pilot screen (Activity) has kit glass on top and calm content below.
const SKIP = '.sidebar, .tabbar, .sheet-body, .toast, .btn-ghost, .section-tab.active, .lg, main[data-section="activity"]';
const NS = 'http://www.w3.org/2000/svg';
const Q = 0.25; // the map is baked at a quarter of the size; the filter stretches it smoothly
type Kind = 'rim' | 'lens';
let svg: SVGSVGElement | null = null;
const filters = new Map<string, { id: string; uses: number }>();
const tracked = new Map<HTMLElement, string>();
let ro: ResizeObserver | null = null;
let mo: MutationObserver | null = null;
let scanTimer = 0;
let seq = 0;

/** A rounded rectangle's refraction map. R/G: the x/y offset around 0.5. B: how much of the
 *  sharp, bent picture shows (1 at the rim, 0 in the frosted middle).
 *  'rim': only the edge bends. 'lens': the whole shape also magnifies what is under it. */
function bake(w: number, h: number, r: number, kind: Kind): { href: string; scale: number } | null {
  const mw = Math.max(2, Math.ceil(w * Q));
  const mh = Math.max(2, Math.ceil(h * Q));
  const c = document.createElement('canvas');
  c.width = mw; c.height = mh;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const hx = w / 2, hy = h / 2;
  const rr = Math.min(r, hx, hy);
  const band = Math.min(34, Math.min(hx, hy) * 0.8); // how far in from the rim the bending reaches
  const pull = Math.max(4, Math.min(22, band * 0.7)); // strongest pull, at the very edge, in px
  const mag = kind === 'lens' ? 1 - 1 / 1.16 : 0; // lens: 16% magnification
  const n = mw * mh;
  const ox = new Float32Array(n), oy = new Float32Array(n), wt = new Float32Array(n);
  let max = 1;
  for (let y = 0; y < mh; y++) {
    for (let x = 0; x < mw; x++) {
      const px = (x + 0.5) / Q - hx;
      const py = (y + 0.5) / Q - hy;
      // Distance in from the rounded rectangle's edge, and its outward normal.
      const qx = Math.abs(px) - (hx - rr);
      const qy = Math.abs(py) - (hy - rr);
      let nx = 0, ny = 0, inside: number;
      if (qx > 0 && qy > 0) {
        const len = Math.hypot(qx, qy) || 1;
        nx = (qx / len) * Math.sign(px); ny = (qy / len) * Math.sign(py);
        inside = rr - len;
      } else if (qx > qy) { nx = Math.sign(px); inside = rr - qx; } else { ny = Math.sign(py); inside = rr - qy; }
      const t = Math.min(Math.max(1 - inside / band, 0), 1);
      const k = pull * t * t * t; // a convex rim: gentle inside, strong at the edge
      const i = y * mw + x;
      ox[i] = nx * k - px * mag;
      oy[i] = ny * k - py * mag;
      wt[i] = kind === 'lens' ? 1 : Math.min(1, t * 1.6);
      max = Math.max(max, Math.abs(ox[i]!), Math.abs(oy[i]!));
    }
  }
  const img = ctx.createImageData(mw, mh);
  for (let i = 0; i < n; i++) {
    img.data[i * 4] = Math.round(128 + (ox[i]! / max) * 127);
    img.data[i * 4 + 1] = Math.round(128 + (oy[i]! / max) * 127);
    img.data[i * 4 + 2] = Math.round(wt[i]! * 255);
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return { href: c.toDataURL(), scale: max * 2 };
}

const set = (el: Element, attrs: Record<string, string>) => { for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); return el; };

function filterFor(w: number, h: number, r: number, kind: Kind, blur: number): string | null {
  const key = `${kind}${blur}-${w}x${h}r${r}`;
  const hit = filters.get(key);
  if (hit) { hit.uses++; return key; }
  const map = bake(w, h, r, kind);
  if (!map || !svg) return null;
  const id = `lgr${++seq}`;
  const f = set(document.createElementNS(NS, 'filter'), { id, x: '0', y: '0', width: String(w), height: String(h), filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' });
  const el = (tag: string, attrs: Record<string, string>) => f.appendChild(set(document.createElementNS(NS, tag), attrs));
  el('feImage', { href: map.href, x: '0', y: '0', width: String(w), height: String(h), preserveAspectRatio: 'none', result: 'map' });
  // The rim: the page behind, bent, and only lightly softened, so its shapes stay readable.
  el('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale: map.scale.toFixed(1), xChannelSelector: 'R', yChannelSelector: 'G', result: 'bent' });
  if (kind === 'lens') return finish(f, key, id);
  el('feGaussianBlur', { in: 'bent', stdDeviation: '1.2', edgeMode: 'duplicate', result: 'bentSoft' });
  // The middle: frosted.
  el('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: String(blur), edgeMode: 'duplicate', result: 'frost' });
  // Blue channel of the map = how much rim shows.
  el('feColorMatrix', { in: 'map', type: 'matrix', values: '0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 1 0 0', result: 'edge' });
  el('feComposite', { in: 'bentSoft', in2: 'edge', operator: 'in', result: 'rim' });
  const m = el('feMerge', {});
  m.appendChild(set(document.createElementNS(NS, 'feMergeNode'), { in: 'frost' }));
  m.appendChild(set(document.createElementNS(NS, 'feMergeNode'), { in: 'rim' }));
  return finish(f, key, id);
}
function finish(f: Element, key: string, id: string) {
  svg!.append(f);
  filters.set(key, { id, uses: 1 });
  return key;
}

function release(key: string | undefined) {
  if (!key) return;
  const f = filters.get(key);
  if (!f || --f.uses > 0) return;
  filters.delete(key);
  svg?.querySelector(`#${f.id}`)?.remove();
}

const kindOf = new WeakMap<HTMLElement, { kind: Kind; blur: number }>();
const settle = new WeakMap<HTMLElement, number>();
function apply(el: HTMLElement, size?: { w: number; h: number; r: number }) {
  const { w, h, r } = size ?? measure(el);
  const old = tracked.get(el);
  if (w < 16 || h < 16) { release(old); tracked.set(el, ''); el.style.removeProperty('--lg-refract'); return; }
  const { kind, blur } = kindOf.get(el) ?? { kind: 'rim' as Kind, blur: 16 };
  const key = `${kind}${blur}-${w}x${h}r${r}`;
  if (key === old) return;
  const made = filterFor(w, h, r, kind, blur);
  release(old);
  tracked.set(el, made ?? '');
  const f = made ? filters.get(made) : undefined;
  if (f) el.style.setProperty('--lg-refract', `url(#${f.id})`); else el.style.removeProperty('--lg-refract');
}
function measure(el: HTMLElement) {
  return { w: Math.round(el.offsetWidth), h: Math.round(el.offsetHeight), r: Math.round(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0) };
}

// Panes waiting for their refraction are done together, once per frame: every size is read first, then every
// style is written. Measuring and writing one pane at a time made the browser lay the page out again for each
// pane (over a second on a long page).
const pending = new Set<HTMLElement>();
let frame = 0;
function queue(el: HTMLElement) { pending.add(el); if (!frame) frame = requestAnimationFrame(flush); }
function flush() {
  frame = 0;
  const els = [...pending].filter((el) => el.isConnected && tracked.has(el));
  pending.clear();
  const sizes = els.map(measure);
  els.forEach((el, i) => {
    const k = tracked.get(el);
    if (k?.startsWith('~')) { release(k.slice(1)); tracked.set(el, ''); }
    apply(el, sizes[i]);
  });
}

/** Glass that must bend at once (the selection pill, which glides as soon as it appears). */
export function refractNow(el: HTMLElement | null, kind: Kind = 'lens', blur = 0) {
  if (!el) return;
  if (!ro) start();
  if (!ro) return;
  kindOf.set(el, { kind, blur });
  if (!tracked.has(el)) { tracked.set(el, ''); ro.observe(el); }
  apply(el);
}

function scan() {
  scanTimer = 0;
  for (const [el, key] of tracked) {
    if (!el.isConnected) { ro?.unobserve(el); release(key); tracked.delete(el); }
  }
  document.querySelectorAll<HTMLElement>(SURF).forEach((el) => {
    if (tracked.has(el) || el.closest(SKIP)) return;
    if (el.parentElement?.closest('.glass, .home-card, .h-tile')) return; // glass inside glass is flat: no refraction
    const k = KINDS.find(([q]) => el.matches(q));
    kindOf.set(el, { kind: 'rim', blur: k ? k[1] : 16 });
    tracked.set(el, '');
    ro?.observe(el);
  });
}
const soon = () => { if (!scanTimer) scanTimer = window.setTimeout(scan, 120); };

function start() {
  if (svg || typeof ResizeObserver === 'undefined') return;
  svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.setAttribute('aria-hidden', 'true');
  svg.style.position = 'absolute';
  document.body.append(svg);
  // A pane that is growing or shrinking (a month opening) keeps plain blur until it settles, then
  // gets its refraction for the new size: no new map on every frame.
  ro = new ResizeObserver((es) => es.forEach((e) => {
    const el = e.target as HTMLElement;
    if (!tracked.get(el)) { queue(el); return; }
    el.style.removeProperty('--lg-refract');
    clearTimeout(settle.get(el));
    settle.set(el, window.setTimeout(() => { const k = tracked.get(el); if (k && !k.startsWith('~')) tracked.set(el, `~${k}`); queue(el); }, 160));
  }));
  mo = new MutationObserver(soon);
  mo.observe(document.body, { childList: true, subtree: true });
  scan();
}

function stop() {
  if (scanTimer) { clearTimeout(scanTimer); scanTimer = 0; }
  if (frame) { cancelAnimationFrame(frame); frame = 0; } pending.clear();
  ro?.disconnect(); mo?.disconnect(); ro = mo = null;
  for (const el of tracked.keys()) el.style.removeProperty('--lg-refract');
  tracked.clear(); filters.clear();
  svg?.remove(); svg = null;
}

/** Turns edge refraction on while the liquid glass background is on. */
export function useGlassFx(on: boolean) {
  useEffect(() => { if (!on) return; start(); return stop; }, [on]);
}
