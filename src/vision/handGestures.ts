/** Hold a hand sign this long to give its command (long enough that it never fires by accident). */
export const GESTURE_HOLD_MS = 3000;
/** A sign missing from a check or two (≤ this long) does not restart the hold. */
export const GESTURE_GAP_MS = 450;
/** After a command, hands must be down this long before the next one can start. */
export const GESTURE_RELEASE_MS = 1000;
/** Recognizer score that counts for "Open_Palm" and "Thumb_Up". */
export const OPEN_PALM_SCORE = 0.6;

/**
 * Commands given by hand from the bike while setting up: both hands open (10 fingers) = record a
 * target, thumb up = start the ride. Once the ride runs the hands are ignored (grabbing a bottle or
 * waving must never change it), so there is no stop sign: Stop is a button.
 */
export type HandCommand = 'record' | 'start-session';

export interface Landmark {
  x: number;
  y: number;
}

export interface DetectedHand {
  /** Top gesture name from the recognizer, e.g. "Open_Palm". */
  gesture: string;
  score: number;
  /** 21 hand landmarks (MediaPipe order), normalized. */
  landmarks: readonly Landmark[];
}

/** [tip, pip] landmark indices per finger (thumb uses the IP joint). */
const FINGERS: readonly (readonly [number, number])[] = [
  [4, 3],
  [8, 6],
  [12, 10],
  [16, 14],
  [20, 18],
];
const WRIST = 0;

/** Fingers whose tip is farther from the wrist than its middle joint: straightened. */
export function countExtendedFingers(landmarks: readonly Landmark[]): number {
  const wrist = landmarks[WRIST];
  if (!wrist || landmarks.length < 21) return 0;
  const dist = (i: number) => {
    const p = landmarks[i]!;
    return Math.hypot(p.x - wrist.x, p.y - wrist.y);
  };
  let n = 0;
  for (const [tip, pip] of FINGERS) if (dist(tip) > dist(pip) * 1.1) n++;
  return n;
}

/** An open hand: the recognizer says Open_Palm, or all five fingers are straight. */
export function isOpenHand(hand: DetectedHand): boolean {
  return (hand.gesture === 'Open_Palm' && hand.score >= OPEN_PALM_SCORE) || countExtendedFingers(hand.landmarks) === 5;
}

/** The command the hands in view are giving, or null. Two open hands win over a thumb. */
export function handCommand(hands: readonly DetectedHand[]): HandCommand | null {
  if (hands.filter(isOpenHand).length >= 2) return 'record';
  const sign = (name: string) => hands.some((h) => h.gesture === name && h.score >= OPEN_PALM_SCORE);
  if (sign('Thumb_Up')) return 'start-session';
  return null;
}

export type GestureState =
  | { status: 'idle' }
  /** A sign is held: progress 0..1 to giving its command. */
  | { status: 'holding'; command: HandCommand; progress: number }
  /** Command given; waiting for the hands to go down. */
  | { status: 'cooldown' };

/**
 * A sign held for 3 s → its command, once. A check or two without the sign is forgiven (the
 * recognizer blinks); a different sign restarts the hold. After a command the hands must go down
 * for 1 s before the next one, so holding a sign up never fires twice.
 */
export class GestureTrigger {
  private holding: { command: HandCommand; since: number; lastSeen: number } | null = null;
  private cooling = false;
  private releaseStart: number | null = null;
  private current: GestureState = { status: 'idle' };

  constructor(
    private readonly holdMs = GESTURE_HOLD_MS,
    private readonly releaseMs = GESTURE_RELEASE_MS,
    private readonly gapMs = GESTURE_GAP_MS,
  ) {}

  reset(): void {
    this.holding = null;
    this.cooling = false;
    this.releaseStart = null;
    this.current = { status: 'idle' };
  }

  state(): GestureState {
    return this.current;
  }

  /** Feed one check; returns the command exactly once per held sign. */
  update(t: number, command: HandCommand | null): HandCommand | null {
    if (this.cooling) {
      if (command) this.releaseStart = null;
      else {
        this.releaseStart ??= t;
        if (t - this.releaseStart >= this.releaseMs) {
          this.cooling = false;
          this.releaseStart = null;
        }
      }
      this.current = this.cooling ? { status: 'cooldown' } : { status: 'idle' };
      return null;
    }
    if (command && command !== this.holding?.command) this.holding = { command, since: t, lastSeen: t };
    else if (command && this.holding) this.holding.lastSeen = t;
    else if (!command && this.holding && t - this.holding.lastSeen > this.gapMs) this.holding = null;
    if (!this.holding) {
      this.current = { status: 'idle' };
      return null;
    }
    const progress = Math.min(1, (t - this.holding.since) / this.holdMs);
    if (progress >= 1 && command) {
      const given = this.holding.command;
      this.holding = null;
      this.cooling = true;
      this.current = { status: 'cooldown' };
      return given;
    }
    this.current = { status: 'holding', command: this.holding.command, progress };
    return null;
  }
}
