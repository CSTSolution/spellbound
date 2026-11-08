/**
 * Tests for snap-messages.ts: fixed strings only, one for every status.
 * Refs: snap-slow-read bugfix spec.
 */

import { describe, expect, it } from 'vitest';
import type { UploadErrorStatus } from './api-client.js';
import { BUSY_ALMOST_AFTER_MS, BUSY_SLOW_AFTER_MS, MSG, uploadErrorMessage } from './snap-messages.js';

/** A Record forces this list to name every status: a new status fails to compile until it is added. */
const ALL_STATUSES: Record<UploadErrorStatus, true> = {
  bad_photo: true,
  unauthorized: true,
  rate_limited: true,
  unreadable: true,
  unavailable: true,
  network: true,
  aborted: true,
  timeout: true,
  server: true,
};

describe('uploadErrorMessage', () => {
  it('timeout gives the fixed too-long line', () => {
    expect(uploadErrorMessage('timeout')).toBe('That took too long. Try again, or type the words yourself.');
    expect(uploadErrorMessage('timeout')).toBe(MSG.timeout);
  });

  it('aborted still gives the cancel line, different from timeout', () => {
    expect(uploadErrorMessage('aborted')).toBe('Stopped. You can try again.');
    expect(uploadErrorMessage('aborted')).not.toBe(uploadErrorMessage('timeout'));
  });

  it('every UploadErrorStatus has a non-empty message with no markup', () => {
    for (const status of Object.keys(ALL_STATUSES) as UploadErrorStatus[]) {
      const msg = uploadErrorMessage(status);
      expect(msg.length, status).toBeGreaterThan(0);
      expect(msg, status).not.toMatch(/[<>]/);
    }
  });
});

describe('privacy notice', () => {
  it('keeps the photo sentences of SNAP-2.2 and ends with the voice sentence of VOICE-9.11', () => {
    expect(MSG.privacy).toContain('Only take a photo of the word list. Do not include names or faces.');
    expect(MSG.privacy).toContain(
      'The photo is sent to our server and to an AI service to read the words. It is not saved.',
    );
    expect(
      MSG.privacy.endsWith('The words are also sent to our server to make the voice. Please do not put names in lists.'),
    ).toBe(true);
  });
});

describe('busy messages', () => {
  it('are the three fixed lines, at 8 s and 20 s', () => {
    expect(MSG.busy).toBe('The ghost is reading your list…');
    expect(MSG.busySlow).toBe('Messy lists take a little longer. Still reading…');
    expect(MSG.busyAlmost).toBe('Almost there…');
    expect(BUSY_SLOW_AFTER_MS).toBe(8_000);
    expect(BUSY_ALMOST_AFTER_MS).toBe(20_000);
  });
});
