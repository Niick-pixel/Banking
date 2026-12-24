import { AnimatePresence, motion } from 'motion/react';
import { HeadTabs } from '../app/ShellParts';
import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { GlassBtn, glassArrive } from '../design/liquid';
import { GLASS, useGlass } from '../design/lg/useGlass';

/**
 * A dialog window. Fixed width (narrow 560 / wide 960), a header line (title, a faint step
 * caption, actions on the right), an optional context strip, the body, and an optional
 * footer (status on the left, primary action on the right). It never grows past the
 * window: the body scrolls inside its own box only when it truly can't fit.
 * Esc closes, asking first when something was entered (`dirty`).
 */
export function Sheet({ open, onClose, title, caption, actions, strip, footer, children, wide, xl, dirty }: {
  open: boolean; onClose: () => void; title: string; caption?: ReactNode; actions?: ReactNode; strip?: ReactNode; footer?: ReactNode;
  children: ReactNode; wide?: boolean; /** Extra large: the Add-a-movement window. */ xl?: boolean; dirty?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const close = useRef(onClose);
  close.current = onClose;
  const tryClose = () => { if (!dirtyRef.current || window.confirm('Close without saving? What you entered will be lost.')) close.current(); };
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); tryClose(); } };
    window.addEventListener('keydown', onKey);
    setTimeout(() => {
      const root = ref.current;
      (root?.querySelector<HTMLElement>('[data-autofocus]') ?? root?.querySelector<HTMLElement>('input, select, textarea') ?? root?.querySelector<HTMLElement>('button'))?.focus();
    }, 30);
    return () => { window.removeEventListener('keydown', onKey); prev?.focus?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // Standard-size dialogs are glass (kit). Wide and extra-large ones aren't: the refraction re-runs over the whole
  // pane on every keystroke, click and hover, and over Add a movement (96 % of the window) typing lagged by half a
  // second; the Theme studio took a third of a second to open. Those are calm and opaque instead (glass.css).
  useGlass(ref, GLASS.dialog, { on: open && !xl && !wide, appear: true });
  // It opens at once: a moving glass pane re-draws its whole filter on every frame it moves, and the old spring took
  // half a second of that. Only the dim scrim behind fades in.
  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="sheet-root">
          <motion.div className="sheet-scrim" onClick={tryClose} initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { duration: 0.12, ease: 'linear' } }} exit={{ opacity: 0, transition: { duration: 0.1 } }} /> {/* short: the glass re-bends what's behind it on every frame this fades */}
          <motion.div
            ref={ref} role="dialog" aria-modal="true" aria-label={title}
            className={`panel sheet ${wide || xl ? 'sheet-wide' : ''} ${xl ? 'sheet-xl' : ''}`}
            {...(wide || xl ? { initial: false as const, animate: { opacity: 1 } } : glassArrive({ y: 18, scaleX: 0.95, scaleY: 0.9 }))}
            exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.1 } }}
          >
            <div className="sheet-head">
              <h2>{title}</h2>
              {caption && <span className="sheet-caption">{caption}</span>}
              <span className="sheet-actions">{actions}<button type="button" className="sheet-close" onClick={tryClose} aria-label="Close (Esc)"><X size={16} /></button></span>
            </div>
            {strip && <div className="sheet-strip">{strip}</div>}
            <div className="sheet-body">{children}</div>
            {footer && <div className="sheet-foot">{footer}</div>}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export function Toast({ message, action, onAction, onDone }: { message: string; action?: string; onAction?: () => void; onDone: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useGlass(box, GLASS.bar, { appear: true });
  useEffect(() => { const t = setTimeout(onDone, 6000); return () => clearTimeout(t); }, [onDone]);
  // At the page level, never inside a window: glass inside glass can't see the page (it was blind in Add a movement).
  return createPortal(
    <div ref={box} className="glass glass-strong toast" role="status">
      <span>{message}</span>
      {action && <GlassBtn className="btn btn-sm" onClick={() => { onAction?.(); onDone(); }}>{action}</GlassBtn>}
    </div>,
    document.body,
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="glass" style={{ padding: 24, textAlign: 'center', display: 'grid', gap: 10, justifyItems: 'center' }}>
      <h2 style={{ margin: 0, fontSize: 17 }}>{title}</h2>
      {children}
    </div>
  );
}

/** Page title line: title (19px semibold), one quiet line under it, actions on the right. */
/** A page's header, or (inside a hub page that already has one) just its action buttons. */
export function EmbedHead({ embedded, title, sub, children }: { embedded?: boolean; title: string; sub?: ReactNode; children?: ReactNode }) {
  if (!embedded) return <PageHeader title={title} sub={sub}>{children}</PageHeader>;
  return <div className="embed-bar"><span className="small muted">{sub}</span><span className="embed-actions">{children}</span></div>;
}

export function PageHeader({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-head">
      <div style={{ minWidth: 0 }}>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {/* The tab row has its own column, centred in the header, so a page's own buttons never push it sideways
          (v0.57): every page of a section shows it in the same place. */}
      <div className="page-head-tabs"><HeadTabs /></div>
      <div className="page-actions">{children}</div>
    </header>
  );
}
