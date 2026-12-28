/**
 * Privacy mode (v0.63): one switch that hides every amount (₡•••••). The eye next to the bell, Ctrl+Shift+H,
 * the search palette, or Settings → Appearance. A device setting: your phone and your computer decide apart.
 * Turning it on or off redraws the screen once (PrivacyKey), so every number on it follows.
 */
import { Fragment, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { isPrivate, onPrivacy, setPrivate } from '../lib/money';

export const usePrivacy = () => useSyncExternalStore(onPrivacy, isPrivate, () => false);
export const togglePrivacy = () => setPrivate(!isPrivate());

/** Remounts its children when privacy mode changes, and owns the keyboard shortcut. */
export function PrivacyKey({ children }: { children: ReactNode }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    document.documentElement.classList.toggle('privacy', isPrivate());
    const off = onPrivacy(() => setV((n) => n + 1));
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'h') { e.preventDefault(); togglePrivacy(); } };
    window.addEventListener('keydown', onKey);
    return () => { off(); window.removeEventListener('keydown', onKey); };
  }, []);
  return <Fragment key={v}>{children}</Fragment>;
}

export function PrivacyButton() {
  const on = usePrivacy();
  const label = on ? 'Show amounts' : 'Hide amounts';
  return (
    <button className={`bell privacy-btn${on ? ' on' : ''}`} aria-label={label} aria-pressed={on} title={`${label} (Ctrl+Shift+H)`} onClick={togglePrivacy}>
      {on ? <EyeOff size={17} aria-hidden /> : <Eye size={17} aria-hidden />}
    </button>
  );
}
