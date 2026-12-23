import { useEffect, useState } from 'react';
import { isTauri } from '../sync/backends';

/**
 * The desktop window's own title strip (v0.55): the native Windows title bar is off (`decorations: false` in
 * tauri.conf.json), so this thin transparent strip across the top carries the drag area and the three window
 * buttons. It follows the theme (the buttons use the page's ink). Dragging it moves the window and keeps Windows'
 * snapping (drag to an edge, Win+arrows); a double-click maximizes or restores; the window edges still resize.
 * Close goes through the same CloseRequested path as before, so "close to the tray" still applies.
 * Only in the desktop app: the browser and the phone web app keep their own chrome.
 */
export function WindowFrame() {
  const [on] = useState(() => isTauri() && !matchMedia('(pointer: coarse)').matches);
  const [max, setMax] = useState(false);
  useEffect(() => {
    if (!on) return;
    document.documentElement.classList.add('frameless');
    let stop: (() => void) | undefined; let dead = false;
    void import('@tauri-apps/api/window').then(async ({ getCurrentWindow }) => {
      const w = getCurrentWindow();
      const sync = () => void w.isMaximized().then((m) => { if (!dead) setMax(m); }).catch(() => {});
      sync();
      const un = await w.onResized(sync);
      if (dead) un(); else stop = un;
    });
    return () => { dead = true; stop?.(); document.documentElement.classList.remove('frameless'); };
  }, [on]);
  if (!on) return null;
  const act = (what: 'minimize' | 'toggleMaximize' | 'close') => () =>
    void import('@tauri-apps/api/window').then(({ getCurrentWindow }) => getCurrentWindow()[what]());
  return (
    <div className="win-frame" data-tauri-drag-region>
      <div className="win-controls">
        <button type="button" className="win-btn" aria-label="Minimize" title="Minimize" onClick={act('minimize')}>
          <svg viewBox="0 0 10 10" aria-hidden><path d="M0 5.5h10" /></svg>
        </button>
        <button type="button" className="win-btn" aria-label={max ? 'Restore' : 'Maximize'} title={max ? 'Restore' : 'Maximize'} onClick={act('toggleMaximize')}>
          {max
            ? <svg viewBox="0 0 10 10" aria-hidden><path d="M2.5 2.5V.5h7v7h-2" /><rect x=".5" y="2.5" width="7" height="7" /></svg>
            : <svg viewBox="0 0 10 10" aria-hidden><rect x=".5" y=".5" width="9" height="9" /></svg>}
        </button>
        <button type="button" className="win-btn win-close" aria-label="Close" title="Close" onClick={act('close')}>
          <svg viewBox="0 0 10 10" aria-hidden><path d="M.5.5l9 9M9.5.5l-9 9" /></svg>
        </button>
      </div>
    </div>
  );
}
