/**
 * mode-switch.ts — What a tap on a mode button must do (pure).
 *
 * Two reducers can own the running round: the round reducer (Spell, Say It)
 * and the Mystery reducer. The round store is idle during a Mystery round, so
 * the round reducer cannot see it. This function reads both and says which
 * path the toy screen takes. It holds no game state and does no I/O.
 *
 *  - 'ignore'        the tapped mode is the one shown as pressed (MS-6)
 *  - 'drop-mystery'  a Mystery round is `guessing`: apply the mode on the
 *                    round store, then CANCEL the Mystery round (MS-4)
 *  - 'round'         send SET_MODE to the round store, which decides (MS-1,
 *                    MS-2, MS-3, MS-5). Also right while a Mystery outcome is
 *                    showing: the round store is idle, so the mode is chosen
 *                    and the outcome finishes (MS-5).
 *
 * Refs: `.kiro/specs/mode-switch-now/` MS-1 to MS-6; toy-core REQ-9.1, REQ-9.2.
 */

import type { GameMode, RoundState } from '../types/index.js';
import type { MysteryPhase } from './mystery.js';

export type ModeSwitchPlan = 'ignore' | 'drop-mystery' | 'round';

/** The mode shown as pressed: the one that applies now or, with an outcome showing, next. */
export function shownMode(round: Pick<RoundState, 'mode' | 'pendingMode'>): GameMode {
  return round.pendingMode ?? round.mode;
}

export function planModeSwitch(
  round: Pick<RoundState, 'mode' | 'pendingMode'>,
  mysteryPhase: MysteryPhase,
  mode: GameMode,
): ModeSwitchPlan {
  if (mode === shownMode(round)) return 'ignore';
  if (mysteryPhase === 'guessing') return 'drop-mystery';
  return 'round';
}
