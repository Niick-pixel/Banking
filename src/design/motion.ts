/**
 * Every movement is a spring. Five feels:
 *  base   340/25   (ζ≈0.68) general entrances
 *  snappy 520/30   presses, toggles, the selected pill
 *  bouncy 420/22.5 checks and badges
 *  soft   240/21.5 panels and dialogs
 *  size   260/30.5 (ζ≈0.95, no overshoot) anything that changes height or width
 * With Settings → Animations → Off (or 'Like Windows' with Windows animations off) only opacity changes.
 */
import type { Transition } from 'motion/react';

export const SPRING = {
  base: { type: 'spring', stiffness: 340, damping: 25 },
  snappy: { type: 'spring', stiffness: 520, damping: 30 },
  bouncy: { type: 'spring', stiffness: 420, damping: 22.5 },
  soft: { type: 'spring', stiffness: 240, damping: 21.5 },
  size: { type: 'spring', stiffness: 260, damping: 30.5 },
} as const satisfies Record<string, Transition>;

export const reducedMotion = () =>
  typeof document !== 'undefined' && document.documentElement.getAttribute('data-motion') === 'off';

/** Enter at opacity 0 / y+6, spring in; exit at opacity 0 / y−6 quickly. */
export function enterExit(kind: keyof typeof SPRING = 'base') {
  if (reducedMotion()) return { initial: { opacity: 0 }, animate: { opacity: 1, transition: { duration: 0.12 } }, exit: { opacity: 0, transition: { duration: 0.1 } } };
  return { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0, transition: SPRING[kind] }, exit: { opacity: 0, y: -6, transition: { duration: 0.13 } } };
}
export const spring = (kind: keyof typeof SPRING = 'base'): Transition => (reducedMotion() ? { duration: 0 } : SPRING[kind]);

/**
 * Crossfades the whole screen from how it looks now to how it looks after `update` (the View
 * Transitions API: the browser keeps a picture of the old screen and fades it away over the new,
 * live one). Used for page and tab changes with Liquid glass: the glass is drawn once for the new
 * page instead of being re-blurred on every frame of a fade.
 */
export function viewTransition(update: () => void | Promise<unknown>) {
  const root = document.documentElement;
  const doc = document as Document & { startViewTransition?: (cb: () => void | Promise<unknown>) => unknown };
  if (!doc.startViewTransition || root.getAttribute('data-backdrop') !== 'glass' || reducedMotion()) { void update(); return; }
  doc.startViewTransition(update);
}
