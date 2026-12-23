/**
 * Theme studio (v0.51): every part of the look in one window, with a live preview. Each change shows at
 * once, across the app behind the window too, and is kept the moment you make it. "Looks" save the
 * whole combination (theme, mode, accent, glass, type, size, wallpaper) to put back on in one click.
 * Everything here is per device, like the rest of Appearance.
 */
import { useEffect, useMemo, useState } from 'react';
import { Check, X } from 'lucide-react';
import { Sheet } from '../ui/Sheet';
import { FONTS, PALETTES, useTheme, type Appearance, type FontId, type ThemeId } from './theme';
import { ACCENTS } from '../design/accent';
import { setBackdrop, setWallpaper, useBackdrop, useWallpaper, WALLPAPERS, type Wallpaper } from '../design/liquid';
import { useLedger } from './data';
import { usePendingReminders } from './useRecurring';
import { Segmented, shortMoney } from '../design/components';
import { formatMoney } from '../lib/money';
import { isTauri } from '../sync/backends';

type Glass = 'liquid' | 'frosted' | 'solid' | 'plain';
interface Look { name: string; palette: ThemeId; mode: Appearance['mode']; accent: string | null; font: FontId; uiScale: number; glass: Glass; wallpaper: Wallpaper }
const LOOKS_KEY = 'aufwind.looks';
const readLooks = (): Look[] => { try { return JSON.parse(localStorage.getItem(LOOKS_KEY) ?? '[]') as Look[]; } catch { return []; } };

/** Starting points: a theme with the glass, type and accent that suit it. Your size and wallpaper stay. */
const STARTS: { name: string; blurb: string; palette: ThemeId; mode: Appearance['mode']; glass: Glass; font: FontId }[] = [
  { name: 'The original', blurb: 'Studio and liquid glass', palette: 'studio', mode: 'auto', glass: 'liquid', font: 'theme' },
  { name: 'The ledger book', blurb: 'Ink blue, ruled and serif', palette: 'ledger', mode: 'light', glass: 'plain', font: 'serif' },
  { name: 'Quiet focus', blurb: 'Soft grey, drawn solid', palette: 'graphite', mode: 'light', glass: 'solid', font: 'system' },
  { name: 'Clean desk', blurb: 'White, the system face', palette: 'studio', mode: 'light', glass: 'plain', font: 'system' },
  { name: 'After hours', blurb: 'Dark ink-blue glass', palette: 'ledger', mode: 'dark', glass: 'liquid', font: 'theme' },
  { name: 'Long session', blurb: 'Dark, warm and frosted', palette: 'terracotta', mode: 'dark', glass: 'frosted', font: 'humanist' },
];
const SIZES = [{ v: 0, label: 'Auto' }, { v: 0.9, label: 'S' }, { v: 1, label: 'M' }, { v: 1.12, label: 'L' }, { v: 1.25, label: 'XL' }];
const GLASS_OPTS: { v: Glass; label: string; hint: string }[] = [
  { v: 'liquid', label: 'Liquid', hint: 'Real glass on what floats, crisp text' },
  { v: 'frosted', label: 'Frosted', hint: 'Softer, blurred panels' },
  { v: 'solid', label: 'Solid', hint: 'The wallpaper stays, every panel is opaque' },
  { v: 'plain', label: 'Plain', hint: 'No wallpaper, calm grey page' },
];

export function useThemeStudio() {
  const [open, setOpen] = useState(false);
  useEffect(() => { const on = () => setOpen(true); window.addEventListener('northstar:theme-studio', on); return () => window.removeEventListener('northstar:theme-studio', on); }, []);
  return [open, setOpen] as const;
}
export const openThemeStudio = () => window.dispatchEvent(new Event('northstar:theme-studio'));

export function ThemeStudio({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { appearance: a, set, resolved } = useTheme();
  const backdrop = useBackdrop();
  const wall = useWallpaper();
  const glass: Glass = !backdrop ? 'plain' : a.transparency === 'reduced' ? 'solid' : a.transparency === 'frosted' ? 'frosted' : 'liquid';
  const setGlass = (g: Glass) => { setBackdrop(g !== 'plain'); if (g !== 'plain') set({ transparency: g === 'solid' ? 'reduced' : g === 'frosted' ? 'frosted' : 'auto' }); };
  const [looks, setLooks] = useState<Look[]>(readLooks);
  const [name, setName] = useState('');
  const saveLooks = (l: Look[]) => { setLooks(l); try { localStorage.setItem(LOOKS_KEY, JSON.stringify(l)); } catch { /* private mode */ } };
  const current: Look = { name: '', palette: a.palette, mode: a.mode, accent: a.accent, font: a.font, uiScale: a.uiScale, glass, wallpaper: wall };
  const wear = (l: Omit<Look, 'name'>) => { set({ palette: l.palette, mode: l.mode, accent: l.accent, font: l.font, uiScale: l.uiScale }); setGlass(l.glass); if (l.wallpaper) setWallpaper(l.wallpaper); };
  const same = (l: Look) => l.palette === a.palette && l.mode === a.mode && l.accent === a.accent && l.font === a.font && l.uiScale === a.uiScale && l.glass === glass && l.wallpaper === wall;
  const fontName = FONTS.find((f) => f.id === a.font)?.label ?? '';
  const pal = PALETTES.find((p) => p.id === a.palette)!;
  const theme = (id: ThemeId) => PALETTES.find((p) => p.id === id)!;

  return (
    <Sheet open={open} onClose={onClose} wide title="Theme studio" caption="Every change shows at once, across the app behind this window too, and is kept the moment you make it."
      actions={<button type="button" className="btn btn-primary btn-sm" data-autofocus onClick={onClose}>Done</button>}>
      <div className="ts-grid">
        <div className="ts-left">
          <section className="ts-sec" aria-labelledby="ts-start">
            <div className="ts-h"><b id="ts-start">Starting points</b><span>A theme with the glass, type and mode that suit it. Your size and wallpaper stay.</span></div>
            <div className="ts-starts">
              {STARTS.map((st) => {
                const p = theme(st.palette); const sw = st.mode === 'dark' ? p.dark : p.light;
                const on = a.palette === st.palette && a.mode === st.mode && glass === st.glass && a.font === st.font && !a.accent;
                return (
                  <button key={st.name} type="button" className={`ts-start ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => wear({ ...current, palette: st.palette, mode: st.mode, glass: st.glass, font: st.font, accent: null })}>
                    <span className="ts-chip" style={{ background: sw[0] }} aria-hidden><i style={{ background: sw[1] }} /><em style={{ background: sw[2] }} /></span>
                    <span><b style={{ fontFamily: FONTS.find((f) => f.id === st.font)?.stack }}>{st.name}</b><small>{st.blurb}</small></span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="ts-sec" aria-labelledby="ts-theme">
            <div className="ts-h"><b id="ts-theme">Theme</b><span>{pal.blurb}. Every theme has a light and a dark side.</span></div>
            <Segmented<Appearance['mode']> label="Mode" value={a.mode} onChange={(mode) => set({ mode })} options={[{ value: 'auto', label: 'Match Windows' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />
            <div className="ts-themes" role="radiogroup" aria-label="Theme">
              {PALETTES.map((p) => {
                const sw = resolved === 'dark' ? p.dark : p.light; const on = a.palette === p.id;
                return (
                  <button key={p.id} type="button" role="radio" aria-checked={on} className={`ts-theme ${on ? 'on' : ''}`} onClick={() => set({ palette: p.id })}>
                    <span className="ts-swatch" style={{ background: sw[0] }} aria-hidden>
                      <span style={{ background: sw[1], borderColor: `${sw[3]}22` }}><i style={{ background: sw[3] }} /><i style={{ background: sw[3], width: '40%', opacity: 0.5 }} /><em style={{ background: sw[2] }} /></span>
                      <u style={{ background: sw[2] }} />
                    </span>
                    <span className="ts-theme-name">{p.name}{on && <Check size={14} aria-hidden />}</span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="ts-sec" aria-labelledby="ts-accent">
            <div className="ts-h"><b id="ts-accent">Accent</b><span>Links, the active tab, focus rings. Never the colour of money in or out. Made readable in light and dark.</span></div>
            <div className="ts-accents" role="radiogroup" aria-label="Accent">
              <button type="button" role="radio" aria-checked={!a.accent} className={`ts-acc-theme ${!a.accent ? 'on' : ''}`} onClick={() => set({ accent: null })}>The theme's</button>
              {ACCENTS.map((c) => <button key={c} type="button" role="radio" aria-checked={a.accent === c} aria-label={`Accent ${c}`} title={c} className={`ts-dot ${a.accent === c ? 'on' : ''}`} style={{ background: c }} onClick={() => set({ accent: c })} />)}
              <label className="ts-any">Any <input type="color" value={a.accent ?? `#${pal.light[2]!.replace('#', '')}`} onChange={(e) => set({ accent: e.target.value })} aria-label="Any accent colour" /></label>
            </div>
          </section>

          <div className="ts-two">
            <section className="ts-sec" aria-labelledby="ts-glass">
              <div className="ts-h"><b id="ts-glass">Glass</b><span>{GLASS_OPTS.find((g) => g.v === glass)?.hint}</span></div>
              <Segmented<Glass> label="Glass" value={glass} onChange={setGlass} options={GLASS_OPTS.map((g) => ({ value: g.v, label: g.label }))} />
            </section>
            <section className="ts-sec" aria-labelledby="ts-size">
              <div className="ts-h"><b id="ts-size">Size</b><span>{isTauri() ? 'Every bit of text, everywhere' : 'In the Windows app; here use Ctrl + / −'}</span></div>
              <Segmented label="Size" value={String(a.uiScale)} onChange={(v) => set({ uiScale: Number(v) })} options={SIZES.map((z) => ({ value: String(z.v), label: z.label }))} />
            </section>
          </div>

          <section className="ts-sec" aria-labelledby="ts-type">
            <div className="ts-h"><b id="ts-type">Type</b><span>Faces already on this computer, so nothing is downloaded. Where one is missing, the next closest is used.</span></div>
            <div className="ts-fonts" role="radiogroup" aria-label="Type">
              {FONTS.map((f) => <button key={f.id} type="button" role="radio" aria-checked={a.font === f.id} className={`ts-font ${a.font === f.id ? 'on' : ''}`} style={{ fontFamily: f.stack }} onClick={() => set({ font: f.id })}>{f.label} <span className="money">₡1.5M</span></button>)}
            </div>
          </section>
        </div>

        <div className="ts-right">
          <Preview />
          {backdrop && (
            <section className="ts-sec" aria-labelledby="ts-wall">
              <div className="ts-h"><b id="ts-wall">Wallpaper</b><span>What the glass looks through.</span></div>
              <div className="wall-picker" role="radiogroup" aria-label="Wallpaper">
                {WALLPAPERS.map((w) => (
                  <button key={w.id} type="button" role="radio" aria-checked={wall === w.id} className={`wall-swatch ${wall === w.id ? 'on' : ''}`} onClick={() => setWallpaper(w.id)}>
                    <span className="wall-thumb" aria-hidden><i className="wall-prev" data-w={w.id} /></span><span>{w.label}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
          <section className="ts-sec ts-looks" aria-labelledby="ts-looks">
            <div className="ts-h"><b id="ts-looks">Your looks</b><span>Theme, mode, accent, glass, type, size and wallpaper, together.</span></div>
            {looks.length === 0 ? <p className="small muted" style={{ margin: 0 }}>None yet. Make it yours, name it below and save it.</p> : (
              <ul className="ts-look-list">
                {looks.map((l, i) => {
                  const p = theme(l.palette); const sw = l.mode === 'dark' ? p.dark : p.light;
                  return (
                    <li key={`${l.name}${i}`}>
                      <span className="ts-look-dot" style={{ background: `linear-gradient(135deg, ${sw[0]} 50%, ${l.accent ?? sw[2]} 50%)` }} aria-hidden />
                      <span className="ts-look-name"><b>{l.name}</b> · {p.name} · {GLASS_OPTS.find((g) => g.v === l.glass)?.label}{l.font !== 'theme' ? ` · ${FONTS.find((f) => f.id === l.font)?.label}` : ''}</span>
                      {same(l) ? <span className="small muted">On</span> : <button type="button" className="btn btn-ghost btn-sm" onClick={() => wear(l)}>Put on</button>}
                      <button type="button" className="btn btn-ghost btn-sm" aria-label={`Delete look ${l.name}`} onClick={() => saveLooks(looks.filter((_, k) => k !== i))}><X size={14} aria-hidden /></button>
                    </li>
                  );
                })}
              </ul>
            )}
            <form className="ts-save" onSubmit={(e) => { e.preventDefault(); const n = name.trim() || `Look ${looks.length + 1}`; saveLooks([...looks.filter((l) => l.name !== n), { ...current, name: n }]); setName(''); }}>
              <input className="input" placeholder={`Name this look (${pal.name} · ${fontName})`} aria-label="Name this look" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
              <button type="submit" className="btn">Save this look</button>
            </form>
          </section>
        </div>
      </div>
    </Sheet>
  );
}

/** A small corner of the app, with your own numbers, drawn in the look you're building. */
function Preview() {
  const l = useLedger();
  const pending = usePendingReminders();
  const months = useMemo(() => {
    const keys = [...l.flows.keys()].sort().slice(-6);
    return keys.map((k) => ({ k, out: l.flows.get(k)?.expenses ?? 0, in: l.flows.get(k)?.income ?? 0 }));
  }, [l.flows]);
  const cur = months.at(-1);
  const last = l.transactions.find((t) => t.kind === 'expense');
  const W = 240, H = 46;
  const vals = months.map((m) => m.out);
  const max = Math.max(1, ...vals), min = Math.min(...vals, max);
  const pts = vals.map((v, i) => `${vals.length > 1 ? (i / (vals.length - 1)) * W : W / 2},${H - 4 - ((v - min) / (max - min || 1)) * (H - 8)}`).join(' ');
  return (
    <div className="ts-preview" aria-label="Preview">
      <div className="home-card ts-p-main">
        <span className="kpi-label">This month</span>
        <div className="kpi-val">{cur ? shortMoney(cur.out) : '₡0'} <small>spent</small></div>
        {vals.length > 1 && <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="ts-p-spark" aria-hidden><polyline points={pts} fill="none" stroke="rgb(var(--accent))" strokeWidth="2" vectorEffect="non-scaling-stroke" /></svg>}
        <div className="ts-p-row"><span className="h-tag good"><i />in {cur ? shortMoney(cur.in) : '₡0'}</span><span className="h-tag bad"><i />out {cur ? shortMoney(cur.out) : '₡0'}</span><a href="#" onClick={(e) => e.preventDefault()}>Open the month</a></div>
      </div>
      <div className="ts-p-side">
        <div className="home-card ts-p-card">
          <span className="kpi-label">Last purchase</span>
          <b>{last?.description || 'Nothing yet'}</b>
          {last && 'amount' in last && <span className="money" style={{ color: 'var(--expense)' }}>−{formatMoney(last.amount, last.currency)}</span>}
        </div>
        <div className="home-card ts-p-pill"><i style={{ background: 'rgb(var(--accent))' }} />To confirm <b>{pending.length}</b></div>
        <button type="button" className="btn btn-primary btn-sm" tabIndex={-1}>+ Add</button>
      </div>
    </div>
  );
}
