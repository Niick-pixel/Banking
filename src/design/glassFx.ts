// Edge refraction for the CSS liquid glass (glass.css).
//
// Each top-level glass surface blurs what is behind it with `backdrop-filter`. This module adds the
// part that makes it read as glass rather than frosted plastic: near the rim the background is
// pulled in from just outside the edge, the way a thick rounded pane bends light. It is an SVG
// feDisplacementMap whose map is baked per surface size (a small PNG, scaled up by the filter) and
// referenced from CSS as `--lg-refract: url(#…)`. Chromium (Edge WebView2, the desktop app) runs it on
// the GPU; browsers that cannot use SVG in backdrop-filter simply keep the blur.
import { useEffect } from 'react';

/** Surfaces that get refraction: panels, Home cards and tiles, and the top-bar section capsule. */
const SURF = '.glass, .home-card, .h-tile, .top-sections';
const SKIP = '.sidebar, .tabbar, .sheet, .toast';
const NS = 'http://www.w3.org/2000/svg';
const Q = 0.25; // the map is baked at a quarter of the size; the filter stretches it smoothly

let svg: SVGSVGElement | null = null;
const filters = new Map<string, { id: string; uses: number }>();
const tracked = new Map<HTMLElement, string>();
let ro: ResizeObserver | null = null;
let mo: MutationObserver | null = null;
let scanTimer = 0;
let seq = 0;

/** A rounded rectangle's refraction map: R/G hold the x/y offset around 0.5. */
function bake(w: number, h: number, r: number): { href: string; scale: number } | null {
  const mw = Math.max(2, Math.ceil(w * Q));
  const mh = Math.max(2, Math.ceil(h * Q));
  const c = document.createElement('canvas');
  c.width = mw; c.height = mh;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const hx = w / 2, hy = h / 2;
  const rr = Math.min(r, hx, hy);
  const band = Math.min(30, Math.min(hx, hy) * 0.7); // how far in from the rim the bending reaches
  const max = Math.max(3, Math.min(16, band * 0.55)); // strongest pull, at the very edge, in px
  const img = ctx.createImageData(mw, mh);
  for (let y = 0; y < mh; y++) {
    for (let x = 0; x < mw; x++) {
      const px = (x + 0.5) / Q - hx;
      const py = (y + 0.5) / Q - hy;
      // Signed distance to the rounded rectangle and its outward normal.
      const qx = Math.abs(px) - (hx - rr);
      const qy = Math.abs(py) - (hy - rr);
      let nx = 0, ny = 0, inside: number;
      if (qx > 0 && qy > 0) {
        const len = Math.hypot(qx, qy) || 1;
        nx = (qx / len) * Math.sign(px); ny = (qy / len) * Math.sign(py);
        inside = rr - len;
      } else if (qx > qy) { nx = Math.sign(px); inside = rr - qx; } else { ny = Math.sign(py); inside = rr - qy; }
      const t = Math.min(Math.max(1 - inside / band, 0), 1);
      const k = max * t * t * t; // a convex rim: gentle inside, strong at the edge
      const i = (y * mw + x) * 4;
      img.data[i] = Math.round(128 + (nx * k / max) * 127);
      img.data[i + 1] = Math.round(128 + (ny * k / max) * 127);
      img.data[i + 2] = 128;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return { href: c.toDataURL(), scale: max * 2 };
}

function filterFor(w: number, h: number, r: number): string | null {
  const key = `${w}x${h}r${r}`;
  const hit = filters.get(key);
  if (hit) { hit.uses++; return key; }
  const map = bake(w, h, r);
  if (!map || !svg) return null;
  const id = `lgr${++seq}`;
  const f = document.createElementNS(NS, 'filter');
  for (const [k, v] of Object.entries({ id, x: '0', y: '0', width: String(w), height: String(h), filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' })) f.setAttribute(k, v);
  const im = document.createElementNS(NS, 'feImage');
  for (const [k, v] of Object.entries({ href: map.href, x: '0', y: '0', width: String(w), height: String(h), preserveAspectRatio: 'none', result: 'map' })) im.setAttribute(k, v);
  const dm = document.createElementNS(NS, 'feDisplacementMap');
  for (const [k, v] of Object.entries({ in: 'SourceGraphic', in2: 'map', scale: map.scale.toFixed(1), xChannelSelector: 'R', yChannelSelector: 'G' })) dm.setAttribute(k, v);
  f.append(im, dm);
  svg.append(f);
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

function apply(el: HTMLElement) {
  const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
  const old = tracked.get(el);
  if (w < 24 || h < 20) { release(old); tracked.set(el, ''); el.style.removeProperty('--lg-refract'); return; }
  const r = Math.round(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0);
  const key = `${w}x${h}r${r}`;
  if (key === old) return;
  const made = filterFor(w, h, r);
  release(old);
  tracked.set(el, made ?? '');
  const f = made ? filters.get(made) : undefined;
  if (f) el.style.setProperty('--lg-refract', `url(#${f.id})`); else el.style.removeProperty('--lg-refract');
}

function scan() {
  scanTimer = 0;
  for (const [el, key] of tracked) {
    if (!el.isConnected) { ro?.unobserve(el); release(key); tracked.delete(el); }
  }
  document.querySelectorAll<HTMLElement>(SURF).forEach((el) => {
    if (tracked.has(el) || el.closest(SKIP)) return;
    if (el.parentElement?.closest(SURF)) return; // glass inside glass is flat: no refraction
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
  ro = new ResizeObserver((es) => es.forEach((e) => apply(e.target as HTMLElement)));
  mo = new MutationObserver(soon);
  mo.observe(document.body, { childList: true, subtree: true });
  scan();
}

function stop() {
  if (scanTimer) { clearTimeout(scanTimer); scanTimer = 0; }
  ro?.disconnect(); mo?.disconnect(); ro = mo = null;
  for (const el of tracked.keys()) el.style.removeProperty('--lg-refract');
  tracked.clear(); filters.clear();
  svg?.remove(); svg = null;
}

/** Turns edge refraction on while the liquid glass background is on. */
export function useGlassFx(on: boolean) {
  useEffect(() => { if (!on) return; start(); return stop; }, [on]);
}
