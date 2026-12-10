import { GlassPill } from '../liquid';
import { animate, AnimatePresence, useMotionValue, useReducedMotion, motion } from 'motion/react';
import { SPRING, viewTransition } from '../motion';
import { flushSync } from 'react-dom';
import { useEffect, useId, useState, type ComponentPropsWithoutRef, type ReactNode } from 'react';
import { formatMoney, type Currency, type FormatOptions, type Minor } from '../../lib/money';

export function Aurora() {
  return <div className="aurora" aria-hidden="true"><span /><span /><span /><span /><span /></div>;
}

/** SVG lens filter for hero glass. Only applied via .glass-lens; looks fine without it. */
export function GlassDefs() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
      <filter id="glass-lens" x="-10%" y="-10%" width="120%" height="120%">
        <feTurbulence type="fractalNoise" baseFrequency="0.008 0.012" numOctaves="2" seed="4" result="noise" />
        <feGaussianBlur in="noise" stdDeviation="2" result="soft" />
        <feDisplacementMap in="SourceGraphic" in2="soft" scale="4" xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </svg>
  );
}

type GlassProps = ComponentPropsWithoutRef<'div'> & { strong?: boolean; pad?: number; lens?: boolean };
/** A panel. With the Liquid glass background (the default) it is frosted glass via CSS (glass.css). */
export function Glass({ strong, pad = 24, lens, className = '', style, children, ...rest }: GlassProps) {
  const cls = `glass ${strong ? 'glass-strong' : ''} ${lens ? 'glass-lens' : ''} ${className}`;
  return <div className={cls} style={{ padding: `calc(${pad}px * var(--d, 1))`, ...style }} {...rest}>{children}</div>;
}

type Tone = 'income' | 'expense' | 'savings' | 'debt' | 'neutral' | 'hers' | 'mine' | 'shared' | 'auto';

/** Money text. tone="auto" paints negatives red; everything uses tabular numerals. */
export function Money({
  amount, currency = 'CRC', tone = 'neutral', size, weight = 600, ...opts
}: { amount: Minor | number; currency?: Currency; tone?: Tone; size?: number; weight?: number } & FormatOptions) {
  const color = tone === 'auto' ? (amount < 0 ? 'var(--expense)' : 'var(--text)') : tone === 'neutral' ? 'var(--text)' : `var(--${tone})`;
  return (
    <span className="money" style={{ color, fontSize: size && size > 40 ? `clamp(32px, 11vw, ${size}px)` : size, fontWeight: weight, letterSpacing: size && size > 28 ? '-0.03em' : undefined }}>
      {formatMoney(amount, currency, opts)}
    </span>
  );
}

/** Count-up for hero numbers. Still exact on settle; instant under reduced motion. */
export function CountUp({ amount, currency = 'CRC', size = 44, tone = 'neutral' }: { amount: number; currency?: Currency; size?: number; tone?: Tone }) {
  const reduce = useReducedMotion();
  const mv = useMotionValue(amount);
  const [shown, setShown] = useState(amount);
  useEffect(() => {
    if (reduce) { setShown(amount); return; }
    const c = animate(mv, amount, { type: 'spring', stiffness: 80, damping: 20, onUpdate: (v) => setShown(Math.round(v)) });
    return () => c.stop();
  }, [amount, reduce, mv]);
  return (
    <span aria-live="polite">
      <Money amount={shown} currency={currency} size={size} weight={700} tone={tone} />
    </span>
  );
}

export function Pill({ tone = 'neutral', children }: { tone?: Exclude<Tone, 'auto'>; children: ReactNode }) {
  const bg = tone === 'neutral' ? 'var(--input-bg)' : ['hers', 'mine', 'shared'].includes(tone) ? `color-mix(in srgb, var(--${tone}) 14%, transparent)` : `var(--${tone}-soft)`;
  return <span className="pill" style={{ background: bg, color: tone === 'neutral' ? 'var(--text-2)' : `var(--${tone})` }}>{children}</span>;
}

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string;
}) {
  const gid = useId(); // the selected pill glides between options (GlassPill)
  return (
    <div className="segmented lens-row" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => o.value !== value && viewTransition(() => flushSync(() => onChange(o.value)))}>
          {value === o.value && <GlassPill group={gid} className="seg-pill" radius={11} />}
          <span className="lens-label">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

/** Pressable card with a gentle spring scale. */
export function PressCard({ children, onClick, label }: { children: ReactNode; onClick?: () => void; label: string }) {
  const reduce = useReducedMotion();
  return (
    <motion.button
      type="button" title={label} onClick={onClick}
      whileTap={reduce ? undefined : { scale: 0.97 }}
      transition={SPRING.snappy}
      className="glass" style={{ padding: 20, textAlign: 'left', cursor: 'pointer', color: 'inherit', font: 'inherit', width: '100%' }}
    >
      {children}
    </motion.button>
  );
}

export function SectionTitle({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <div style={{ margin: '0 0 16px' }}>
      <h2 style={{ fontSize: 22, fontWeight: 700, letterSpacing: '-0.02em', margin: 0 }}>{children}</h2>
      {sub && <p style={{ margin: '4px 0 0', color: 'var(--text-2)', fontSize: 14 }}>{sub}</p>}
    </div>
  );
}

/** ₡182.4k / ₡1.2M / $950: for tight places (sidebar, chips). */
export function shortMoney(minor: number, currency: Currency = 'CRC'): string {
  const v = Math.abs(minor) / 100;
  const sym = currency === 'USD' ? '$' : '₡';
  const body = v >= 1e6 ? `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(v >= 1e5 ? 0 : 1)}k` : v.toFixed(0);
  return `${minor < 0 ? '−' : ''}${sym}${body}`;
}

/** Opens and closes its children with a height spring (months in Activity, details rows). */
export function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  const reduce = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div key="c" style={{ overflow: 'hidden' }}
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1, transition: reduce ? { duration: 0 } : { height: SPRING.size, opacity: { duration: 0.25, delay: 0.05 } } }}
          exit={{ height: 0, opacity: 0, transition: reduce ? { duration: 0 } : { height: { ...SPRING.size, stiffness: 340 }, opacity: { duration: 0.12 } } }}>
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
