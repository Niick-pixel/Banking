import { describe, expect, it } from 'vitest';
import { ACCENTS, contrast, hexToRgb, onAccent, readableAccent } from './accent';
import { PALETTES } from '../app/theme';

const rgb = (h: string) => hexToRgb(h)!;


describe('Theme studio accent', () => {
  it('reads hex in long and short form, and rejects junk', () => {
    expect(hexToRgb('#165476')).toEqual([22, 84, 118]);
    expect(hexToRgb('fff')).toEqual([255, 255, 255]);
    expect(hexToRgb('blue')).toBeNull();
  });

  it('every swatch, on every theme in light and dark, reads at 4.5:1 on the page and on cards', () => {
    for (const p of PALETTES) for (const side of [p.light, p.dark]) for (const hex of [...ACCENTS, '#ffff00', '#000000', '#ffffff']) {
      const page = rgb(side[0]!), card = rgb(side[1]!);
      const c = readableAccent(readableAccent(rgb(hex), card), page);
      expect(contrast(c, page), `${p.id} ${hex} on page`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c, card), `${p.id} ${hex} on card`).toBeGreaterThanOrEqual(4.5);
      // Text on a button filled with it.
      expect(contrast(c, rgb(onAccent(c))), `${p.id} ${hex} label`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('leaves a colour alone when it already reads well', () => {
    expect(readableAccent([22, 84, 118], [243, 243, 238])).toEqual([22, 84, 118]);
  });
});
