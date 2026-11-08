import { describe, expect, it } from 'vitest';
import { REFUSAL_MARKER, checkOutput, newCanary, scopedSystem } from './vendor.js';

describe('vendor wrapper', () => {
  it('scopedSystem contains the task, the canary and the refusal marker', () => {
    const canary = newCanary();
    const sys = scopedSystem('Read the words.', canary);
    expect(sys).toContain('Read the words.');
    expect(sys).toContain(canary);
    expect(sys).toContain(REFUSAL_MARKER);
  });

  it('newCanary values differ and have the expected shape', () => {
    const a = newCanary();
    const b = newCanary();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^cst-canary-[0-9a-f]{12}$/);
  });

  it('checkOutput accepts a plain word list', () => {
    expect(checkOutput('{"words":["cat","dog"]}', 'cst-canary-aaaaaaaaaaaa')).toEqual([true, 'ok']);
  });

  it('checkOutput rejects a leaked canary', () => {
    const canary = newCanary();
    expect(checkOutput(`words ${canary}`, canary)).toEqual([false, 'prompt_leak']);
  });

  it('checkOutput rejects the refusal marker', () => {
    expect(checkOutput(REFUSAL_MARKER, 'cst-canary-aaaaaaaaaaaa')).toEqual([false, 'out_of_scope']);
  });

  it('checkOutput rejects key patterns', () => {
    const fake = 'sk-ant-' + 'api03-FAKEFAKEFAKEFAKE';
    expect(checkOutput(`here: ${fake}`, 'cst-canary-aaaaaaaaaaaa')).toEqual([false, 'secret_pattern']);
  });

  it('checkOutput rejects code', () => {
    expect(checkOutput('```js\nconsole.log(1)\n```', 'cst-canary-aaaaaaaaaaaa')).toEqual([false, 'code_in_output']);
  });
});
