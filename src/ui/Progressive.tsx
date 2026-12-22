/**
 * Long lists drawn a part at a time. Years of history can be tens of thousands of rows; drawing them all at once
 * froze the page for seconds. The list shows its first `first` items, and the next `step` are added by themselves
 * as you scroll near the end (or with the button, for keyboards and screen readers). Totals, search and selection
 * still work on everything; only the drawing is spread out.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export function useProgressive(total: number, opts: { first?: number; step?: number; reset?: unknown } = {}) {
  const { first = 6, step = 6, reset } = opts;
  const [count, setCount] = useState(first);
  // A new search or filter starts from the top again.
  useEffect(() => { setCount(first); }, [reset, first]);
  const shown = Math.min(count, total);
  const more = useCallback(() => setCount((c) => c + step), [step]);
  return { shown, left: total - shown, more };
}

/** Put after the list: adds more when it comes near view, and is a button you can press. */
export function MoreOnScroll({ left, more, noun, step = 6 }: { left: number; more: () => void; noun: [string, string]; step?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || left <= 0 || typeof IntersectionObserver === 'undefined') return;
    const root = el.closest<HTMLElement>('.scroll-box');
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) more(); }, { root, rootMargin: '0px 0px 900px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [left, more]);
  if (left <= 0) return null;
  const n = Math.min(step, left);
  return (
    <div ref={ref} className="more-on-scroll">
      <button type="button" className="btn btn-ghost btn-sm" onClick={more}>
        Show {n} more {n === 1 ? noun[0] : noun[1]} <span className="faint">({left} left)</span>
      </button>
    </div>
  );
}
