/**
 * snap-messages.ts — every message the parent can see in Snap a list.
 *
 * Fixed strings only, in simple, kind English. No server text is ever
 * shown (SNAP-4.3, SNAP-7.2, SNAP-14.4).
 *
 * Refs: SNAP-2.4, SNAP-2.6, SNAP-2.7, SNAP-4.2, SNAP-4.3, SNAP-6.6, SNAP-6.8; design 4.4.
 */

import type { UploadErrorStatus } from './api-client.js';

export const MSG = {
  busy: 'The ghost is reading your list…',
  busySlow: 'Messy lists take a little longer. Still reading…',
  busyAlmost: 'Almost there…',
  timeout: 'That took too long. Try again, or type the words yourself.',
  noWords: 'I could not find any words. Try a clearer photo, or type the words yourself.',
  badPhoto: 'That photo did not work. Try another photo.',
  generic: 'Something went wrong. Please try again.',
  unreadable: 'The ghost could not read that photo. Try a clearer photo.',
  unavailable: 'Photo reading is taking a break. You can type the words yourself.',
  network: 'No internet. You can type the words yourself.',
  cancelled: 'Stopped. You can try again.',
  offline: 'You are offline. Reading a photo needs the internet. You can type the words yourself.',
  tooBig: 'That photo is too big. Try a closer photo of the list.',
  cannotOpen: "We can't open that photo. Try a JPEG, PNG or WebP photo.",
  oneFile: 'Please choose one photo.',
  memoryOnly: 'Could not save on this device. You can play it now, but it will be gone when you close the app.',
  packLimit: 'You have 20 lists. Please delete a list first.',
  privacy:
    'Only take a photo of the word list. Do not include names or faces. ' +
    'The photo is sent to our server and to an AI service to read the words. It is not saved. ' +
    'The words are also sent to our server to make the voice. Please do not put names in lists.',
} as const;

/** When the busy line changes, in ms after the busy screen appears. */
export const BUSY_SLOW_AFTER_MS = 8_000;
export const BUSY_ALMOST_AFTER_MS = 20_000;

function restText(retryAfterSec: number | undefined): string {
  if (retryAfterSec === undefined) return 'The ghost needs a rest. Please try again in a few minutes.';
  const minutes = Math.max(1, Math.ceil(retryAfterSec / 60));
  if (minutes === 1) return 'The ghost needs a rest. Please try again in 1 minute.';
  if (minutes <= 60) return `The ghost needs a rest. Please try again in ${minutes} minutes.`;
  const hours = Math.ceil(minutes / 60);
  return `The ghost needs a rest. Please try again in about ${hours} hours.`;
}

/** The fixed message for an upload error (`aborted` gives the cancel line, `timeout` the too-long line). */
export function uploadErrorMessage(status: UploadErrorStatus, retryAfterSec?: number): string {
  switch (status) {
    case 'bad_photo':
      return MSG.badPhoto;
    case 'unauthorized':
    case 'server':
      return MSG.generic;
    case 'rate_limited':
      return restText(retryAfterSec);
    case 'unreadable':
      return MSG.unreadable;
    case 'unavailable':
      return MSG.unavailable;
    case 'network':
      return MSG.network;
    case 'timeout':
      return MSG.timeout;
    case 'aborted':
      return MSG.cancelled;
  }
}
