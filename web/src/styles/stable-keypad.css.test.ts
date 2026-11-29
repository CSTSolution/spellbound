/**
 * stable-keypad.css.test.ts — A text check of stable-keypad.css, and the height
 * budget computed from the CSS values. Happy-dom has no layout, so the real
 * positions are measured by the human (stable-keypad tasks, step 7).
 *
 * What can be checked here: the rules and their media queries; that the LCD
 * minimum height is at least the tallest ordinary content, computed from the
 * parsed values; and the estimated spare height at each size.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (name: string): string => readFileSync(new URL(name, import.meta.url), 'utf8');
const css = read('./stable-keypad.css');
const phoneCss = read('./phone-fit.css');
const mysteryCss = read('./mystery.css');
const mainTs = read('../main.ts');
const attemptTs = read('../components/AttemptDisplay.ts');
const replayTs = read('../components/ReplayButton.ts');

const COMPACT = '(max-width: 479px), (min-width: 480px) and (max-height: 939px)';
const SHORT = '(max-width: 479px) and (max-height: 600px)';
const PHONE_W = '(max-width: 479px)';
const DYS = "html[data-dyslexia-font='true']";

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

const mine = parseCss(css);
const phone = parseCss(phoneCss);

/** The last value of `prop` for `selector` inside `media` in a rule list. */
function decl(rules: Rule[], media: string | null, selector: string, prop: string): string | undefined {
  let value: string | undefined;
  for (const r of rules) {
    if (r.media !== media || !r.selectors.includes(selector)) continue;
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

/** The n-th value (0-based) of a padding shorthand, in px. */
const padPart = (v: string | undefined, n: number): number => px((v ?? '').split(' ')[n]);

/** `calc(var(--text-lcd-min) * 3.2 + 108px)`, or `max(calc(...), calc(...))`, as a function of F. */
function lcdHeight(value: string | undefined, f: number): number {
  const terms = [...(value ?? '').matchAll(/calc\(var\(--text-lcd-min\) \* ([0-9.]+) \+ ([0-9.]+)px\)/g)];
  if (terms.length === 0) throw new Error(`not an LCD height formula: ${String(value)}`);
  return Math.max(...terms.map((m) => Number(m[1]) * f + Number(m[2])));
}

const LINE = 19.2; // the 16 px dim LCD lines, line height 1.2

// ---------------------------------------------------------------------------
// The rules exist (SK-1)
// ---------------------------------------------------------------------------

describe('stable-keypad.css — rules', () => {
  it('has no user-agent, device or try_files-style check, and no sideways scroll', () => {
    const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(noComments).not.toMatch(/user-?agent|iphone|android|ipad|try_files|@supports\s*\(-webkit-touch-callout/i);
    expect(noComments).not.toMatch(/overflow(-x)?:\s*(scroll|auto)/);
  });

  it('uses only width and height media queries, and the compact one is the one in phone-fit.css', () => {
    const queries = new Set(mine.map((r) => r.media).filter((m): m is string => m !== null));
    expect([...queries].sort()).toEqual([COMPACT, SHORT, PHONE_W].sort());
    expect(phoneCss).toContain(`@media ${COMPACT} {`);
    expect(phoneCss).toContain(`@media ${SHORT} {`);
  });

  it('gives the LCD one minimum height per layout, and does not set a fixed height or max-height', () => {
    expect(decl(mine, null, '.lcd-strip', 'min-height')).toBe(
      'max( calc(var(--text-lcd-min) * 3.2 + 142px), calc(var(--text-lcd-min) * 1.5 + 190px) )',
    );
    expect(decl(mine, COMPACT, '.lcd-strip', 'min-height')).toBe('calc(var(--text-lcd-min) * 3.2 + 108px)');
    expect(decl(mine, SHORT, '.lcd-strip', 'min-height')).toBe('140px');
    for (const r of mine) {
      expect(r.decls.has('max-height'), r.selectors.join(',')).toBe(false);
      if (r.selectors.includes('.lcd-strip')) expect(r.decls.has('height')).toBe(false);
    }
  });

  it('makes the ghost a block (no font-dependent gap under it)', () => {
    expect(decl(mine, null, '.ghost-svg', 'display')).toBe('block');
  });

  it('keeps Replay in its place when it is hidden: invisible, not removed, and still `hidden` in the DOM', () => {
    const sel = '.toy-screen > .toy-shell > .replay-btn[hidden]';
    expect(decl(mine, null, sel, 'display')).toBe('flex');
    expect(decl(mine, null, sel, 'visibility')).toBe('hidden');
    expect(replayTs).toContain('btn.hidden = !visible');
  });

  it('moves the attempt line style out of the component and into the CSS', () => {
    expect(attemptTs).not.toMatch(/style\.(minHeight|letterSpacing|textAlign)/);
    expect(decl(mine, null, '.lcd-attempt', 'min-height')).toBe('2em');
    expect(decl(mine, null, '.lcd-attempt', 'letter-spacing')).toBe('0.25em');
    expect(decl(mine, null, '.lcd-attempt', 'text-align')).toBe('center');
    expect(decl(mine, COMPACT, '.lcd-attempt', 'letter-spacing')).toBe('0.1em');
    expect(decl(mine, SHORT, '.lcd-attempt', 'min-height')).toBe('1.2em');
  });

  it('keeps the LCD content centred (shell.css centres it; this file does not override that)', () => {
    const shellCss = read('./shell.css');
    expect(shellCss).toMatch(/\.lcd-strip\s*\{[^}]*align-items:\s*center;[^}]*justify-content:\s*center/);
    for (const r of mine) expect(r.decls.has('justify-content') || r.decls.has('align-items')).toBe(false);
  });

  it('one-row Mystery message and wrong-letters lines in the compact layout; mystery.css keeps its own rule', () => {
    expect(decl(mine, COMPACT, '.mystery-message', 'min-height')).toBe('1.2em');
    expect(decl(mine, COMPACT, '.mystery-wrong', 'min-height')).toBe('1.2em');
    expect(mysteryCss).toMatch(/max-width:\s*420px\)\s*\{\s*\.mystery-message,\s*\.mystery-wrong\s*\{\s*min-height:\s*2\.4em/);
  });

  it('SK-5: with the dyslexia font on, the mode buttons stay on one row on phones', () => {
    const baseCss = read('./base.css');
    const sel = `${DYS} .mode-selector .mode-btn.mode-btn`;
    // The spacing comes from base.css; the override is narrow and only for phone widths.
    expect(baseCss).toMatch(/letter-spacing:\s*0\.05em/);
    expect(decl(mine, null, sel, 'letter-spacing')).toBeUndefined();
    expect(decl(mine, PHONE_W, sel, 'letter-spacing')).toBe('0');
    expect(decl(mine, PHONE_W, sel, 'word-spacing')).toBe('0');
    expect(decl(mine, PHONE_W, sel, 'white-space')).toBe('nowrap');
    expect(decl(mine, PHONE_W, `${DYS} .mode-selector`, 'flex-wrap')).toBe('nowrap');
    // No other element loses its spacing: reading text keeps it.
    for (const r of mine) {
      if (r.decls.has('letter-spacing') && r.selectors.some((s) => s.includes(DYS))) {
        expect(r.selectors).toEqual([sel]);
      }
    }
  });

  it('SK-5: the mode buttons keep their height, labels and names; padding stays a real tap area', () => {
    const sel = `${DYS} .mode-selector .mode-btn.mode-btn`;
    for (const r of mine) {
      if (!r.selectors.some((s) => s.includes('.mode-btn') || s.includes('.mode-selector'))) continue;
      for (const prop of ['height', 'min-height', 'font-size', 'content']) expect(r.decls.has(prop), prop).toBe(false);
    }
    expect(px(decl(mine, PHONE_W, sel, 'padding-left'))).toBeGreaterThanOrEqual(4);
    expect(read('./shell.css')).toMatch(/\.mode-btn\s*\{[^}]*min-height:\s*44px/);
    // Specificity: three class/attribute parts plus two elements in base.css (0,3,2); ours is (0,4,1).
    const attrAndClasses = (s: string): number => (s.match(/\.|\[/g) ?? []).length;
    expect(attrAndClasses(sel)).toBeGreaterThan(attrAndClasses(":not(.key):not(.lcd-text)") + 1);
    const labels = read('../components/ModeSelector.ts');
    expect(labels).toContain("'🔊 Spell'");
    expect(labels).toContain("'🔡 Say It'");
  });

  it('SK-5: the three labels fit one row at 320 px (rough estimate; the real check is in a browser)', () => {
    const row = 320 - 2 * 4; // toy-screen padding 4 px
    const budget = row - 2 * 4 - 3 * 2 * 4; // minus two 4 px gaps and 4 px padding each side: 280 px
    // Emoji count as 1.5 em, letters and spaces as 0.65 em (a typical OpenDyslexic Bold advance) at 14.4 px.
    const em = (text: string): number => [...text].reduce((n, c) => n + (c.codePointAt(0)! > 0x2000 ? 1.5 : 0.65), 0);
    const total = ['🔊 Spell', '🔡 Say It', '👻 Mystery'].reduce((n, t) => n + em(t) * 14.4, 0);
    expect(total).toBeLessThanOrEqual(budget);
  });

  it('is the last style imported by main.ts', () => {
    const imports = mainTs.split('\n').filter((l) => /^import '\.\/styles\//.test(l));
    expect(imports[imports.length - 1]).toContain('stable-keypad.css');
  });

  it('makes no tap target smaller than 44 px and does not touch colours, fonts or text size', () => {
    const targets = ['.key', '.replay-btn', '.shell-icon-btn', '.mode-btn', '.big-btn', '.toy-bar__parent', '.pack-picker__select'];
    for (const r of mine) {
      if (!r.selectors.some((s) => targets.some((t) => s.includes(t)))) continue;
      for (const prop of ['height', 'min-height', 'width', 'min-width']) {
        const v = r.decls.get(prop);
        if (v !== undefined && v.endsWith('px')) expect(px(v), `${r.selectors.join(',')} ${prop}`).toBeGreaterThanOrEqual(44);
      }
    }
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/(^|[;{\s])(color|background|background-color|font-family|font-size):/);
  });
});

// ---------------------------------------------------------------------------
// The LCD minimum is at least the tallest ordinary content (SK-1, SK-4)
// ---------------------------------------------------------------------------

type Contents = { typing: number; reveal: number; hint: number; mystery: number };

describe('stable-keypad.css — the LCD is as tall as its tallest ordinary content', () => {
  /** Content heights of a layout; the LCD lines are 16 px dim lines, cells 1.5 F, text 1.2 F. */
  function contents(o: { pad: number; ghost: number; gap: number; myGap: number; f: number; attemptEm: number }): Contents {
    const { pad, ghost, gap, myGap, f, attemptEm } = o;
    const head = pad + ghost + gap;
    const typing = head + LINE + gap + attemptEm * f;
    return {
      typing,
      reveal: typing + gap + 1.2 * f, // the revealed word, then the (empty) attempt line
      hint: typing + gap + 1.2 * f, // `WORD: ...` after the attempt line
      mystery: head + 3 * LINE + 3 * myGap + 1.5 * f, // message, cells, wrong letters, tries left: 3 gaps
    };
  }
  const tallest = (c: Contents): number => Math.max(c.typing, c.reveal, c.hint, c.mystery);

  // Compact layout: values from phone-fit.css T1 (the strip) and mystery gap.
  const compact = (f: number): Contents =>
    contents({
      pad: 2 * padPart(decl(phone, COMPACT, '.lcd-strip', 'padding'), 0),
      ghost: px(decl(phone, COMPACT, '.ghost-svg', 'height')),
      gap: px(decl(phone, COMPACT, '.lcd-strip', 'gap')),
      myGap: px(decl(phone, COMPACT, '.mystery', 'gap')),
      f,
      attemptEm: 2,
    });

  it('compact, 24 px LCD font (phones): every state fits, with little room to spare', () => {
    const c = compact(24);
    const h = lcdHeight(decl(mine, COMPACT, '.lcd-strip', 'min-height'), 24);
    expect(tallest(c)).toBeLessThanOrEqual(h);
    expect(h - tallest(c)).toBeLessThanOrEqual(8); // not a tall empty LCD
    expect(c.hint).toBeLessThanOrEqual(h); // SK-4
  });

  it('compact, 40 px LCD font (a laptop): every state fits', () => {
    const c = compact(40);
    const h = lcdHeight(decl(mine, COMPACT, '.lcd-strip', 'min-height'), 40);
    expect(tallest(c)).toBeLessThanOrEqual(h);
    expect(h - tallest(c)).toBeLessThanOrEqual(8);
  });

  it('short phones: every state fits', () => {
    const t2 = padPart(decl(mine, SHORT, '.lcd-strip', 'padding'), 0);
    const c = contents({
      pad: 2 * t2,
      ghost: px(decl(mine, SHORT, '.ghost-svg', 'height')),
      gap: px(decl(mine, SHORT, '.lcd-strip', 'gap')),
      myGap: px(decl(mine, SHORT, '.mystery', 'gap')),
      f: 24,
      attemptEm: 1.2,
    });
    const h = px(decl(mine, SHORT, '.lcd-strip', 'min-height'));
    expect(tallest(c)).toBeLessThanOrEqual(h);
    expect(h - tallest(c)).toBeLessThanOrEqual(8);
  });

  it('roomy layout (shell.css: padding 16, ghost 64, gap 8), 24 and 40 px font: every state fits', () => {
    for (const f of [24, 40]) {
      const c = contents({ pad: 32, ghost: 64, gap: 8, myGap: 8, f, attemptEm: 2 });
      const h = lcdHeight(decl(mine, null, '.lcd-strip', 'min-height'), f);
      expect(tallest(c), `F = ${String(f)}`).toBeLessThanOrEqual(h);
      expect(h - tallest(c)).toBeLessThanOrEqual(8);
    }
  });

  it('the revealed word and ten typed letters take one row in the narrowest LCD', () => {
    // VT323: advance 0.4 F. Ten letters are 19 characters (letters and spaces).
    const row = (f: number, spacingEm: number): number => 19 * (0.4 + spacingEm) * f;
    expect(row(24, 0.1)).toBeLessThanOrEqual(320 - 2 * 4 - 2 * 8 - 2 * 8); // typed, 320 px phone: 228 of 280
    expect(row(24, 0.1)).toBeLessThanOrEqual(280); // revealed word
    expect(row(40, 0.1)).toBeLessThanOrEqual(480 - 2 * 4 - 2 * 8 - 2 * 8); // typed, laptop: 380 of 440
    expect(row(24, 0.25)).toBeLessThanOrEqual(480 - 2 * 16 - 2 * 24 - 2 * 24); // roomy layout at 480 px wide: 296 of 352
  });

  it('the quiet hint and the longest Mystery lines fit one row at 320 px (SK-4)', () => {
    const lcdContent = 320 - 2 * 4 - 2 * 8 - 2 * 8;
    for (const text of ['TAP REPLAY TO HEAR!', 'NOT IN IT: Q X Z W V', 'NO Q. TRY ANOTHER!']) {
      expect(text.length * (0.4 + 0.1) * 16, text).toBeLessThanOrEqual(lcdContent); // VT323
      expect(text.length * (0.6 + 0.1) * 16, text).toBeLessThanOrEqual(lcdContent); // fallback font
    }
  });
});

// ---------------------------------------------------------------------------
// The whole toy fits (SK-2, SK-3): estimates from the CSS values
// ---------------------------------------------------------------------------

describe('stable-keypad.css — estimated spare height below the mode buttons', () => {
  const tier1Chrome = (keyH: number, keys: { rows: number }): number => {
    const barPad = padPart(decl(phone, COMPACT, '.toy-bar', 'padding'), 0);
    const screenPad = padPart(decl(phone, COMPACT, '.toy-screen', 'padding'), 0);
    const shellPad = decl(phone, COMPACT, '.toy-screen > .toy-shell', 'padding');
    const gap = px(decl(phone, COMPACT, '.toy-screen > .toy-shell', 'gap'));
    const screenGap = px(decl(phone, COMPACT, '.toy-screen', 'gap'));
    const keypad = keys.rows * keyH + (keys.rows - 1) * 4;
    // bar + page pad + shell pad-top | LCD | gap, controls row (44), gap, keypad, shell pad-bottom, gap, modes (44)
    return barPad + 48 + screenPad + padPart(shellPad, 0) + gap + 44 + gap + keypad + padPart(shellPad, 2) + screenGap + 44;
  };

  const spare = (vh: number, lcd: number, chrome: number): number => vh - (chrome + lcd);

  it('phones 390x664, 375x667, 360x640: at least 40 px', () => {
    const lcd = lcdHeight(decl(mine, COMPACT, '.lcd-strip', 'min-height'), 24);
    const chrome = tier1Chrome(44, { rows: 4 });
    expect(chrome).toBe(380);
    for (const vh of [664, 667, 640]) expect(spare(vh, lcd, chrome), `${String(vh)} px high`).toBeGreaterThanOrEqual(40);
  });

  it('laptops 1280x800 and 1280x720: the mode buttons and the page padding are inside the viewport', () => {
    const lcd = lcdHeight(decl(mine, COMPACT, '.lcd-strip', 'min-height'), 40);
    const chrome = tier1Chrome(48, { rows: 4 });
    const bottomPad = padPart(decl(phone, COMPACT, '.toy-screen', 'padding'), 2);
    expect(chrome).toBe(396);
    for (const vh of [800, 720]) {
      expect(spare(vh, lcd, chrome) - bottomPad, `${String(vh)} px high`).toBeGreaterThanOrEqual(0);
    }
  });

  it('roomy screens (940 px high and up): the whole toy fits with its page padding', () => {
    // Measured above the keys (key top = LCD + 265.5) + 5 rows of 48 px with 4 px gaps + shell 32 + gap 16 + modes 44, page padding 16.
    const lcd = lcdHeight(decl(mine, null, '.lcd-strip', 'min-height'), 40);
    const total = 265.5 + lcd + (5 * 48 + 4 * 4) + 32 + 16 + 44 + 16;
    expect(total).toBeLessThanOrEqual(940);
  });

  it('320x568: estimate arithmetic only (30 px); the measured value is 21 px, see stable-keypad/tasks.md', () => {
    // This checks the sum of the CSS values, not the rendered layout. Same sum with the short-phone values of this file. A change to any of them shows up here.
    const lcd = px(decl(mine, SHORT, '.lcd-strip', 'min-height'));
    const barPad = px(decl(mine, SHORT, '.toy-bar', 'padding-top'));
    const screenPad = px(decl(mine, SHORT, '.toy-screen', 'padding-top'));
    const shellPad = decl(mine, SHORT, '.toy-screen > .toy-shell', 'padding');
    const gap = px(decl(mine, SHORT, '.toy-screen > .toy-shell', 'gap'));
    const screenGap = px(decl(mine, SHORT, '.toy-screen', 'gap'));
    const chrome = barPad + 48 + screenPad + padPart(shellPad, 0) + gap + 44 + gap + (5 * 44 + 4 * 4) + padPart(shellPad, 2) + screenGap + 44;
    expect(spare(568, lcd, chrome)).toBe(30);
  });
});
