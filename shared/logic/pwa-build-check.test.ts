import { describe, expect, it } from 'vitest';
import { checkBuild, type BuildCheckInput } from './pwa-build-check.js';
import { PRECACHE_BUDGET_BYTES, type PrecachePlan } from './pwa-precache.js';

const CLIPS = ['audio/words/cat.mp3', 'audio/letters/a.mp3'];
const FONTS = [
  'assets/vt323-1.woff2',
  'assets/nunito-6.woff2',
  'assets/nunito-7.woff2',
  'assets/dys-r.woff2',
  'assets/dys-b.woff2',
];
const ICONS = ['icons/icon-192.png', 'icons/icon-512.png'];

const URLS = [
  '/index.html',
  '/manifest.webmanifest',
  ...CLIPS.map((c) => `/${c}`),
  ...FONTS.map((f) => `/${f}`),
  ...ICONS.map((i) => `/${i}`),
];

function good(): BuildCheckInput {
  const plan: PrecachePlan = {
    urls: URLS,
    excluded: [],
    cacheName: 'spellbound-precache-0123456789abcdef',
    totalBytes: 1000,
  };
  return {
    plan,
    files: ['index.html', 'manifest.webmanifest', ...CLIPS, ...FONTS, ...ICONS],
    clips: CLIPS,
    fontFiles: FONTS,
    manifestIcons: ICONS,
    textFiles: [{ path: 'assets/app.css', text: 'body{}' }],
  };
}

function withPlan(over: Partial<PrecachePlan>, base = good()): BuildCheckInput {
  return { ...base, plan: { ...base.plan, ...over } };
}

describe('checkBuild', () => {
  it('passes a good build', () => {
    expect(checkBuild(good())).toEqual([]);
  });

  it('reports a missing shell', () => {
    const b = good();
    expect(checkBuild({ ...b, files: b.files.filter((f) => f !== 'index.html') })).toEqual([
      'index.html is missing',
    ]);
  });

  it('reports a missing clip', () => {
    const b = good();
    const problems = checkBuild({ ...b, files: b.files.filter((f) => f !== 'audio/words/cat.mp3') });
    expect(problems).toEqual(['clip missing: audio/words/cat.mp3']);
  });

  it('reports a clip that is present but not in the plan', () => {
    const problems = checkBuild(withPlan({ urls: URLS.filter((u) => u !== '/audio/letters/a.mp3') }));
    expect(problems).toEqual(['clip not in the precache: audio/letters/a.mp3']);
  });

  it('reports a font file that is not in the plan', () => {
    const problems = checkBuild(withPlan({ urls: URLS.filter((u) => u !== '/assets/dys-b.woff2') }));
    expect(problems).toEqual(['font file not in the precache: assets/dys-b.woff2']);
  });

  it('reports a missing manifest', () => {
    const problems = checkBuild(withPlan({ urls: URLS.filter((u) => u !== '/manifest.webmanifest') }));
    expect(problems).toEqual(['manifest.webmanifest is not in the precache']);
  });

  it('reports a manifest icon that is not in the plan', () => {
    const problems = checkBuild(withPlan({ urls: URLS.filter((u) => u !== '/icons/icon-512.png') }));
    expect(problems).toEqual(['manifest icon not in the precache: icons/icon-512.png']);
  });

  it('reports an /api/ url in the plan', () => {
    const problems = checkBuild(withPlan({ urls: [...URLS, '/api/x.json'] }));
    expect(problems).toEqual(['api path in the precache: /api/x.json']);
  });

  it('reports a third-party font host in a CSS text, without printing the text', () => {
    const b = good();
    const problems = checkBuild({
      ...b,
      textFiles: [{ path: 'assets/app.css', text: "@import url('https://fonts.googleapis.com/css2?family=X');" }],
    });
    expect(problems).toEqual(['third-party font host named in assets/app.css']);
    expect(problems.join('\n')).not.toContain('css2');
  });

  it('reports fewer than five fonts', () => {
    const b = good();
    const fonts = FONTS.slice(0, 4);
    expect(checkBuild({ ...b, fontFiles: fonts })).toEqual(['fewer than 5 font files (found 4)']);
  });

  it('reports a total over the budget, and accepts exactly the budget', () => {
    expect(checkBuild(withPlan({ totalBytes: PRECACHE_BUDGET_BYTES }))).toEqual([]);
    const problems = checkBuild(withPlan({ totalBytes: PRECACHE_BUDGET_BYTES + 1 }));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('over the');
  });
});
