/** Hold both open hands (10 fingers) this long to trigger. */
export const GESTURE_HOLD_MS = 800;
/** After a trigger, hands must be down this long before the next one can start. */
export const GESTURE_RELEASE_MS = 1000;
/** "Open_Palm" score that counts as an open hand. */
export const OPEN_PALM_SCORE = 0.6;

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

export type GestureState =
  | { status: 'idle' }
  /** Both hands open, holding: progress 0..1 to the trigger. */
  | { status: 'holding'; progress: number }
  /** Triggered; waiting for the hands to go down. */
  | { status: 'cooldown' };

/**
 * Two open hands held for 0.8 s → one trigger. Then the hands must go down for 1 s before it can
 * trigger again, so holding them up never fires twice.
 */
export class GestureTrigger {
  private holdStart: number | null = null;
  private cooling = false;
  private releaseStart: number | null = null;
  private current: GestureState = { status: 'idle' };

  constructor(
    private readonly holdMs = GESTURE_HOLD_MS,
    private readonly releaseMs = GESTURE_RELEASE_MS,
  ) {}

  reset(): void {
    this.holdStart = null;
    this.cooling = false;
    this.releaseStart = null;
    this.current = { status: 'idle' };
  }

  state(): GestureState {
    return this.current;
  }

  /** Feed one detection result; returns true exactly once per gesture. */
  update(t: number, openHands: number): boolean {
    const both = openHands >= 2;
    if (this.cooling) {
      if (both) this.releaseStart = null;
      else {
        this.releaseStart ??= t;
        if (t - this.releaseStart >= this.releaseMs) {
          this.cooling = false;
          this.releaseStart = null;
        }
      }
      this.current = this.cooling ? { status: 'cooldown' } : { status: 'idle' };
      return false;
    }
    if (!both) {
      this.holdStart = null;
      this.current = { status: 'idle' };
      return false;
    }
    this.holdStart ??= t;
    const progress = Math.min(1, (t - this.holdStart) / this.holdMs);
    if (progress >= 1) {
      this.holdStart = null;
      this.cooling = true;
      this.current = { status: 'cooldown' };
      return true;
    }
    this.current = { status: 'holding', progress };
    return false;
  }
}
