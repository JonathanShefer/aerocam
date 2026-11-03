import { useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { SCALE_DRIFT_WARNING } from '../../calibration/scale';
import { AGREEMENT_LIMIT, REFERENCE_HELP, REFERENCE_LABELS, type ReferenceKind } from '../../calibration/combine';
import { areaM2 } from '../../metrics/area';
import type { TuningState } from '../../vision/autoTune';
import type { BackgroundState } from '../../vision/pipeline';
import type { UV } from '../../vision/roi';
import { AreaChart } from './AreaChart';
import type { CameraDistanceReading, VisionStats } from './CameraStage';

const pxFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** Clicking a known length: a hand-held ruler counts down first; bike parts freeze at once. */
export type RulerStep =
  | { kind: ReferenceKind; step: 'countdown'; secondsLeft: number }
  | { kind: ReferenceKind; step: 'picking'; points: UV[] }
  | { kind: ReferenceKind; step: 'length'; points: [UV, UV] };

interface Props {
  vision: VisionStats | null;
  /** Target position section (record / pick), shown under the area number. */
  target: ReactNode;
  /** Session section (start / stop / history), under the target. */
  session: ReactNode;
  countdown: number | null;
  autoTune: boolean;
  /** AI person mask available (needed for tuning with the rider on the bike). */
  personMaskAvailable: boolean;
  hasRoi: boolean;
  roiEditing: boolean;
  onCaptureBackground: () => void;
  onRetune: () => void;
  onToggleRoiEditing: () => void;
  onClearRoi: () => void;
  ruler: RulerStep | null;
  /** Which bike rulers have a length in Settings (others are shown disabled, with the reason). */
  available: Record<ReferenceKind, boolean>;
  /** Clicked references in use. */
  references: readonly { kind: ReferenceKind }[];
  onStartReference: (kind: ReferenceKind) => void;
  onCancelRuler: () => void;
  onRulerLength: (lengthCm: number) => void;
  onRemoveReference: (index: number) => void;
  onRecalibrate: () => void;
}

/** The one side panel while riding: the area number, then the setup steps. */
export function MainPanel(props: Props) {
  const { vision, countdown, autoTune, hasRoi, roiEditing } = props;
  const background: BackgroundState = vision?.background ?? { status: 'none' };
  const tuning = vision?.tuning ?? null;
  const backgroundReady = background.status === 'ready';
  const busy = countdown !== null || background.status === 'capturing' || tuning?.phase === 'checking-empty';

  let captureLabel = backgroundReady ? 'Recapture background' : 'Capture background';
  if (countdown !== null) captureLabel = `Step out… ${countdown}`;
  else if (background.status === 'capturing') captureLabel = `Capturing ${background.captured}/${background.total}`;
  else if (tuning?.phase === 'checking-empty') captureLabel = 'Checking empty scene…';

  const tuned = backgroundReady && tuning?.phase === 'tuned';
  const scale = vision?.metersPerPixel ?? null;
  const [showSetup, setShowSetup] = useState(false);
  // Problems that must stay in sight even once set up.
  const marker = vision?.marker ?? null;
  const cal = vision?.calibration ?? null;
  const calWarning =
    (marker !== null && marker.status !== 'searching' && Math.abs(marker.drift) > SCALE_DRIFT_WARNING) ||
    (cal !== null && cal.sources.length > 1 && cal.maxDeviation > AGREEMENT_LIMIT);
  // Set up = the scene is captured and the mask tuned: from then on the panel is about riding.
  const setupDone = backgroundReady && (tuned || !autoTune) && !busy && props.ruler === null && !roiEditing;
  const setupOpen = !setupDone || showSetup || calWarning;
  // Once set up, setup stays below the targets even while re-tuning or drawing the area: no jumping panel mid-ride.
  const [wasReady, setWasReady] = useState(false);
  if (setupDone && !wasReady) setWasReady(true);
  const setupFirst = !setupDone && !wasReady;

  const setup = setupOpen ? (
    <section className="mp-section">
      <div className="mp-head">
        <h3 className="panel-title">Setup</h3>
        {setupDone && !calWarning && (
          <button className="btn-link" onClick={() => setShowSetup(false)}>
            Done
          </button>
        )}
      </div>
        <ol className="steps">
          <Step n={1} done={backgroundReady} title="Clear the scene">
            <p className="hint">Bike off the trainer, step out of view. Recapture if the light changes.</p>
            <button className="btn btn-primary btn-block" onClick={props.onCaptureBackground} disabled={busy}>
              {captureLabel} <kbd>B</kbd>
            </button>
          </Step>

          <Step n={2} done={tuned} title="Get on the bike">
            <TuningStatus
              backgroundReady={backgroundReady}
              tuning={tuning}
              autoTune={autoTune}
              personMaskAvailable={props.personMaskAvailable}
            />
            {backgroundReady && (tuning?.phase === 'tuned' || !autoTune) && (
              <button className="btn" onClick={props.onRetune}>
                {autoTune ? 'Re-tune' : 'Back to auto'}
              </button>
            )}
          </Step>

          <Step n={3} done={scale !== null && props.ruler === null} title="Calibrate (every session)">
            <CalibrationStatus {...props} />
          </Step>

          <Step n={4} done={hasRoi} title="Ignore floor / trainer (optional)">
            <div className="seg-row">
              <button className={`btn btn-toggle${roiEditing ? ' on' : ''}`} onClick={props.onToggleRoiEditing}>
                {roiEditing ? 'Drag on the video…' : 'Draw area'} <kbd>R</kbd>
              </button>
              {hasRoi && (
                <button className="btn" onClick={props.onClearRoi}>
                  Clear
                </button>
              )}
            </div>
          </Step>
        </ol>
      </section>
  ) : (
    <section className="mp-section">
      <button className="setup-summary" onClick={() => setShowSetup(true)} aria-expanded={false}>
        <span className="setup-summary-check" aria-hidden>
          <Icon name="check" size={14} />
        </span>
        <span className="setup-summary-text">
          <span className="step-title">Ready to ride</span>
          <span className="hint">
            {autoTune ? 'Tuned' : 'Manual detection'} · {scale !== null ? `1 px = ${(scale * 1000).toFixed(2)} mm` : 'not calibrated (pixels)'}
            {hasRoi ? ' · area set' : ''}
          </span>
        </span>
        <span className="btn-link">Setup</span>
      </button>
    </section>
  );

  return (
    <div className="main-panel">
      <section className="mp-section">
        <AreaMetric vision={vision} metersPerPixel={scale} />
        {vision && vision.history.length > 1 && <AreaChart points={vision.history} metersPerPixel={scale} />}
      </section>

      {/* Until the scene is set up, setup is the only thing to do: it comes first. */}
      {setupFirst && setup}

      {props.target}

      {props.session}

      {!setupFirst && setup}
    </div>
  );
}

function AreaMetric({ vision, metersPerPixel }: { vision: VisionStats | null; metersPerPixel: number | null }) {
  if (vision && metersPerPixel !== null) {
    return (
      <>
        <span className="stat-label">Frontal area</span>
        <span className="stat-value">
          {areaM2(vision.smoothedPx, metersPerPixel).toFixed(3)}
          <span className="stat-unit"> m²</span>
        </span>
        <span className="stat-note">
          now {areaM2(vision.silhouettePx, metersPerPixel).toFixed(3)} m² · {pxFormat.format(vision.smoothedPx)} px · median
        </span>
      </>
    );
  }
  return (
    <>
      <span className="stat-label">Silhouette</span>
      <span className="stat-value">{vision ? pxFormat.format(vision.smoothedPx) : '–'}</span>
      <span className="stat-note">
        {vision ? `pixels · ${(vision.coverage * 100).toFixed(1)}% of frame · calibrate for m²` : 'pixels'}
      </span>
    </>
  );
}

const KINDS: readonly ReferenceKind[] = ['bar', 'pads', 'wheel', 'gap', 'ruler'];
const NEEDS: Record<ReferenceKind, string> = {
  bar: 'Enter the base bar width in Settings → Bike profile first.',
  wheel: 'Enter the tyre size in Settings → Bike profile first.',
  gap: 'Enter the extension tips width in Settings → Bike profile first.',
  pads: 'Enter the arm pads width in Settings → Bike profile first.',
  ruler: '',
};

function CalibrationStatus(props: Props) {
  const { vision, ruler, available, references } = props;
  const [lengthCm, setLengthCm] = useState('30');

  if (ruler?.step === 'countdown' || ruler?.step === 'picking') {
    return (
      <>
        <p className="hint tone-warn">
          {ruler.step === 'countdown' ? REFERENCE_HELP.ruler.measure : `${REFERENCE_LABELS[ruler.kind]}: ${REFERENCE_HELP[ruler.kind].click}`}
        </p>
        <button className="btn" onClick={props.onCancelRuler}>
          Cancel
        </button>
      </>
    );
  }
  if (ruler?.step === 'length') {
    const value = Number(lengthCm);
    return (
      <form
        className="seg-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (value > 0) props.onRulerLength(value);
        }}
      >
        <label className="field-row">
          Length
          <input
            className="field field-num"
            type="number"
            min="1"
            step="0.1"
            value={lengthCm}
            onChange={(e) => setLengthCm(e.target.value)}
            autoFocus
          />
          cm
        </label>
        <button className="btn btn-primary" type="submit" disabled={!(value > 0)}>
          Set
        </button>
        <button className="btn" type="button" onClick={props.onCancelRuler}>
          Cancel
        </button>
      </form>
    );
  }

  const cal = vision?.calibration ?? null;
  const marker = vision?.marker ?? null;
  const mm = (mPerPx: number) => `1 px = ${(mPerPx * 1000).toFixed(2)} mm`;
  const agree = cal !== null && cal.sources.length > 1;
  const drifted = marker !== null && marker.status !== 'searching' && Math.abs(marker.drift) > SCALE_DRIFT_WARNING;

  return (
    <>
      {cal ? (
        <p className="hint tone-good with-icon">
          <Icon name="check" /> {mm(cal.metersPerPixel)} · from {cal.sources.length} source{cal.sources.length > 1 ? 's' : ''}
        </p>
      ) : (
        <p className="hint">Looking for the marker… or click a bike part / ruler below.</p>
      )}
      {vision && <p className="hint">{distanceText(vision.distance)}</p>}
      {cal && (
        <ul className="cal-sources">
          {cal.sources.map((s) => {
            const refIndex = s.id.startsWith('ref-') ? Number(s.id.slice(4)) : null;
            const off = agree && Math.abs(s.deviation) > AGREEMENT_LIMIT;
            return (
              <li key={s.id} className={off ? 'tone-bad' : ''}>
                <span>
                  {s.label} · {mm(s.metersPerPixel)}
                  {agree && ` · ${s.deviation >= 0 ? '+' : '−'}${Math.abs(s.deviation * 100).toFixed(1)}%`}
                </span>
                {refIndex !== null && (
                  <button className="btn btn-icon" onClick={() => props.onRemoveReference(refIndex)} aria-label={`Remove ${s.label}`}>
                    <Icon name="close" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {agree && cal.maxDeviation > AGREEMENT_LIMIT && (
        <p className="hint tone-bad with-icon">
          <Icon name="warning" /> Sources disagree by {(cal.maxDeviation * 100).toFixed(1)}% — check the lengths in Settings, the marker is flat, and the
          camera did not move.
        </p>
      )}
      {drifted && (
        <p className="hint tone-bad with-icon">
          <Icon name="warning" /> Marker scale changed {(marker.drift * 100).toFixed(1)}% — camera moved? Recapture the background and recalibrate.
        </p>
      )}
      <div className="cal-buttons">
        {KINDS.map((kind) => (
          <button
            key={kind}
            className="btn"
            disabled={!available[kind]}
            title={available[kind] ? REFERENCE_HELP[kind].click : NEEDS[kind]}
            onClick={() => props.onStartReference(kind)}
          >
            {kind === 'ruler' ? 'Use a ruler' : `Click ${REFERENCE_LABELS[kind].toLowerCase()}`}
            {references.some((r) => r.kind === kind) && <Icon name="check" />}
          </button>
        ))}
        <button className="btn" onClick={props.onRecalibrate}>
          Recalibrate
        </button>
      </div>
      <p className="hint">Everything you set is combined; longer rulers count more. Changes in % within one session don&apos;t depend on calibration.</p>
    </>
  );
}

interface StepProps {
  n: number;
  done: boolean;
  title: string;
  children: ReactNode;
}

function Step({ n, done, title, children }: StepProps) {
  return (
    <li className={`step${done ? ' done' : ''}`}>
      <span className="step-num" aria-hidden>
        {done ? <Icon name="check" size={14} /> : n}
      </span>
      <div className="step-body">
        <span className="step-title">{title}</span>
        {children}
      </div>
    </li>
  );
}

interface TuningStatusProps {
  backgroundReady: boolean;
  tuning: TuningState | null;
  autoTune: boolean;
  personMaskAvailable: boolean;
}

function TuningStatus({ backgroundReady, tuning, autoTune, personMaskAvailable }: TuningStatusProps) {
  if (!backgroundReady || !tuning) return <p className="hint">Capture the background first.</p>;
  if (!autoTune) return <p className="hint">Manual detection settings (Settings → Detection).</p>;
  const pct = `${Math.round(tuning.progress * 100)}%`;
  switch (tuning.phase) {
    case 'idle':
    case 'checking-empty':
      return <p className="hint">Stay out of view — checking the empty scene… {pct}</p>;
    case 'waiting-for-rider':
      return <p className="hint tone-warn">Waiting for you on the bike…</p>;
    case 'tuning':
      return <p className="hint tone-warn">Tuning — hold your position… {pct}</p>;
    case 'tuned':
      return (
        <p className="hint tone-good with-icon">
          <Icon name="check" /> Tuned{personMaskAvailable ? '' : ' (empty scene only — AI person model not available)'}
        </p>
      );
  }
}

const DISTANCE_SOURCES: Record<CameraDistanceReading['source'], string> = {
  'tips+bar': 'from the tips and the base bar',
  marker: 'from the marker and your camera’s lens',
  'marker (lens estimate)': 'rough: click the base bar and the extension tips once to learn your lens',
  measured: 'tape-measured (Settings)',
  default: 'assumed — show the marker to measure it',
};

/** "Camera 2.1 m from the bars · from the marker and your camera's lens". */
function distanceText(d: CameraDistanceReading): string {
  return `Camera ${d.meters.toFixed(2)} m from the bars · ${DISTANCE_SOURCES[d.source]}`;
}
