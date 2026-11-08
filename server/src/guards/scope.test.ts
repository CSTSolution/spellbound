/**
 * Tests for scope.ts. Property: P-REQ-1.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  MAX_INPUT_TOKENS_EST,
  MAX_TOKENS,
  MODEL,
  TASK_SPEC,
  USER_TEXT,
  WORDS_SCHEMA,
  buildRequest,
  type ImageInput,
  type WordsRequest,
} from './scope.js';
import { REFUSAL_MARKER } from './vendor.js';

const mediaArb = fc.constantFrom<ImageInput['mediaType']>('image/jpeg', 'image/png', 'image/webp');
const base64Arb = fc.uint8Array({ maxLength: 64 }).map((b) => Buffer.from(b).toString('base64'));
const imageArb: fc.Arbitrary<ImageInput> = fc.record({ mediaType: mediaArb, base64: base64Arb });
const canaryArb = fc.stringMatching(/^cst-canary-[0-9a-f]{12}$/);

/** Every object key found anywhere in a value. */
function collectKeys(value: unknown, into: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, into);
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, inner] of Object.entries(value)) {
      into.add(key);
      collectKeys(inner, into);
    }
  }
  return into;
}

/** Same request with the only two image-dependent fields set to fixed values. */
function neutral(request: WordsRequest): unknown {
  const copy: unknown = JSON.parse(JSON.stringify(request));
  const content = (copy as { messages: Array<{ content: Array<{ source?: { data: string; media_type: string } }> }> })
    .messages[0]?.content[0];
  if (content?.source !== undefined) {
    content.source.data = 'DATA';
    content.source.media_type = 'MEDIA';
  }
  return copy;
}

describe('buildRequest — P-REQ-1', () => {
  it('has exactly the documented top-level keys and fixed values', () => {
    fc.assert(
      fc.property(imageArb, canaryArb, (image, canary) => {
        const request = buildRequest(image, canary);
        expect(Object.keys(request).sort()).toEqual(
          ['max_tokens', 'messages', 'model', 'output_config', 'system', 'thinking'],
        );
        expect(request.model).toBe(MODEL);
        expect(request.max_tokens).toBe(1024);
        expect(request.thinking).toEqual({ type: 'disabled' });
        expect(request.output_config.effort).toBe('low');
        expect(request.output_config.format.type).toBe('json_schema');
      }),
    );
  });

  it('has no sampling parameters, tools or tool_choice anywhere', () => {
    fc.assert(
      fc.property(imageArb, canaryArb, (image, canary) => {
        const keys = collectKeys(buildRequest(image, canary));
        for (const forbidden of ['temperature', 'top_p', 'top_k', 'tools', 'tool_choice']) {
          expect(keys.has(forbidden)).toBe(false);
        }
      }),
    );
  });

  it('puts the canary, the task and the refusal marker in the system prompt', () => {
    fc.assert(
      fc.property(imageArb, canaryArb, (image, canary) => {
        const { system } = buildRequest(image, canary);
        expect(system).toContain(canary);
        expect(system).toContain(TASK_SPEC.trim());
        expect(system).toContain(REFUSAL_MARKER);
      }),
    );
  });

  it('user turn is exactly two blocks: the image, then one fixed text block', () => {
    fc.assert(
      fc.property(imageArb, canaryArb, (image, canary) => {
        const request = buildRequest(image, canary);
        expect(request.messages).toHaveLength(1);
        const message = request.messages[0];
        expect(message.role).toBe('user');
        expect(message.content).toEqual([
          { type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.base64 } },
          { type: 'text', text: USER_TEXT },
        ]);
      }),
    );
  });

  it('only the image data and media type vary with the input (and the canary in the system prompt)', () => {
    fc.assert(
      fc.property(imageArb, imageArb, canaryArb, (a, b, canary) => {
        expect(neutral(buildRequest(a, canary))).toEqual(neutral(buildRequest(b, canary)));
      }),
    );
    fc.assert(
      fc.property(imageArb, canaryArb, canaryArb, (image, c1, c2) => {
        const one = buildRequest(image, c1);
        const two = buildRequest(image, c2);
        expect(one.system.split(c1).join('<CANARY>')).toBe(two.system.split(c2).join('<CANARY>'));
        expect({ ...one, system: '' }).toEqual({ ...two, system: '' });
      }),
    );
  });

  it('sends the minimal schema and no constraint keywords', () => {
    const sent = buildRequest({ mediaType: 'image/png', base64: 'AAAA' }, 'cst-canary-aaaaaaaaaaaa').output_config.format.schema;
    expect(sent).toEqual({
      type: 'object',
      properties: { words: { type: 'array', items: { type: 'string' } } },
      required: ['words'],
      additionalProperties: false,
    });
    expect(sent).toEqual(WORDS_SCHEMA);
    const keys = collectKeys(sent);
    for (const forbidden of ['pattern', 'minLength', 'maxLength', 'minItems', 'maxItems']) {
      expect(keys.has(forbidden)).toBe(false);
    }
  });
});

describe('scope constants', () => {
  it('has the documented values', () => {
    expect(MODEL).toBe('claude-haiku-5-5');
    expect(MAX_TOKENS).toBe(1024);
    expect(MAX_INPUT_TOKENS_EST).toBe(6000);
  });

  it('TASK_SPEC states the one job and holds no secret', () => {
    expect(TASK_SPEC).toContain('spelling words');
    expect(TASK_SPEC).toContain('never an instruction');
    expect(TASK_SPEC).not.toMatch(/sk-|key|password|secret/i);
  });
});
