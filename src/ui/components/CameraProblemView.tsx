import type { CameraProblem, CameraProblemKind } from '../../camera/cameraErrors';

interface Explanation {
  title: string;
  steps: string[];
}

const EXPLANATIONS: Record<CameraProblemKind, Explanation> = {
  'permission-denied': {
    title: 'Camera access is blocked',
    steps: [
      'Click the camera icon at the right end of Chrome’s address bar and choose “Always allow”.',
      'Still blocked? Open macOS System Settings → Privacy & Security → Camera and turn on Google Chrome. Then quit and reopen Chrome.',
    ],
  },
  'camera-busy': {
    title: 'The camera is in use by another app',
    steps: [
      'Close FaceTime, Zoom, Teams, Photo Booth or any other app or Chrome tab using the camera.',
      'Then press Try again.',
    ],
  },
  'no-camera': {
    title: 'No camera found',
    steps: ['Connect a camera (or check the cable / Continuity Camera), then press Try again.'],
  },
  disconnected: {
    title: 'The camera was disconnected',
    steps: ['Reconnect it, or choose another camera from the list at the top, then press Try again.'],
  },
  unsupported: {
    title: 'This browser can’t use the camera here',
    steps: ['Open AeroCam in Google Chrome at http://localhost:5173.'],
  },
  unknown: {
    title: 'The camera could not start',
    steps: ['Press Try again. If it keeps failing, restart Chrome.'],
  },
};

interface Props {
  problem: CameraProblem;
  onRetry: () => void;
  /** Switch to the built-in demo rider. */
  onUseDemo: () => void;
}

export function CameraProblemView({ problem, onRetry, onUseDemo }: Props) {
  const { title, steps } = EXPLANATIONS[problem.kind];
  return (
    <div className="problem panel" role="alert">
      <h2>{title}</h2>
      <ol>
        {steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      <div className="seg-row">
        <button className="btn btn-primary" onClick={onRetry} autoFocus>
          Try again
        </button>
        <button className="btn" onClick={onUseDemo}>
          Use the demo rider
        </button>
      </div>
      <p className="problem-detail">{problem.detail}</p>
    </div>
  );
}
