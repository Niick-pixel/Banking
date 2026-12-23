/**
 * Your own accent colour (Theme studio). One colour you pick; the app nudges it lighter in dark mode
 * and darker in light mode until links and the active tab stay readable (4.5:1 on the page), and picks
 * white or black text for anything filled with it. Never used for money in or out.
 */
export type RGB = [number, number, number];

export function hexToRgb(hex: string): RGB | null {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1]!.length === 3 ? m[1]!.split('').map((c) => c + c).join('') : m[1]!;
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
}

const lin = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
export const luminance = ([r, g, b]: RGB) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
export const contrast = (a: RGB, b: RGB) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number]; return (x + 0.05) / (y + 0.05); };
const mix = (a: RGB, b: RGB, t: number): RGB => a.map((v, i) => Math.round(v + (b[i]! - v) * t)) as RGB;

/** The accent as used on a page of colour `page`: moved toward black (light pages) or white (dark pages) until it reads at 4.5:1. */
export function readableAccent(accent: RGB, page: RGB, min = 4.5): RGB {
  const toward: RGB = luminance(page) > 0.4 ? [0, 0, 0] : [255, 255, 255];
  for (let t = 0; t <= 1.0001; t += 0.05) { const c = mix(accent, toward, t); if (contrast(c, page) >= min) return c; }
  return toward;
}

/** Text on a fill of the accent: white or near-black, whichever reads better. */
export const onAccent = (c: RGB) => (contrast(c, [255, 255, 255]) >= contrast(c, [17, 17, 17]) ? '#ffffff' : '#111111');

/** The swatches offered: deep tones first, then soft ones (like a paint chart). */
export const ACCENTS = [
  '#8a5205', '#b07a12', '#a63d1c', '#b4552a', '#8e2a2a', '#b23a5c', '#8a3a7a', '#5b4aa0', '#3b4fb0', '#1f3f78', '#2e6a8a', '#0f6a6a', '#2f6b45', '#6b6a1f', '#3a3a3c',
  '#e9a36a', '#ef8fa8', '#c79ae8', '#93a8f0', '#6fb7e8', '#7ccfb8', '#d8c86a', '#d9d3c7',
];
