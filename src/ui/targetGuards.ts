/** Pure decisions about when a target may be recorded, picked or saved. No DOM, no React. */

/**
 * A target held less steadily than half the yellow limit makes the colour flicker on its own:
 * the measurement noise is then a big part of the zone.
 */
export function steadyEnough(steadiness: number, yellowLimit: number): boolean {
  return steadiness <= yellowLimit / 2;
}

/**
 * Nothing changes a running ride (§7n): while a session runs, the target can be neither picked nor
 * recorded, because either one resets the clocks and swaps the reference mid-ride.
 * Returns the reason shown beside the disabled buttons, or null when targets are free.
 */
export function targetLockReason(sessionRunning: boolean): string | null {
  return sessionRunning ? 'Stop the session to change the target.' : null;
}

export const HANDS_FREE_RETRY_TEXT = 'Too much movement — show both hands to try again';

/**
 * A hands-free recording has no Save form to warn about a shaky hold, so it is judged here:
 * too much movement → not saved, the active target stays, the rider tries again.
 * Unknown steadiness saves, as the manual form does.
 */
export function handsFreeOutcome(steadiness: number | null, yellowLimit: number): 'save' | 'retry' {
  return steadiness === null || steadyEnough(steadiness, yellowLimit) ? 'save' : 'retry';
}
