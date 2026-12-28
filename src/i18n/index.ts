/**
 * The app's words in English and Costa Rican Spanish. A tiny typed i18n: no library, nothing downloaded.
 *
 * How to translate one more piece of the UI:
 *   1. Add the English text to `en.ts` under a dotted key named after where it shows, e.g.
 *      `'bills.title': 'Upcoming bills'`. Values may hold `{name}` slots: `'x.left': '{n} left'`.
 *      For a count, add two keys `'x.items.one'` and `'x.items.other'` (both get `{n}`).
 *   2. Add the same key to `es.ts` (TypeScript and `i18n.test.ts` fail until every key is in both).
 *   3. In the component: `const t = useT();` then `t('bills.title')`, `t('x.left', { n: 3 })`,
 *      `t.n('x.items', count)` for plurals, or `t.rich('x.key', { name: <b>…</b> })` when a slot holds markup.
 *   Calling `useT()` also re-renders the component when the language changes (live, no reload).
 *   Section and tab names come from nav.ts: `secLabel(s)`, `secBlurb(s)`, `pageLabel(p)` look them up by
 *   section id / page path (`nav.<id>`, `nav.<id>.blurb`, `page.<path>`), falling back to nav.ts's English.
 *   Month and weekday names: `monthLong(0..11)`, `monthShort`, `weekdayLong(0..6)`, `weekdayShort`.
 *
 * The language is per device (localStorage `aufwind.ui.lang`), like the rest of Appearance, and sets `<html lang>`.
 */
import { Fragment, createElement, useSyncExternalStore, type ReactNode } from 'react';
import { en, type Key } from './en';
import { es } from './es';

export type Lang = 'en' | 'es';
export type { Key };
export const LANGS: { id: Lang; label: string; tag: string }[] = [{ id: 'en', label: 'English', tag: 'en' }, { id: 'es', label: 'Español', tag: 'es-CR' }];
const DICTS: Record<Lang, Record<string, string>> = { en, es };
const STORE = 'aufwind.ui.lang';

function readLang(): Lang {
  try { const v = localStorage.getItem(STORE); return v === '"es"' || v === 'es' ? 'es' : 'en'; } catch { return 'en'; }
}
let lang: Lang = typeof localStorage === 'undefined' ? 'en' : readLang();
const listeners = new Set<() => void>();
const applyHtml = () => { if (typeof document !== 'undefined') document.documentElement.lang = LANGS.find((l) => l.id === lang)!.tag; };
applyHtml();

export const getLang = (): Lang => lang;
/** Switch the language live: every component that called useT() re-renders. */
export function setLang(next: Lang) {
  if (next === lang) return;
  lang = next;
  try { localStorage.setItem(STORE, JSON.stringify(next)); } catch { /* private mode */ }
  applyHtml();
  for (const f of listeners) f();
}
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
/** The current language; re-renders on change. */
export const useLang = (): Lang => useSyncExternalStore(subscribe, getLang, getLang);
/** The BCP 47 tag for Intl / toLocale* calls. */
export const locale = (): string => (lang === 'es' ? 'es-CR' : 'en-GB');

type Vars = Record<string, string | number>;
const fill = (s: string, vars?: Vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s);
/** A key that may not exist (nav pages added later): the current language, then English, then undefined. */
function lookup(key: string): string | undefined { return DICTS[lang][key] ?? en[key as Key]; }

function translate(key: Key, vars?: Vars): string { return fill(lookup(key) ?? key, vars); }
/** Plural: `${key}.one` when n is 1, else `${key}.other`; `{n}` is filled in. */
function plural(key: string, n: number, vars?: Vars): string {
  return fill(lookup(`${key}.${n === 1 ? 'one' : 'other'}`) ?? key, { n, ...vars });
}
/** Like t(), but slots may hold React nodes (<b>, links…). */
function rich(key: Key, vars: Record<string, ReactNode>): ReactNode {
  const parts = (lookup(key) ?? key).split(/(\{\w+\})/);
  return createElement(Fragment, null, ...parts.map((p, i) => { const m = /^\{(\w+)\}$/.exec(p); return createElement(Fragment, { key: i }, m && m[1]! in vars ? vars[m[1]!] : p); }));
}
export type T = typeof translate & { n: typeof plural; rich: typeof rich; lang: () => Lang };
export const t: T = Object.assign(translate, { n: plural, rich, lang: getLang });
/** The translator, and a re-render whenever the language changes. */
export function useT(): T { useLang(); return t; }

// ── Section and tab names (nav.ts keeps the ids, paths and English) ──
export const secLabel = (s: { id: string; label: string }) => lookup(`nav.${s.id}`) ?? s.label;
export const secBlurb = (s: { id: string; blurb: string }) => lookup(`nav.${s.id}.blurb`) ?? s.blurb;
export const pageLabel = (p: { to: string; label: string }) => lookup(`page.${p.to}`) ?? p.label;

// ── Dates ──
const MONTHS: Record<Lang, string[]> = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  // Costa Rica says "setiembre".
  es: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'setiembre', 'octubre', 'noviembre', 'diciembre'],
};
const MONTHS_SHORT: Record<Lang, string[]> = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  es: ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'set', 'oct', 'nov', 'dic'],
};
const DAYS: Record<Lang, string[]> = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  es: ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'],
};
const DAYS_SHORT: Record<Lang, string[]> = {
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  es: ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'],
};
/** 0 = January. */
export const monthLong = (i: number) => MONTHS[lang][i] ?? '';
export const monthShort = (i: number) => MONTHS_SHORT[lang][i] ?? '';
/** 0 = Sunday. */
export const weekdayLong = (i: number) => DAYS[lang][i] ?? '';
export const weekdayShort = (i: number) => DAYS_SHORT[lang][i] ?? '';
/** "November 2026" / "noviembre 2026" for a month key "2026-11". */
export const monthYear = (mk: string) => `${monthLong(Number(mk.slice(5, 7)) - 1)} ${mk.slice(0, 4)}`;
/** First letter up, for a name that starts a line ("Lunes", "Noviembre"). */
export const cap = (s: string) => s.charAt(0).toLocaleUpperCase(locale()) + s.slice(1);
