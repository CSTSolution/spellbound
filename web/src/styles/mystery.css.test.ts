/**
 * mystery.css.test.ts — A text check of mystery.css (jsdom/happy-dom have no
 * layout, so layout is checked by hand in task 22). The task allows reading
 * this one file's text.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./mystery.css', import.meta.url), 'utf8');

describe('mystery.css', () => {
  it('defines a ghost stage class for 0 to 6', () => {
    for (let n = 0; n <= 6; n += 1) {
      expect(css).toContain(`.ghost--stage-${n.toString()}`);
    }
  });

  it('stage opacity rises with the stage and ends fully visible', () => {
    const opacities = [0, 1, 2, 3, 4, 5, 6].map((n) => {
      const m = new RegExp(`\\.ghost--stage-${n.toString()}\\s*\\{\\s*opacity:\\s*([0-9.]+)`).exec(css);
      return Number(m?.[1]);
    });
    for (let i = 1; i < opacities.length; i += 1) {
      expect(opacities[i]).toBeGreaterThan(opacities[i - 1] ?? 1);
    }
    expect(opacities[6]).toBe(1);
  });

  it('sets no keyframe rule and no animation property', () => {
    expect(css).not.toMatch(/animation/i);
    expect(css).not.toMatch(/@keyframes/i);
  });

  it('fades the ghost for at most 150 ms, and not under reduced motion', () => {
    const m = /data-reduced-motion='false'\]\s*\.ghost-wrapper\s*\{[^}]*transition:\s*opacity\s+(\d+)ms/.exec(css);
    expect(Number(m?.[1])).toBeLessThanOrEqual(150);
    expect(css).toMatch(/data-reduced-motion='true'\]\s*\.ghost-wrapper\s*\{\s*transition:\s*none/);
  });

  it('lets the cells wrap and sets no sideways scroll', () => {
    expect(css).toMatch(/\.mystery-word\s*\{[^}]*flex-wrap:\s*wrap/);
    expect(css).not.toMatch(/overflow-x:\s*(scroll|auto)/);
  });

  it('marks a shown cell with more than colour (a double underline)', () => {
    expect(css).toMatch(/\.mystery-cell--shown\s*\{[^}]*double/);
  });

  it('defines the no-show rule with visibility: hidden', () => {
    expect(css).toMatch(/\.no-show\s*\{\s*visibility:\s*hidden;?\s*\}/);
  });

  it('gives the cell one fixed block size, for blanks and letters alike', () => {
    expect(css).toMatch(/\.mystery-cell\s*\{[^}]*box-sizing:\s*border-box/);
    expect(css).toMatch(/\.mystery-cell\s*\{[^}]*\bheight:\s*[0-9.]+em/);
    expect(css).not.toMatch(/\.mystery-cell\s*\{[^}]*min-height/);
  });

  it('gives the three lines a block size, and two rows for message and wrong letters on narrow screens', () => {
    expect(css).toMatch(/\.mystery-message,\s*\.mystery-wrong,\s*\.mystery-left\s*\{\s*min-height:\s*1\.2em/);
    expect(css).toMatch(/max-width:\s*420px\)\s*\{\s*\.mystery-message,\s*\.mystery-wrong\s*\{\s*min-height:\s*2\.4em/);
  });

  it('uses display: none only for the idle .mystery, never for a line or the Hear it button', () => {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const hits = Array.from(rules.matchAll(/([^{}]+)\{[^{}]*display:\s*none[^{}]*\}/g)).map((m) =>
      (m[1] ?? '').trim(),
    );
    expect(hits).toEqual(['.mystery[hidden]']);
    expect(rules).not.toMatch(/p\[hidden\]/);
  });
});
