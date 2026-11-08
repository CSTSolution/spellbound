/**
 * SnapListScreen.ts — photo of a school spelling list → reviewed custom pack.
 *
 * Stages: capture → busy → review → saved.
 * The parent gate guards the whole grown-ups area and is shown by
 * ParentScreen before this screen can be reached (SNAP-1.2, bugfix
 * grown-ups-gate), so there is no gate stage here.
 *  - capture: privacy notice, "Take a photo", "Choose a photo", and
 *             "Type the words myself" (no network, SNAP-1.8). Errors show
 *             a fixed message and keep manual entry available (SNAP-4.4).
 *  - busy:    "The ghost is reading your list…" with Cancel (aborts). After
 *             8 s and 20 s the line changes (fixed strings); the timers are
 *             cleared on result, Cancel, timeout and destroy.
 *  - review:  WordReview.
 *  - saved:   confirmation, or the in-memory notice when storage failed.
 *
 * Only fixed strings are shown; words and titles go through setText or
 * input values (SNAP-7.1, SNAP-7.2). The api client and the downscaler are
 * injected so tests need no network and no canvas.
 *
 * Refs: SNAP-1.1, SNAP-1.8, SNAP-2.1, SNAP-2.2, SNAP-2.7, SNAP-4.2 to
 *       SNAP-4.4, SNAP-6.6, SNAP-6.8; design 4.3, 4.4.
 */

import type { ApiClient } from '../lib/api-client.js';
import { defaultClock, type Clock } from '../lib/clock.js';
import type { OnlineStatus } from '../lib/online-status.js';
import type { DownscaleResult } from '../lib/image-downscale.js';
import { buildCustomPack, type CustomPackStore } from '../lib/custom-packs.js';
import { BUSY_ALMOST_AFTER_MS, BUSY_SLOW_AFTER_MS, MSG, uploadErrorMessage } from '../lib/snap-messages.js';
import { setText, textEl } from '../lib/dom-text.js';
import { createWordReview } from '../components/WordReview.js';

export type SnapListDeps = {
  api: Pick<ApiClient, 'uploadList'>;
  downscale: (file: Blob) => Promise<DownscaleResult>;
  packs: CustomPackStore;
  /** Leave Snap a list (back to the parent area). */
  onExit: () => void;
  /** Play a saved pack on the toy. */
  onPlay: (packId: string) => void;
  random?: () => number;
  confirm?: (message: string) => boolean;
  /** Timers for the busy messages. Default: the global timers. */
  clock?: Clock;
  /**
   * The offline hint. While it says offline, the capture stage shows the
   * offline message and no photo controls (PWA-7.2, PWA-7.3).
   */
  online?: Pick<OnlineStatus, 'isOffline' | 'subscribe'>;
};

export function mountSnapListScreen(container: HTMLElement, deps: SnapListDeps): () => void {
  const random = deps.random ?? Math.random;
  const clock = deps.clock ?? defaultClock;

  const root = document.createElement('div');
  root.className = 'snap';
  container.appendChild(root);

  let inflight: AbortController | null = null;
  let alive = true;
  let busyTimers: unknown[] = [];
  let stage: 'capture' | 'busy' | 'review' | 'saved' = 'capture';
  /** What the capture stage was last asked to show (the offline message only overrides it). */
  let lastMessage = '';
  let lastOffer = false;

  /** Stop the busy-message timers. Safe to call at any time. */
  function clearBusyTimers(): void {
    for (const t of busyTimers) clock.clearTimeout(t);
    busyTimers = [];
  }

  function cleanupStage(): void {
    clearBusyTimers(); // every stage change (result, Cancel, timeout, destroy) stops them
  }

  /** Replace the stage and move focus to its heading, so keyboard and screen-reader users follow. */
  function setStage(nodes: Node[], focusTarget?: HTMLElement): void {
    cleanupStage();
    root.replaceChildren(...nodes);
    const target = focusTarget ?? root.querySelector<HTMLElement>('h2');
    if (target !== null) {
      if (target.tagName === 'H2') target.tabIndex = -1;
      target.focus();
    }
  }

  function backButton(label = 'Back'): HTMLButtonElement {
    const b = textEl('button', 'big-btn', label);
    b.type = 'button';
    b.addEventListener('click', () => deps.onExit());
    return b;
  }

  /** Decorative icon (hidden from screen readers) + visible text. */
  function iconText(icon: string, text: string): Node[] {
    const i = textEl('span', 'btn-icon', icon);
    i.setAttribute('aria-hidden', 'true');
    return [i, textEl('span', '', text)];
  }

  // ── Capture ────────────────────────────────────────────────────────────
  function fileControl(icon: string, text: string, capture: boolean): { label: HTMLLabelElement; input: HTMLInputElement } {
    const label = document.createElement('label');
    label.className = 'big-btn big-btn--file';
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    if (capture) input.setAttribute('capture', 'environment');
    input.className = 'visually-hidden';
    label.append(input, ...iconText(icon, text));
    input.addEventListener('change', () => {
      void onFiles(input);
    });
    return { label, input };
  }

  function showCapture(requestedMessage = '', requestedOffer = false): void {
    stage = 'capture';
    // Remember what was asked for; the offline message only overrides what is shown.
    lastMessage = requestedMessage;
    lastOffer = requestedOffer;
    const offline = deps.online?.isOffline() === true;
    const message = offline ? MSG.offline : requestedMessage;
    const offerManual = offline ? true : requestedOffer;

    const heading = textEl('h2', 'panel-title', 'Snap a list');
    const notice = textEl('p', 'notice', MSG.privacy);
    notice.setAttribute('role', 'note');

    // Offline: no photo controls (reading a photo needs the internet, PWA-7.2).
    const photoRow = document.createElement('div');
    photoRow.className = 'panel-actions';
    if (!offline) {
      const take = fileControl('📷', 'Take a photo', true);
      const choose = fileControl('🖼️', 'Choose a photo', false);
      photoRow.append(take.label, choose.label);
    }

    const status = textEl('p', 'lcd-line', '');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.hidden = message === '';

    const manual = document.createElement('button');
    manual.className = offerManual ? 'big-btn big-btn--primary' : 'big-btn';
    manual.append(...iconText('✏️', 'Type the words myself'));
    manual.type = 'button';
    manual.addEventListener('click', () => showReview([]));

    const actions = document.createElement('div');
    actions.className = 'panel-actions';
    actions.append(manual, backButton());

    setStage(offline ? [heading, notice, status, actions] : [heading, notice, photoRow, status, actions]);
    // Write the message after the live region is in the page, so it is announced.
    setText(status, message);
  }

  async function onFiles(input: HTMLInputElement): Promise<void> {
    const files = input.files;
    const count = files?.length ?? 0;
    const file = count === 1 ? files?.item(0) ?? null : null;
    input.value = '';
    if (count === 0) return;
    // Offline hint set: make no request and say so (PWA-7.3).
    if (deps.online?.isOffline() === true) {
      showCapture();
      return;
    }
    if (file === null) {
      showCapture(MSG.oneFile);
      return;
    }

    const ctrl = new AbortController();
    inflight = ctrl;
    showBusy(ctrl);

    const scaled = await deps.downscale(file);
    if (!alive || ctrl.signal.aborted) return;
    if (scaled.kind === 'too_big') {
      inflight = null;
      showCapture(MSG.tooBig);
      return;
    }
    if (scaled.kind === 'cannot_decode') {
      inflight = null;
      showCapture(MSG.cannotOpen);
      return;
    }

    const result = await deps.api.uploadList(scaled.blob, ctrl.signal);
    if (!alive || ctrl.signal.aborted) return;
    inflight = null;

    if (result.kind === 'words') {
      if (result.words.length === 0) showCapture(MSG.noWords, true);
      else showReview(result.words);
      return;
    }
    const offerManual = result.status === 'unavailable' || result.status === 'network' || result.status === 'timeout';
    showCapture(uploadErrorMessage(result.status, result.retryAfterSec), offerManual);
  }

  // ── Busy ───────────────────────────────────────────────────────────────
  function showBusy(ctrl: AbortController): void {
    stage = 'busy';
    const heading = textEl('h2', 'panel-title', 'Reading the photo');
    const status = textEl('p', 'lcd-line lcd-line--busy', '');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');

    const cancel = textEl('button', 'big-btn', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', () => {
      ctrl.abort();
      inflight = null;
      showCapture(MSG.cancelled);
    });
    const actions = document.createElement('div');
    actions.className = 'panel-actions';
    actions.append(cancel);
    setStage([heading, status, actions], cancel);
    setText(status, MSG.busy);
    // The line changes as time passes. The timers start here, so the
    // downscale step counts. setStage (any later stage) clears them.
    const later = (ms: number, text: string): void => {
      busyTimers.push(
        clock.setTimeout(() => {
          if (alive) setText(status, text);
        }, ms),
      );
    };
    later(BUSY_SLOW_AFTER_MS, MSG.busySlow);
    later(BUSY_ALMOST_AFTER_MS, MSG.busyAlmost);
  }

  // ── Review ─────────────────────────────────────────────────────────────
  function showReview(words: string[]): void {
    stage = 'review';
    const review = createWordReview({
      words,
      onCancel: () => showCapture(),
      onSave: (title, list) => {
        const pack = buildCustomPack(title, list, random);
        if (pack === null) {
          review.showMessage(MSG.generic);
          return;
        }
        const r = deps.packs.save(pack);
        if (r === 'limit') {
          review.showMessage(MSG.packLimit);
          return;
        }
        showSaved(pack.id, pack.title, r === 'memory_only');
      },
      ...(deps.confirm !== undefined ? { confirm: deps.confirm } : {}),
    });
    setStage([review.element]);
  }

  // ── Saved ──────────────────────────────────────────────────────────────
  function showSaved(packId: string, title: string, memoryOnly: boolean): void {
    stage = 'saved';
    const heading = textEl('h2', 'panel-title', 'Saved!');
    const text = textEl('p', 'panel-text', '');
    setText(text, `Your list "${title}" is ready to play.`);
    const nodes: Node[] = [heading, text];
    if (memoryOnly) {
      const warn = textEl('p', 'lcd-line', MSG.memoryOnly);
      warn.setAttribute('role', 'status');
      nodes.push(warn);
    }
    const play = document.createElement('button');
    play.className = 'big-btn big-btn--primary';
    play.append(...iconText('▶', 'Play it now'));
    play.type = 'button';
    play.addEventListener('click', () => deps.onPlay(packId));
    const another = textEl('button', 'big-btn', 'Snap another list');
    another.type = 'button';
    another.addEventListener('click', () => showCapture());
    const actions = document.createElement('div');
    actions.className = 'panel-actions';
    actions.append(play, another, backButton('Done'));
    nodes.push(actions);
    setStage(nodes);
  }

  // ── Offline hint ───────────────────────────────────────────────────────
  // The capture stage follows the hint. A running upload is aborted at once when
  // the hint is set: no 45 s wait, and not the Cancel message (PWA-7.3).
  function onOnlineChange(offline: boolean): void {
    if (!alive) return;
    if (stage === 'capture') {
      showCapture(lastMessage, lastOffer);
    } else if (stage === 'busy' && offline) {
      inflight?.abort();
      inflight = null;
      showCapture(); // the offline message, with manual entry offered
    }
  }
  const unsubscribeOnline = deps.online?.subscribe(onOnlineChange);

  showCapture();

  return () => {
    alive = false;
    unsubscribeOnline?.();
    inflight?.abort();
    inflight = null;
    cleanupStage();
    root.remove();
  };
}
