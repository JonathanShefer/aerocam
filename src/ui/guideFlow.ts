/**
 * The guided setup drawn on the camera: from the app's state, which step the rider is on and the
 * one instruction to show. Pure, so every path is tested; the UI only renders the result.
 */

export type GuideStepId = 'clear' | 'bar' | 'mount' | 'calibrate' | 'target' | 'ride';

export const GUIDE_STEPS: readonly { id: GuideStepId; label: string }[] = [
  { id: 'clear', label: 'Clear' },
  { id: 'bar', label: 'Base bar' },
  { id: 'mount', label: 'Get on' },
  { id: 'calibrate', label: 'Calibrate' },
  { id: 'target', label: 'Target' },
  { id: 'ride', label: 'Ride' },
];

/** The one button the coach card offers (keyboard / hand sign alternatives are named in the text). */
export type GuideAction =
  | 'capture'
  | 'confirm-bar'
  | 'skip-calibration'
  | 'record'
  | 'start-session'
  /** Redo a step the rider went back to. */
  | 'retune'
  | 'recalibrate';

export interface GuideInput {
  /** Background plate: none yet, counting down to capture, capturing / checking empty, ready. */
  background: 'none' | 'countdown' | 'capturing' | 'ready';
  /** The rider confirmed (or dragged) the base bar line this session. */
  barConfirmed: boolean;
  /** Auto-tune: waiting for / tuning to the rider, or done (also done when auto-tune is off). */
  mounted: boolean;
  /** Tuning progress 0..1 while the rider is on the bike. */
  tuningProgress: number | null;
  /** A scale is known (marker or clicked rulers). */
  calibrated: boolean;
  /** The rider chose to go on in pixels. */
  calibrationSkipped: boolean;
  /** mm per pixel to show once calibrated. */
  mmPerPixel: number | null;
  /** The marker is in view right now. */
  markerSeen: boolean;
  targetName: string | null;
  /** Target countdown / 15 s recording in progress. */
  recording: boolean;
  sessionRunning: boolean;
  /** Hand signs are loaded and armed. */
  handSigns: boolean;
}

export interface GuideView {
  step: GuideStepId;
  /** 0-based position in GUIDE_STEPS. */
  index: number;
  title: string;
  detail: string;
  action: GuideAction | null;
  /** Shown again because the rider went back to it (Back), not because it is the next thing to do. */
  revisit?: boolean;
}

function view(step: GuideStepId, title: string, detail: string, action: GuideAction | null = null): GuideView {
  return { step, index: GUIDE_STEPS.findIndex((s) => s.id === step), title, detail, action };
}

/** The current step, or null once riding in a session (the camera is left clear then). */
export function guideStep(s: GuideInput): GuideView | null {
  if (s.background !== 'ready') {
    if (s.background === 'capturing') return view('clear', 'Stay out of view', 'Capturing the empty room…');
    if (s.background === 'countdown') return view('clear', 'Step out of view', 'The empty room is captured when the count ends.');
    return view('clear', 'Take the bike off and step out of view', 'Then capture the empty room — 10 s countdown.', 'capture');
  }
  if (!s.barConfirmed) {
    return view(
      'bar',
      'Put the bike back — is the line on your base bar?',
      'Drag the line to the top of the base bar if it is off. Everything below it is ignored. Stay off the bike for now.',
      'confirm-bar',
    );
  }
  if (!s.mounted) {
    const tuning = s.tuningProgress !== null && s.tuningProgress > 0;
    return view(
      'mount',
      tuning ? 'Keep pedaling in your aero position' : 'Get on the bike and start pedaling',
      tuning ? `Tuning to you… ${Math.round((s.tuningProgress ?? 0) * 100)}%` : 'The app tunes itself to you and the room.',
    );
  }
  if (!s.calibrated && !s.calibrationSkipped) {
    return view(
      'calibrate',
      s.markerSeen ? 'Hold still — reading the marker' : 'Show the marker to the camera',
      'Or click your base bar ends in Positions → Calibrate. You can also go on in pixels.',
      'skip-calibration',
    );
  }
  const signs = s.handSigns;
  if (s.targetName === null) {
    if (s.recording) return view('target', 'Hold your aero position', 'Recording your target…');
    return view(
      'target',
      'Get into your best aero position',
      signs ? 'Show both open hands for 3 s → 3, 2, 1 → 15 s recording.' : 'Then record it — 15 s.',
      'record',
    );
  }
  if (!s.sessionRunning) {
    const scale = s.mmPerPixel !== null ? ` · 1 px = ${s.mmPerPixel.toFixed(2)} mm` : '';
    return view(
      'ride',
      signs ? 'Thumb up for 3 s to start' : 'Ready to ride',
      `Target: ${s.targetName}${scale}. ${signs ? 'Once riding, hands are ignored; stop with the Stop button.' : 'Start the ride when you are in position.'}`,
      'start-session',
    );
  }
  return null;
}

const indexOf = (id: GuideStepId) => GUIDE_STEPS.findIndex((st) => st.id === id);

/**
 * An earlier step shown again after Back, with the button that redoes it. Pressing it hands the
 * guide back to the app's state, which then walks forward from there as usual.
 */
export function revisitStep(id: GuideStepId, s: GuideInput): GuideView {
  const redo = (title: string, detail: string, action: GuideAction): GuideView => ({ ...view(id, title, detail, action), revisit: true });
  switch (id) {
    case 'clear':
      return redo('Capture the empty room again', 'Take the bike off and step out of view — 10 s countdown. The base bar line is checked again after.', 'capture');
    case 'bar':
      return redo('Is the line on your base bar?', 'Drag the line to the top of the base bar. Everything below it is ignored.', 'confirm-bar');
    case 'mount':
      return redo('Tune to you again', 'Sit on the bike and pedal in your aero position; the app tunes itself again.', 'retune');
    case 'calibrate':
      return redo(
        s.markerSeen ? 'Read the marker again' : 'Show the marker to the camera',
        'Starts the calibration over. Without a marker the app works in pixels.',
        'recalibrate',
      );
    case 'target':
    case 'ride':
      return redo('Record a new target', s.handSigns ? 'Show both open hands for 3 s, or press the button.' : 'Get into your best aero position, then record — 15 s. Key T.', 'record');
  }
}

/** The step Back goes to from what is shown, or null on the first step. */
export function stepBack(shown: GuideView): GuideStepId | null {
  return shown.index > 0 ? GUIDE_STEPS[shown.index - 1]!.id : null;
}

/** The step Next goes to while going back; null = back to the current step. */
export function stepForward(revisit: GuideStepId, current: GuideView): GuideStepId | null {
  const next = indexOf(revisit) + 1;
  return next < current.index ? GUIDE_STEPS[next]!.id : null;
}

/** What the card shows: the step the rider went back to, if it is still behind the current one. */
export function shownStep(current: GuideView | null, revisit: GuideStepId | null, s: GuideInput): GuideView | null {
  if (!current || revisit === null || indexOf(revisit) >= current.index) return current;
  return revisitStep(revisit, s);
}
