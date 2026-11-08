/**
 * GhostDisplay.ts — LCD strip component with inline SVG ghost.
 *
 * Shows the friendly ghost character and a text message appropriate to
 * the current round phase. Subscribes to the RoundStore for reactive updates.
 *
 * Ghost expressions:
 *   idle       — neutral smile, waiting
 *   listening  — wide eyes, attentive
 *   cheer      — big smile, happy (feedback-correct)
 *   oops       — wobbly mouth, mild surprise (feedback-miss)
 *   reveal     — eyes closed, gentle shimmer
 *
 * Animations (disabled when reducedMotion === true):
 *   feedback-correct → .ghost--bounce class
 *   feedback-miss    → .ghost--wobble class
 */

import type { RoundState } from '../../../shared/types/index.js';
import type { RoundStore } from '../store/round.js';
import type { MysteryStore } from '../store/mystery.js';
import { viewOf } from '../../../shared/logic/mystery-text.js';
import type { GhostMood } from '../../../shared/logic/mystery-text.js';

// ---------------------------------------------------------------------------
// Ghost expression SVG paths (kept inline — no binary assets)
// ---------------------------------------------------------------------------

type GhostExpression = 'idle' | 'listening' | 'cheer' | 'oops' | 'reveal' | 'boo';

/**
 * Returns an inline SVG string for the ghost at the given expression.
 * The ghost is friendly, slightly goofy, never scary.
 */
function ghostSvg(expression: GhostExpression): string {
  // Shared: ghost body, tail bumps
  const body = `
    <!-- Ghost body -->
    <ellipse cx="50" cy="38" rx="28" ry="32" fill="#E8F4FF" />
    <rect x="22" y="38" width="56" height="28" fill="#E8F4FF" />
    <!-- Tail bumps (wavy bottom) -->
    <path d="M22 66 Q28 74 34 66 Q40 74 46 66 Q52 74 58 66 Q64 74 70 66 Q74 72 78 66"
          fill="#E8F4FF" stroke="none" />
    <!-- Subtle body shading -->
    <ellipse cx="44" cy="32" rx="8" ry="10" fill="rgba(255,255,255,0.4)" />
  `;

  // Eyes vary per expression
  const eyes: Record<GhostExpression, string> = {
    idle: `
      <circle cx="41" cy="34" r="5" fill="#1A0A2E" />
      <circle cx="59" cy="34" r="5" fill="#1A0A2E" />
      <circle cx="43" cy="32" r="1.5" fill="white" />
      <circle cx="61" cy="32" r="1.5" fill="white" />`,
    listening: `
      <circle cx="41" cy="34" r="6.5" fill="#1A0A2E" />
      <circle cx="59" cy="34" r="6.5" fill="#1A0A2E" />
      <circle cx="43" cy="31" r="2" fill="white" />
      <circle cx="61" cy="31" r="2" fill="white" />`,
    cheer: `
      <!-- Happy closed crescent eyes -->
      <path d="M36 34 Q41 28 46 34" stroke="#1A0A2E" stroke-width="2.5" fill="none" stroke-linecap="round" />
      <path d="M54 34 Q59 28 64 34" stroke="#1A0A2E" stroke-width="2.5" fill="none" stroke-linecap="round" />`,
    oops: `
      <circle cx="41" cy="35" r="5" fill="#1A0A2E" />
      <circle cx="59" cy="35" r="5" fill="#1A0A2E" />
      <!-- Raised inner brows for mild surprise -->
      <path d="M37 27 Q41 24 45 27" stroke="#1A0A2E" stroke-width="2" fill="none" stroke-linecap="round" />
      <path d="M55 27 Q59 24 63 27" stroke="#1A0A2E" stroke-width="2" fill="none" stroke-linecap="round" />`,
    reveal: `
      <!-- Closed / sleepy eyes -->
      <path d="M36 35 Q41 38 46 35" stroke="#1A0A2E" stroke-width="2.5" fill="none" stroke-linecap="round" />
      <path d="M54 35 Q59 38 64 35" stroke="#1A0A2E" stroke-width="2.5" fill="none" stroke-linecap="round" />`,
    boo: `
      <!-- Wide friendly eyes with pupils and glints (never dark holes) -->
      <circle cx="41" cy="33" r="7" fill="#1A0A2E" />
      <circle cx="59" cy="33" r="7" fill="#1A0A2E" />
      <circle cx="43" cy="30" r="2.5" fill="white" />
      <circle cx="61" cy="30" r="2.5" fill="white" />`,
  };

  // Mouth varies per expression
  const mouths: Record<GhostExpression, string> = {
    idle: `<path d="M43 48 Q50 54 57 48" stroke="#1A0A2E" stroke-width="2" fill="none" stroke-linecap="round" />`,
    listening: `
      <!-- Small 'O' mouth — attentive -->
      <ellipse cx="50" cy="50" rx="4" ry="3" fill="#1A0A2E" />`,
    cheer: `
      <!-- Big smile -->
      <path d="M40 47 Q50 58 60 47" stroke="#1A0A2E" stroke-width="2.5" fill="none" stroke-linecap="round" />
      <!-- Rosy cheeks -->
      <circle cx="36" cy="45" r="5" fill="rgba(255,150,120,0.35)" />
      <circle cx="64" cy="45" r="5" fill="rgba(255,150,120,0.35)" />`,
    oops: `
      <!-- Wobbly 'oooh' mouth -->
      <path d="M43 50 Q47 46 50 50 Q53 54 57 50" stroke="#1A0A2E" stroke-width="2" fill="none" stroke-linecap="round" />`,
    reveal: `
      <!-- Tiny gentle smile -->
      <path d="M45 50 Q50 54 55 50" stroke="#1A0A2E" stroke-width="2" fill="none" stroke-linecap="round" />
      <!-- Stars around ghost for magical reveal -->
      <text x="18" y="22" font-size="10" fill="#FFD700" opacity="0.8">✦</text>
      <text x="75" y="30" font-size="8"  fill="#FFD700" opacity="0.7">✦</text>
      <text x="70" y="14" font-size="6"  fill="#FFD700" opacity="0.6">✦</text>`,
    boo: `
      <!-- Round open mouth: a happy "boo!", with rosy cheeks and stars -->
      <ellipse cx="50" cy="51" rx="5" ry="4.5" fill="#1A0A2E" />
      <circle cx="35" cy="45" r="4" fill="rgba(255,150,120,0.35)" />
      <circle cx="65" cy="45" r="4" fill="rgba(255,150,120,0.35)" />
      <text x="18" y="22" font-size="10" fill="#FFD700" opacity="0.8">✦</text>
      <text x="75" y="30" font-size="8"  fill="#FFD700" opacity="0.7">✦</text>
      <text x="70" y="14" font-size="6"  fill="#FFD700" opacity="0.6">✦</text>`,
  };

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 80"
    width="80" height="64" aria-hidden="true" focusable="false"
    class="ghost-svg">
    ${body}
    ${eyes[expression]}
    ${mouths[expression]}
  </svg>`;
}

// ---------------------------------------------------------------------------
// Text messages per phase
// ---------------------------------------------------------------------------

/** What the LCD says in quiet mode while the child can type: how to hear the word (quiet-autoplay QA-2.3). */
export const QUIET_HINT = 'TAP REPLAY TO HEAR!';

function phaseMessage(state: RoundState, quiet: boolean): string {
  switch (state.phase) {
    case 'idle':      return 'READY?';
    case 'listening': return quiet ? QUIET_HINT : state.mode === 'spell' ? 'LISTEN...' : 'LISTEN UP!';
    case 'typing':    return quiet ? QUIET_HINT : state.mode === 'spell' ? 'SPELL IT!' : 'TYPE IT!';
    case 'feedback-correct': return 'CORRECT!';
    case 'feedback-miss':    return 'TRY AGAIN!';
    case 'reveal':           return 'THE WORD IS:';
    default:          return '';
  }
}

function phaseExpression(state: RoundState): GhostExpression {
  switch (state.phase) {
    case 'idle':             return 'idle';
    case 'listening':        return 'listening';
    case 'typing':           return 'idle';
    case 'feedback-correct': return 'cheer';
    case 'feedback-miss':    return 'oops';
    case 'reveal':           return 'reveal';
    default:                 return 'idle';
  }
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export type GhostDisplayOptions = {
  store: RoundStore;
  /** The Mystery round store: when a Mystery round is active the LCD shows that round. */
  mystery: MysteryStore;
  /** The Mystery display element, mounted inside the LCD strip. */
  mysteryEl: HTMLElement;
  /** Whether reduced-motion mode is active. */
  getReducedMotion: () => boolean;
  /**
   * When in reveal phase, provides the staggered word characters to show.
   * The array is empty when not in reveal, and fills letter-by-letter
   * as the reveal animation progresses (managed by ToyScreen).
   */
  getRevealLetters: () => string[];
  /**
   * Whether quiet mode is on. In quiet mode the typing and listening messages
   * say how to hear the word (`QUIET_HINT`). Default: never quiet.
   */
  getQuiet?: () => boolean;
  /**
   * The AttemptDisplay element to mount inside the LCD strip.
   * Placing it here gives it the black LCD background and therefore
   * the AA contrast required by design.md.
   */
  attemptEl?: HTMLElement;
};

export type GhostDisplayHandle = {
  /** The root element to mount in the DOM. */
  element: HTMLElement;
  /**
   * Call this whenever the reveal letter array changes (each 120 ms tick)
   * to force a DOM re-render outside the normal store-subscription cycle.
   */
  triggerRevealUpdate: () => void;
  /** Remove the store subscriptions. Safe to call more than once. */
  destroy: () => void;
};

/** Which ghost face a Mystery mood uses (sleepy and curious reuse existing faces). */
function moodExpression(mood: GhostMood): GhostExpression {
  switch (mood) {
    case 'sleepy': return 'idle';
    case 'curious': return 'listening';
    case 'boo': return 'boo';
    case 'cheer': return 'cheer';
  }
}

const STAGE_CLASSES = [0, 1, 2, 3, 4, 5, 6].map((n) => `ghost--stage-${n.toString()}`);

/**
 * Creates the GhostDisplay element and subscribes to both stores.
 * Returns a handle with the root element and a `triggerRevealUpdate` method.
 */
export function createGhostDisplay(opts: GhostDisplayOptions): GhostDisplayHandle {
  const { store, mystery, mysteryEl, getReducedMotion, getRevealLetters, attemptEl } = opts;
  const getQuiet = opts.getQuiet ?? ((): boolean => false);

  // ── Root: the LCD strip ────────────────────────────────────────────────
  const root = document.createElement('div');
  root.className = 'lcd-strip';
  root.setAttribute('role', 'status');
  root.setAttribute('aria-live', 'polite');
  root.setAttribute('aria-atomic', 'true');

  // Ghost wrapper (animated)
  const ghostWrapper = document.createElement('div');
  ghostWrapper.className = 'ghost-wrapper';
  ghostWrapper.setAttribute('aria-hidden', 'true');

  // Primary text (phase message)
  const msgEl = document.createElement('div');
  msgEl.className = 'lcd-text lcd-text--dim';

  // Reveal word display
  const revealEl = document.createElement('div');
  revealEl.className = 'lcd-text';
  revealEl.setAttribute('aria-label', '');

  root.append(ghostWrapper, msgEl, revealEl);
  // Mount the attempt element inside the LCD strip so it gets the black
  // background and AA contrast. If no attempt element is provided the strip
  // still renders correctly (used in unit tests that only test GhostDisplay).
  if (attemptEl !== undefined) {
    root.appendChild(attemptEl);
  }
  root.appendChild(mysteryEl);

  // ── Render helpers ─────────────────────────────────────────────────────
  let prevPhase = '';
  let prevMysteryPhase = 'idle';

  /** The Mystery view: the ghost shows the stage, the Mystery display shows the round. */
  function renderMystery(): void {
    const state = mystery.getState();
    const view = viewOf(state);
    const reducedMotion = getReducedMotion();

    root.dataset['view'] = 'mystery';
    msgEl.style.display = 'none';
    revealEl.textContent = '';
    revealEl.style.display = 'none';
    if (attemptEl !== undefined) attemptEl.style.display = 'none';

    ghostWrapper.innerHTML = ghostSvg(moodExpression(view.ghostMood));

    const keepBounce = state.phase === 'solved' && prevMysteryPhase === 'solved' && !reducedMotion
      && ghostWrapper.classList.contains('ghost--bounce');
    ghostWrapper.classList.remove('ghost--bounce', 'ghost--wobble', 'ghost--cheer', ...STAGE_CLASSES);
    ghostWrapper.classList.add(`ghost--stage-${view.ghostStage.toString()}`);
    if (state.phase === 'solved') {
      ghostWrapper.classList.add('ghost--cheer');
      if (!reducedMotion && (prevMysteryPhase !== 'solved' || keepBounce)) {
        ghostWrapper.classList.add('ghost--bounce');
      }
    }
    prevMysteryPhase = state.phase;
  }

  function renderRound(): void {
    const state = store.getState();
    const expression = phaseExpression(state);
    const message = phaseMessage(state, getQuiet());
    const reducedMotion = getReducedMotion();

    root.dataset['view'] = 'round';
    msgEl.style.display = '';
    if (attemptEl !== undefined) attemptEl.style.display = '';

    // Update ghost SVG
    ghostWrapper.innerHTML = ghostSvg(expression);

    // Animate ghost
    ghostWrapper.classList.remove('ghost--bounce', 'ghost--wobble', 'ghost--cheer', ...STAGE_CLASSES);
    if (!reducedMotion) {
      if (state.phase === 'feedback-correct' && prevPhase !== 'feedback-correct') {
        ghostWrapper.classList.add('ghost--bounce');
      } else if (state.phase === 'feedback-miss' && prevPhase !== 'feedback-miss') {
        ghostWrapper.classList.add('ghost--wobble');
      }
    }
    prevPhase = state.phase;
    prevMysteryPhase = 'idle';

    // Update message
    msgEl.textContent = message;

    // Reveal phase: show target word (staggered or instant)
    if (state.phase === 'reveal' && state.target !== null) {
      const letters = getRevealLetters();
      const displayWord = letters.length > 0
        ? letters.join(' ')
        : (reducedMotion ? state.target.word.toUpperCase() : '');
      revealEl.textContent = displayWord;
      revealEl.setAttribute('aria-label', state.target.word);
      revealEl.style.display = '';
    } else {
      revealEl.textContent = '';
      revealEl.style.display = 'none';
    }
  }

  function render(): void {
    if (mystery.getState().phase !== 'idle') renderMystery();
    else renderRound();
  }

  render();
  const unsubscribe = store.subscribe(render);
  const unsubscribeMystery = mystery.subscribe(render);

  let destroyed = false;
  return {
    element: root,
    triggerRevealUpdate: () => {
      if (!destroyed) render();
    },
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      unsubscribe();
      unsubscribeMystery();
    },
  };
}
