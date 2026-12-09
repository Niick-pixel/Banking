// "Report a problem": a short text you can paste anywhere. It says what is
// wrong with the app, never what is in your data: no amounts, names, notes
// or account numbers. Only counts, check titles' ids, versions and errors.
import type { HealthIssue } from '../domain/health';

interface Logged { at: string; message: string }
const errors: Logged[] = [];
const MAX = 20;

/** Strip anything that looks like money or long numbers out of an error message. */
export function scrub(s: string): string {
  return s.replace(/[₡$€]\s?[\d.,]+/g, '#').replace(/\d[\d.,]{3,}/g, '#').replace(/"[^"]{0,80}"/g, '"…"').slice(0, 300);
}

export function logError(e: unknown) {
  const message = scrub(e instanceof Error ? `${e.name}: ${e.message}${e.stack ? ` @ ${e.stack.split('\n')[1]?.trim() ?? ''}` : ''}` : String(e));
  errors.push({ at: new Date().toISOString(), message });
  if (errors.length > MAX) errors.shift();
}

let installed = false;
export function installErrorLog() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', (e) => logError(e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => logError(e.reason));
}

export interface ReportInput {
  version: string;
  platform: string;
  counts: Record<string, number>;
  health: HealthIssue[];
  db?: { integrity?: string; records?: number; lastBackup?: string | null };
}

export function reportText(r: ReportInput): string {
  const lines = [
    `Northstar Economy ${r.version} · ${r.platform}`,
    `Records: ${Object.entries(r.counts).map(([k, v]) => `${k} ${v}`).join(', ')}`,
    r.db ? `Database: check ${r.db.integrity ?? '?'}, ${r.db.records ?? '?'} records, last backup ${r.db.lastBackup ? 'yes' : 'none'}` : 'Database: browser storage',
    `Checks: ${r.health.length ? r.health.map((h) => `${h.level}:${h.id}`).join(', ') : 'all clear'}`,
    `Recent errors (${errors.length}):`,
    ...(errors.length ? errors.map((e) => `  ${e.at} ${e.message}`) : ['  none']),
    '',
    'What happened (write it here):',
  ];
  return lines.join('\n');
}
