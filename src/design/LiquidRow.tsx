import { createElement, useRef, type HTMLAttributes, type ReactNode } from 'react';
import { GLASS, useGlass, useGlassLight } from './lg/useGlass';
import { useLiquidSwitch } from './liquidSwitch';

/**
 * A row of options with one liquid selection (liquidSwitch.ts). Mark each option with `data-lq`; the selected
 * one is found by its aria-selected / aria-checked / aria-current="page" / .active / .on, so callers keep their
 * own links, buttons and handlers.
 *
 * `floating`: the row floats over the page (the tab row, the icon row). It gets the kit's switch build: a glass
 * bar behind the options and a glass thumb kept ready, a quiet pill at rest and a lens while it moves.
 * Otherwise it's a content row (chip trays, Weekly / Monthly): the thumb becomes a lens only while it moves.
 */
export function LiquidRow({ as = 'div', floating = false, adaptive = false, thumb = true, className = '', children, ...rest }: {
  as?: 'div' | 'nav'; floating?: boolean; adaptive?: boolean; thumb?: boolean; className?: string; children: ReactNode;
} & HTMLAttributes<HTMLElement>) {
  const root = useRef<HTMLElement>(null), bar = useRef<HTMLSpanElement>(null), pill = useRef<HTMLSpanElement>(null);
  useGlass(bar, GLASS.bar, { on: floating, adaptive });
  useGlass(pill, GLASS.lens, { on: floating && thumb });
  useGlassLight(floating ? root : { current: null });
  useLiquidSwitch(root, { lens: !thumb ? 'never' : floating ? 'kept' : 'moving' });
  return createElement(as, { ref: root, className: `lq-row ${floating ? 'lg-switch lq-floating' : ''} ${className}`, ...rest },
    floating && <span ref={bar} className="lg-bar" aria-hidden />,
    children,
    thumb && <span ref={pill} className={floating ? 'lg-thumb' : 'lq-thumb'} aria-hidden />);
}
