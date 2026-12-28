import { afterEach, describe, expect, it } from 'vitest';
import { en } from './en';
import { es } from './es';
import { cap, getLang, monthLong, monthYear, pageLabel, secBlurb, secLabel, setLang, t, weekdayLong } from './index';
import { SECTIONS } from '../app/nav';
import { PALETTES } from '../app/theme';

const enKeys = Object.keys(en).sort();
const esKeys = Object.keys(es).sort();

describe('dictionaries', () => {
  it('every English key has a Spanish one', () => expect(enKeys.filter((k) => !(k in es))).toEqual([]));
  it('every Spanish key exists in English', () => expect(esKeys.filter((k) => !(k in en))).toEqual([]));
  it('no Spanish string is empty', () => expect(esKeys.filter((k) => !(es as Record<string, string>)[k]!.trim())).toEqual([]));
  it('the same {slots} in both languages', () => {
    const slots = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    expect(enKeys.filter((k) => slots((en as Record<string, string>)[k]!) !== slots((es as Record<string, string>)[k]!))).toEqual([]);
  });
  it('plurals come in pairs', () => {
    const bad = enKeys.filter((k) => k.endsWith('.one') && !(`${k.slice(0, -4)}.other` in en)).concat(enKeys.filter((k) => k.endsWith('.other') && !(`${k.slice(0, -6)}.one` in en)));
    expect(bad).toEqual([]);
  });
  it('the English section and tab names match nav.ts', () => {
    for (const s of SECTIONS) {
      expect((en as Record<string, string>)[`nav.${s.id}`]).toBe(s.label);
      expect((en as Record<string, string>)[`nav.${s.id}.blurb`]).toBe(s.blurb);
      for (const p of s.pages) if (`page.${p.to}` in en) expect((en as Record<string, string>)[`page.${p.to}`]).toBe(p.label);
    }
  });
  it('the English theme blurbs match theme.tsx', () => {
    for (const p of PALETTES) expect((en as Record<string, string>)[`set.pal.${p.id}`]).toBe(p.blurb);
  });
});

describe('t()', () => {
  afterEach(() => setLang('en'));
  it('fills slots and switches live', () => {
    expect(t('today.until', { date: '01/12/2026' })).toBe('until 01/12/2026');
    setLang('es');
    expect(getLang()).toBe('es');
    expect(t('today.until', { date: '01/12/2026' })).toBe('hasta el 01/12/2026');
    if (typeof document !== 'undefined') expect(document.documentElement.lang).toBe('es-CR');
  });
  it('plurals', () => {
    expect(t.n('common.movements', 1)).toBe('1 movement');
    expect(t.n('common.movements', 3)).toBe('3 movements');
    setLang('es');
    expect(t.n('common.movements', 3)).toBe('3 movimientos');
  });
  it('nav names, with English for pages added later', () => {
    const home = SECTIONS.find((s) => s.id === 'home')!;
    setLang('es');
    expect(secLabel(home)).toBe('Inicio');
    expect(secBlurb(home)).toBe('Su mes de un vistazo');
    expect(pageLabel({ to: '/plan/windfall', label: 'Aguinaldo' })).toBe('Aguinaldo');
    expect(pageLabel({ to: '/not-yet-translated', label: 'Something new' })).toBe('Something new');
  });
  it('months and weekdays', () => {
    expect(monthYear('2026-09')).toBe('September 2026');
    setLang('es');
    expect(monthLong(8)).toBe('setiembre');
    expect(cap(weekdayLong(1))).toBe('Lunes');
    expect(monthYear('2026-12')).toBe('diciembre 2026');
  });
});
