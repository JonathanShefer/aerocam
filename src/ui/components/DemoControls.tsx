import { DEMO_POSES, type DemoPose } from '../../camera/demoCamera';

interface Props {
  pose: DemoPose;
  onPose: (pose: DemoPose) => void;
  /** Stands in for showing 10 fingers (the drawn rider has no real hands); null when that start is off. */
  onShowHands: (() => void) | null;
}

/** Controls for the built-in demo rider, over the left edge of the video. */
export function DemoControls({ pose, onPose, onShowHands }: Props) {
  return (
    <div className="demo-controls panel" role="group" aria-label="Demo rider">
      <span className="hint">Demo rider</span>
      {DEMO_POSES.map((p) => (
        <button key={p.id} className={`btn btn-toggle${pose === p.id ? ' on' : ''}`} aria-pressed={pose === p.id} onClick={() => onPose(p.id)}>
          {p.label}
        </button>
      ))}
      {onShowHands && (
        <button className="btn" onClick={onShowHands}>
          Show 10 fingers
        </button>
      )}
    </div>
  );
}
