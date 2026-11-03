import { Icon, type IconName } from './Icon';

/** Circumference of the ring (r = 52 in a 120 box). */
const RING = 2 * Math.PI * 52;

export type Focus =
  /** A big number counting down (each new number lands with a small settle). */
  | { kind: 'count'; n: number; caption: string }
  /** A ring filling up: a held hand sign, a recording. */
  | { kind: 'ring'; progress: number; label: string; caption: string; icon?: IconName; tone?: 'rec' };

/**
 * The one thing to look at right now, in the middle of the camera: a countdown or a filling ring.
 * Readable from the saddle, two metres away; never covers the rider's outline for long.
 */
export function FocusOverlay({ focus }: { focus: Focus }) {
  if (focus.kind === 'count') {
    return (
      <div className="focus" role="timer" aria-live="assertive">
        <span className="focus-count" key={focus.n}>
          {focus.n}
        </span>
        <span className="focus-caption">{focus.caption}</span>
      </div>
    );
  }
  const p = Math.min(1, Math.max(0, focus.progress));
  return (
    <div className={`focus${focus.tone === 'rec' ? ' focus-rec' : ''}`} role="status">
      <span className="focus-ring">
        <svg viewBox="0 0 120 120" aria-hidden>
          <circle className="focus-ring-track" cx="60" cy="60" r="52" />
          <circle className="focus-ring-fill" cx="60" cy="60" r="52" strokeDasharray={RING} strokeDashoffset={RING * (1 - p)} />
        </svg>
        <span className="focus-ring-center">{focus.icon ? <Icon name={focus.icon} size={40} /> : focus.label}</span>
      </span>
      <span className="focus-caption">
        {focus.icon && <strong>{focus.label}</strong>}
        {focus.caption}
      </span>
    </div>
  );
}
