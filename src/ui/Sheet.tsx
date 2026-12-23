import { AnimatePresence, motion } from 'motion/react';
import { HeadTabs } from '../app/ShellParts';
import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { reducedMotion, SPRING } from '../design/motion';
import { GlassBtn } from '../design/liquid';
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
  const rm = reducedMotion();
  // The dialog is glass (kit): it forms by bending light, so it doesn't also fade in.
  useGlass(ref, GLASS.dialog, { on: open, appear: true });
  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="sheet-root">
          <motion.div className="sheet-scrim" onClick={tryClose} initial={{ opacity: 0 }} animate={{ opacity: 1, transition: rm ? { duration: 0.1 } : SPRING.soft }} exit={{ opacity: 0, transition: { duration: 0.13 } }} />
          <motion.div
            ref={ref} role="dialog" aria-modal="true" aria-label={title}
            className={`panel sheet ${wide || xl ? 'sheet-wide' : ''} ${xl ? 'sheet-xl' : ''}`}
            initial={rm ? { opacity: 0 } : { y: 28, scale: 0.96 }}
            animate={{ y: 0, scale: 1, opacity: 1, transition: rm ? { duration: 0.1 } : SPRING.soft }}
            exit={rm ? { opacity: 0 } : { y: 16, scale: 0.97, opacity: 0, transition: { duration: 0.18 } }}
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
      <div className="page-actions"><HeadTabs />{children}</div>
    </header>
  );
}
