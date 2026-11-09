/**
 * phone-fit.css.test.ts — A text check of phone-fit.css and the tags that go
 * with it. Happy-dom has no layout, so real positions are measured by the
 * human (phone-fit tasks, step 9). What can be checked here: the rules and
 * their media queries, and the key width computed from the CSS values.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./phone-fit.css', import.meta.url), 'utf8');
const mysteryCss = readFileSync(new URL('./mystery.css', import.meta.url), 'utf8');
const indexHtml = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const mainTs = readFileSync(new URL('../main.ts', import.meta.url), 'utf8');

const T1 = '(max-width: 479px), (min-width: 480px) and (max-height: 939px)';
const T3 = '(max-width: 359px)';
const T2 = '(max-width: 479px) and (max-height: 600px)';

// ---------------------------------------------------------------------------
// A small CSS reader: rules with their media query (null = none), in file order
// ---------------------------------------------------------------------------

type Rule = { media: string | null; selectors: string[]; decls: Map<string, string> };

const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();

function parseDecls(body: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of body.split(';')) {
    const at = part.indexOf(':');
    if (at === -1) continue;
    out.set(squash(part.slice(0, at)), squash(part.slice(at + 1)));
  }
  return out;
}

function parseCss(text: string): Rule[] {
  const rules: Rule[] = [];
  const walk = (src: string, media: string | null): void => {
    let pos = 0;
    while (pos < src.length) {
      const open = src.indexOf('{', pos);
      if (open === -1) break;
      const head = squash(src.slice(pos, open));
      let depth = 1;
      let j = open + 1;
      while (j < src.length && depth > 0) {
        if (src[j] === '{') depth += 1;
        else if (src[j] === '}') depth -= 1;
        j += 1;
      }
      const inner = src.slice(open + 1, j - 1);
      if (head.startsWith('@media')) walk(inner, squash(head.slice('@media'.length)));
      else if (!head.startsWith('@')) {
        rules.push({ media, selectors: head.split(',').map(squash), decls: parseDecls(inner) });
      }
      pos = j;
    }
  };
  walk(text.replace(/\/\*[\s\S]*?\*\//g, ''), null);
  return rules;
}

const rules = parseCss(css);

function rulesFor(media: string | null, selector: string): Rule[] {
  return rules.filter((r) => r.media === media && r.selectors.includes(selector));
}

/** The last value of `prop` for `selector` inside `media`. */
function decl(media: string | null, selector: string, prop: string): string | undefined {
  let value: string | undefined;
  for (const r of rulesFor(media, selector)) {
    const v = r.decls.get(prop);
    if (v !== undefined) value = v;
  }
  return value;
}

const px = (v: string | undefined): number => {
  const m = /^(-?[0-9.]+)px$/.exec(v ?? '');
  if (m === null) throw new Error(`not a px value: ${String(v)}`);
  return Number(m[1]);
};

// ---------------------------------------------------------------------------
// Media queries and desktop (FIT-5)
// ---------------------------------------------------------------------------

describe('phone-fit.css — media queries', () => {
  it('uses exactly the three width/height queries of the design', () => {
    const queries = new Set(rules.map((r) => r.media).filter((m): m is string => m !== null));
    expect([...queries].sort()).toEqual([T1, T2, T3].sort());
  });

  it('has no user-agent or device check', () => {
    // Comments may mention "user-agent"; only real rules count.
    const cssWithoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(cssWithoutComments).not.toMatch(/user-?agent|iphone|android|ipad|@supports\s*\(-webkit-touch-callout/i);
  });

  it('outside a media query it only pads body and the splash with safe-area insets (desktop unchanged)', () => {
    const top = rules.filter((r) => r.media === null);
    expect(top.map((r) => r.selectors.join(','))).toEqual(['body', '.splash']);
    for (const r of top) {
      expect([...r.decls.keys()].sort()).toEqual(['padding-bottom', 'padding-left', 'padding-right', 'padding-top']);
      for (const [prop, value] of r.decls) {
        const side = prop.replace('padding-', '');
        expect(value).toBe(`env(safe-area-inset-${side}, 0px)`);
      }
    }
  });

  it('puts the structural rules inside T1 only', () => {
    expect(decl(T1, '.keypad', 'display')).toBe('grid');
    expect(decl(T1, '.keypad__row', 'display')).toBe('contents');
    expect(decl(T1, '.toy-screen > .toy-shell', 'display')).toBe('grid');
    for (const sel of ['.keypad', '.keypad__row', '.toy-screen > .toy-shell', '.toy-bar']) {
      expect(rulesFor(null, sel), sel).toEqual([]);
      expect(rulesFor(T2, sel).every((r) => r.decls.get('display') === undefined), sel).toBe(true);
    }
  });

  it('scopes the shell rules to the toy screen (the parent area re-uses toy-shell)', () => {
    const selectors = rules.flatMap((r) => r.selectors);
    expect(selectors).not.toContain('.toy-shell');
    expect(selectors.filter((s) => s.includes('.toy-shell')).every((s) => s.startsWith('.toy-screen > .toy-shell'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Keys (FIT-3)
// ---------------------------------------------------------------------------

describe('phone-fit.css — keys', () => {
  const gutter = px(decl(T1, '.toy-screen', 'padding')?.split(' ')[1]); // "6px 4px 12px": left and right
  const shellPad = px(decl(T1, '.toy-screen > .toy-shell', 'padding')?.split(' ')[1]);
  const gap = px(decl(T1, '.keypad', 'gap'));
  const cols = (query: string): number => {
    const m = /^repeat\((\d+),/.exec(decl(query, '.keypad', 'grid-template-columns') ?? '');
    return Number(m?.[1]);
  };

  it('reads the values it needs (gutter 4, shell padding 8, gap 4, 7 and 6 columns)', () => {
    expect([gutter, shellPad, gap, cols(T1), cols(T3)]).toEqual([4, 8, 4, 7, 6]);
  });

  it('every key is at least 44 px wide at every width from 320 to 479 px', () => {
    for (let width = 320; width <= 479; width += 1) {
      const columns = width <= 359 ? cols(T3) : cols(T1);
      const key = (width - 2 * gutter - 2 * shellPad - (columns - 1) * gap) / columns;
      expect(key, `${width} px wide, ${columns} columns`).toBeGreaterThanOrEqual(44);
    }
  });

  it('the table of the design: 320 -> 46.0, 360 -> 44.6, 375 -> 46.7, 390 -> 48.9', () => {
    const at = (width: number): number => {
      const columns = width <= 359 ? cols(T3) : cols(T1);
      return (width - 2 * gutter - 2 * shellPad - (columns - 1) * gap) / columns;
    };
    expect(at(320)).toBeCloseTo(46.0, 1);
    expect(at(360)).toBeCloseTo(44.57, 1);
    expect(at(375)).toBeCloseTo(46.71, 1);
    expect(at(390)).toBeCloseTo(48.86, 1);
  });

  it('seven columns would not fit 44 px below 356 px (so the 6-column switch is needed)', () => {
    const key = (320 - 2 * gutter - 2 * shellPad - 6 * gap) / 7;
    expect(key).toBeLessThan(44);
  });

  it('makes no tap target smaller than 44 px', () => {
    const targets = [
      '.key',
      '.replay-btn',
      '.toy-screen > .toy-shell > .replay-btn',
      '.shell-icon-btn',
      '.mode-btn',
      '.big-btn',
      '.toy-bar__parent',
      '.pack-picker__select',
    ];
    for (const r of rules) {
      if (!r.selectors.some((s) => targets.includes(s))) continue;
      for (const prop of ['height', 'min-height', 'width', 'min-width', 'max-height', 'max-width']) {
        const v = r.decls.get(prop);
        if (v === undefined || !v.endsWith('px')) continue;
        expect(px(v), `${r.selectors.join(',')} ${prop}`).toBeGreaterThanOrEqual(44);
      }
    }
    expect(css).not.toMatch(/transform:\s*scale/);
  });

  it('keeps the 44 px key height in keypad.css (the grid rows come from it)', () => {
    const keypadCss = readFileSync(new URL('./keypad.css', import.meta.url), 'utf8');
    expect(keypadCss).toMatch(/\.key\s*\{[^}]*min-height:\s*44px/);
  });
});

// ---------------------------------------------------------------------------
// Bar, label, Grown-ups (FIT-2)
// ---------------------------------------------------------------------------

describe('phone-fit.css — bar and shell rows', () => {
  it('puts the select and Grown-ups on one row', () => {
    expect(decl(T1, '.toy-bar', 'flex-wrap')).toBe('nowrap');
    expect(decl(T1, '.pack-picker', 'min-width')).toBe('0');
  });

  it('hides the label by clipping, not by display: none or visibility: hidden', () => {
    expect(decl(T1, '.pack-picker__label', 'clip')).toBe('rect(0, 0, 0, 0)');
    expect(decl(T1, '.pack-picker__label', 'position')).toBe('absolute');
    expect(css).not.toMatch(/display:\s*none/);
    expect(css).not.toMatch(/visibility:\s*hidden/);
  });

  it('below 360 px the Grown-ups word is clipped (it stays in the DOM) and the icon is not', () => {
    const sel = '.toy-bar__parent > :not(.btn-icon)';
    expect(decl(T3, sel, 'clip')).toBe('rect(0, 0, 0, 0)');
    expect(decl(T3, sel, 'position')).toBe('absolute');
    expect(css).not.toContain('.btn-icon {');
  });

  it('draws the shell as LCD, then settings and Replay, then keypad', () => {
    const areas = decl(T1, '.toy-screen > .toy-shell', 'grid-template-areas');
    expect(areas).toBe('"lcd lcd" "settings replay" "keypad keypad"');
    expect(decl(T1, '.toy-screen > .toy-shell > .lcd-strip', 'grid-area')).toBe('lcd');
    expect(decl(T1, '.toy-screen > .toy-shell > .shell-settings', 'grid-area')).toBe('settings');
    expect(decl(T1, '.toy-screen > .toy-shell > .replay-btn', 'grid-area')).toBe('replay');
    expect(decl(T1, '.toy-screen > .toy-shell > .keypad', 'grid-area')).toBe('keypad');
  });

  it('settings come before Replay in the row, like the DOM order (tab order)', () => {
    const areas = decl(T1, '.toy-screen > .toy-shell', 'grid-template-areas') ?? '';
    expect(areas.indexOf('settings')).toBeLessThan(areas.indexOf('replay'));
  });
});

// ---------------------------------------------------------------------------
// No sideways scroll, LCD, MYST-18 (FIT-4, FIT-7)
// ---------------------------------------------------------------------------

describe('phone-fit.css — no sideways scroll, LCD and Mystery', () => {
  it('never allows sideways scroll and lets columns shrink', () => {
    expect(css).not.toMatch(/overflow(-x)?:\s*(scroll|auto)/);
    expect(decl(T1, '.keypad', 'grid-template-columns')).toBe('repeat(7, minmax(0, 1fr))');
    expect(decl(T3, '.keypad', 'grid-template-columns')).toBe('repeat(6, minmax(0, 1fr))');
    expect(decl(T1, '.toy-screen > .toy-shell', 'grid-template-columns')).toBe('auto minmax(0, 1fr)');
  });

  it('keeps the Mystery cell font; cells get narrower and the fixed cell stays narrower than a cell', () => {
    expect(rules.some((r) => r.selectors.includes('.mystery-cell') && r.decls.has('font-size'))).toBe(false);
    expect(decl(T1, '.mystery-cell', 'width')).toBe('1em');
    expect(decl(T1, '.mystery-cell--fixed', 'width')).toBe('0.6em');
    const order = rules.map((r) => r.selectors.join(','));
    expect(order.indexOf('.mystery-cell--fixed')).toBeGreaterThan(order.indexOf('.mystery-cell'));
  });

  it('a 10-letter word fits one row at 320 px (cells 1em of 24 px, gaps 2 px, LCD padding 8 px)', () => {
    const gap = px(decl(T1, '.mystery-word', 'gap'));
    const lcdPad = px(decl(T1, '.lcd-strip', 'padding'));
    const cell = 24; // --text-lcd-min is 24 px up to 480 px wide
    const content = 320 - 2 * px(decl(T1, '.toy-screen', 'padding')?.split(' ')[1] ?? '') - 2 * 8 - 2 * lcdPad;
    expect(10 * cell + 9 * gap).toBeLessThanOrEqual(content);
  });

  it('still wraps long words (the wrap rule is in mystery.css and is not overridden)', () => {
    expect(mysteryCss).toMatch(/\.mystery-word\s*\{[^}]*flex-wrap:\s*wrap/);
    expect(rules.some((r) => r.decls.has('flex-wrap') && r.selectors.includes('.mystery-word'))).toBe(false);
  });

  it('leaves the two-row reservation of mystery.css at 420 px, and shortens it only for short phones', () => {
    expect(mysteryCss).toMatch(/max-width:\s*420px\)\s*\{\s*\.mystery-message,\s*\.mystery-wrong\s*\{\s*min-height:\s*2\.4em/);
    expect(decl(T2, '.mystery-message', 'min-height')).toBe('1.2em');
    expect(decl(T2, '.mystery-wrong', 'min-height')).toBe('1.2em');
    for (const media of [null, T1, T3]) {
      expect(decl(media, '.mystery-message', 'min-height')).toBeUndefined();
      expect(decl(media, '.mystery-wrong', 'min-height')).toBeUndefined();
    }
  });

  it('the longest Mystery line fits one row where the lines are one row (T2)', () => {
    // 20 characters at 16 px, letter-spacing 0.1em: 8 px each in VT323, 11.2 px in Courier New.
    const widest = 20 * 11.2;
    const lcdContent = 320 - 2 * 4 - 2 * 8 - 2 * px(decl(T2, '.lcd-strip', 'padding')?.split(' ')[1]);
    expect(widest).toBeLessThanOrEqual(lcdContent);
  });

  it('shrinks the ghost in T1 and more in T2', () => {
    const t1 = px(decl(T1, '.ghost-svg', 'width'));
    const t2 = px(decl(T2, '.ghost-svg', 'width'));
    expect(t1).toBeLessThan(80);
    expect(t2).toBeLessThan(t1);
    expect(px(decl(T1, '.ghost-svg', 'height'))).toBeLessThan(64);
  });

  it('does not touch colours, fonts or text size', () => {
    expect(css).not.toMatch(/(^|[;{\s])(color|background|background-color|font-family|font-size):/);
  });
});

// ---------------------------------------------------------------------------
// Safe areas and standalone (FIT-6)
// ---------------------------------------------------------------------------

describe('safe areas', () => {
  it('index.html asks for viewport-fit=cover and keeps the rest of the viewport tag', () => {
    const tag = /<meta name="viewport" content="([^"]*)"/.exec(indexHtml)?.[1] ?? '';
    expect(tag).toContain('width=device-width');
    expect(tag).toContain('initial-scale=1.0');
    expect(tag).toContain('viewport-fit=cover');
    expect(tag).not.toMatch(/user-scalable|maximum-scale/);
  });

  it('pads body and the splash on all four sides with env(safe-area-inset-*)', () => {
    for (const sel of ['body', '.splash']) {
      for (const side of ['top', 'right', 'bottom', 'left']) {
        expect(decl(null, sel, `padding-${side}`), `${sel} ${side}`).toBe(`env(safe-area-inset-${side}, 0px)`);
      }
    }
  });

  it('is imported by main.ts after mystery.css, and only stable-keypad.css comes after it', () => {
    const imports = mainTs.split('\n').filter((l) => /^import '\.\/styles\//.test(l));
    expect(imports.length).toBeGreaterThan(0);
    expect(imports[imports.length - 1]).toContain('stable-keypad.css');
    expect(imports[imports.length - 2]).toContain('phone-fit.css');
    expect(mainTs.indexOf('phone-fit.css')).toBeGreaterThan(mainTs.indexOf('mystery.css'));
  });

  it('leaves the iOS web-app tags that pwa-assets.test.ts reads', () => {
    expect(indexHtml).toContain('<meta name="apple-mobile-web-app-capable" content="yes"');
    expect(indexHtml).toContain('<meta name="apple-mobile-web-app-status-bar-style" content="black"');
    expect(indexHtml).toContain('<meta name="theme-color" content="#1A0A2E"');
  });
});
