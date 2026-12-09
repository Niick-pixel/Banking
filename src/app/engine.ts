/**
 * The web side of the native background engine (src-tauri/src/engine.rs).
 *
 * The engine lives in the tray, starts with Windows and wakes the app every 15 minutes, after sleep and
 * when the day changes (`engine:tick`). On the web there is no engine: a plain timer stands in for it.
 */
import { useEffect, useState } from 'react';
import { isTauri } from '../sync/backends';

export interface EngineStatus {
  running: boolean;
  closeToTray: boolean;
  startWithWindows: boolean;
  startedInBackground: boolean;
  ticks: number;
  lastTick: number;
  nextTick: number;
  lastReason: string;
  tickEvery: number;
}
export interface EngineChange { closeToTray?: boolean; startWithWindows?: boolean; tzOffset?: number; tooltip?: string }
export type TickReason = 'start' | 'schedule' | 'resume' | 'new-day' | 'manual' | 'timer';

const invoke = async <T,>(cmd: string, args?: Record<string, unknown>) => (await import('@tauri-apps/api/core')).invoke<T>(cmd, args);

export async function engineStatus(): Promise<EngineStatus | null> {
  if (!isTauri()) return null;
  try { return await invoke<EngineStatus>('engine_status'); } catch { return null; }
}
export async function engineSet(change: EngineChange): Promise<EngineStatus | null> {
  if (!isTauri()) return null;
  try { return await invoke<EngineStatus>('engine_set', { change }); } catch { return null; }
}
export async function checkNow() {
  if (isTauri()) await invoke('engine_check_now').catch(() => {});
  else window.dispatchEvent(new CustomEvent('northstar:tick', { detail: 'manual' }));
}

/** True when you can't see the window (hidden to the tray, minimized, or another tab). */
export async function windowHidden(): Promise<boolean> {
  if (document.visibilityState === 'hidden') return true;
  if (!isTauri()) return false;
  try { return !(await invoke<boolean>('window_visible')); } catch { return false; }
}

/**
 * Run `onTick` whenever the engine wakes the app. Also tells the engine your UTC offset so "a new day"
 * is your day, and wires the tray's "Add a movement…" to `onQuickAdd`.
 */
export function useEngine(onTick: (reason: TickReason) => void, onQuickAdd: () => void) {
  useEffect(() => {
    const local = (e: Event) => onTick(((e as CustomEvent<string>).detail as TickReason) ?? 'manual');
    window.addEventListener('northstar:tick', local);
    if (!isTauri()) {
      onTick('start');
      const t = setInterval(() => onTick('timer'), 15 * 60_000);
      return () => { clearInterval(t); window.removeEventListener('northstar:tick', local); };
    }
    let off: (() => void)[] = [];
    let cancelled = false;
    void (async () => {
      const { listen } = await import('@tauri-apps/api/event');
      const a = await listen<{ reason: TickReason }>('engine:tick', (e) => onTick(e.payload.reason));
      const b = await listen('engine:quick-add', () => onQuickAdd());
      if (cancelled) { a(); b(); return; }
      off = [a, b];
      await engineSet({ tzOffset: -new Date().getTimezoneOffset() * 60 });
      // The engine's first tick may have fired before we were listening: catch up once now.
      onTick('start');
    })();
    return () => { cancelled = true; off.forEach((f) => f()); window.removeEventListener('northstar:tick', local); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/** Live engine status for Settings (refreshes after each tick). */
export function useEngineStatus(): [EngineStatus | null, (c: EngineChange) => Promise<void>] {
  const [s, setS] = useState<EngineStatus | null>(null);
  useEffect(() => {
    if (!isTauri()) return;
    let off: (() => void) | undefined;
    const refresh = () => void engineStatus().then(setS);
    refresh();
    void import('@tauri-apps/api/event').then(async ({ listen }) => {
      const a = await listen('engine:tick', () => setTimeout(refresh, 50));
      const b = await listen('engine:changed', refresh);
      off = () => { a(); b(); };
    });
    const t = setInterval(refresh, 30_000);
    return () => { off?.(); clearInterval(t); };
  }, []);
  return [s, async (c) => { const n = await engineSet(c); if (n) setS(n); }];
}
