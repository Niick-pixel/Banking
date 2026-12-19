/**
 * Update reminder: a banner pinned above every page while a newer signed version is waiting.
 * It can't be closed for good: "Later" hides it for an hour, and it's back on every launch until
 * you update. "Update now" backs up, installs, and restarts (the updater verifies the signature).
 */
import { useEffect, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import type { UpdateInfo } from '../sync/updater';
import { GlassBtn } from '../design/liquid';

const SNOOZE_MS = 3600_000;

export function UpdateBanner({ update }: { update: UpdateInfo | null }) {
  const [snoozedUntil, setSnoozedUntil] = useState(0);
  const [pct, setPct] = useState<number | null>(null);
  const [err, setErr] = useState('');
  const [, tick] = useState(0);
  // Re-render once the snooze runs out, so the banner comes back on its own.
  useEffect(() => {
    if (!snoozedUntil) return;
    const t = setTimeout(() => tick((n) => n + 1), Math.max(0, snoozedUntil - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [snoozedUntil]);
  if (!update || (Date.now() < snoozedUntil && pct === null)) return null;

  const notes = update.notes.split('\n').map((s) => s.replace(/^[#*\-\s]+/, '').trim()).find(Boolean);
  async function install() {
    setErr(''); setPct(0);
    try { await update!.install((p) => setPct(p)); }
    catch (e) { setPct(null); setErr(e instanceof Error ? e.message : String(e)); }
  }

  return (
    <div className="update-banner glass glass-strong" role="alert" aria-live="polite">
      <span className="update-ic" aria-hidden><Download size={18} /></span>
      <div className="update-txt">
        <b>Northstar {update.version} is ready to install</b>
        <span className="small muted">
          {pct !== null ? `Backing up and downloading… ${pct}%` : err ? `The update didn't finish: ${err}. Your data is safe; try again.` : notes ? notes : 'A newer signed version is available. Your data is backed up before it installs.'}
        </span>
        {pct !== null && <span className="update-bar" aria-hidden><i style={{ width: `${pct}%` }} /></span>}
      </div>
      <div className="update-act">
        <GlassBtn className="btn btn-primary btn-sm" disabled={pct !== null} onClick={() => void install()}>
          <RefreshCw size={14} aria-hidden className={pct !== null ? 'spin' : ''} /> {pct !== null ? 'Updating…' : err ? 'Try again' : 'Update now'}
        </GlassBtn>
        {pct === null && <button className="btn btn-ghost btn-sm" onClick={() => setSnoozedUntil(Date.now() + SNOOZE_MS)} title="Hide for an hour. It comes back until you update.">Later</button>}
      </div>
    </div>
  );
}
