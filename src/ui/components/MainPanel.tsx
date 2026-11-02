import { useState, type ReactNode } from 'react';
import { SCALE_DRIFT_WARNING } from '../../calibration/scale';
import { areaM2 } from '../../metrics/area';
import type { TuningState } from '../../vision/autoTune';
import type { BackgroundState } from '../../vision/pipeline';
import type { UV } from '../../vision/roi';
import { AreaChart } from './AreaChart';
import type { VisionStats } from './CameraStage';

const pxFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

export type RulerStep =
  | { step: 'countdown'; secondsLeft: number }
  | { step: 'picking'; points: UV[] }
  | { step: 'length'; points: [UV, UV] };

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
  /** Manual (ruler) scale of this session, m per camera pixel. */
  rulerScale: number | null;
  ruler: RulerStep | null;
  onStartRuler: () => void;
  onCancelRuler: () => void;
  onRulerLength: (lengthCm: number) => void;
  onClearRuler: () => void;
  onRecalibrate: () => void;
}

/** The one side panel while riding: the area number, then the setup steps. */
export function MainPanel(props: Props) {
  const { vision, countdown, autoTune, hasRoi, roiEditing, rulerScale } = props;
  const background: BackgroundState = vision?.background ?? { status: 'none' };
  const tuning = vision?.tuning ?? null;
  const backgroundReady = background.status === 'ready';
  const busy = countdown !== null || background.status === 'capturing' || tuning?.phase === 'checking-empty';

  let captureLabel = backgroundReady ? 'Recapture background' : 'Capture background';
  if (countdown !== null) captureLabel = `Step out… ${countdown}`;
  else if (background.status === 'capturing') captureLabel = `Capturing ${background.captured}/${background.total}`;
  else if (tuning?.phase === 'checking-empty') captureLabel = 'Checking empty scene…';

  const tuned = backgroundReady && tuning?.phase === 'tuned';
  const markerScale = vision?.marker.metersPerPixel ?? null;
  const scale = rulerScale ?? markerScale;

  return (
    <aside className="sidebar panel main-panel">
      <section className="mp-section">
        <AreaMetric vision={vision} metersPerPixel={scale} />
        {vision && vision.history.length > 1 && <AreaChart points={vision.history} metersPerPixel={scale} />}
      </section>

      {props.target}

      {props.session}

      <section className="mp-section">
        <h3 className="panel-title">Setup</h3>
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
    </aside>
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

function CalibrationStatus(props: Props) {
  const { vision, ruler, rulerScale } = props;
  const [lengthCm, setLengthCm] = useState('30');

  if (ruler?.step === 'countdown' || ruler?.step === 'picking') {
    return (
      <>
        <p className="hint tone-warn">
          {ruler.step === 'countdown' ? 'Get the ruler into position…' : 'Click both ends of the ruler on the frozen frame.'}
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

  const marker = vision?.marker ?? null;
  const mm = (mPerPx: number) => `1 px = ${(mPerPx * 1000).toFixed(2)} mm`;
  let status: ReactNode;
  if (rulerScale !== null) {
    status = <p className="hint tone-good">✓ Ruler · {mm(rulerScale)}</p>;
  } else if (marker?.status === 'locked' && marker.metersPerPixel !== null) {
    status = <p className="hint tone-good">✓ Marker found · {mm(marker.metersPerPixel)}</p>;
  } else if (marker?.status === 'hidden' && marker.metersPerPixel !== null) {
    status = <p className="hint">Marker hidden — keeping {mm(marker.metersPerPixel)}</p>;
  } else {
    status = <p className="hint">Looking for the marker on the bike… or use a ruler.</p>;
  }
  const drifted = rulerScale === null && marker !== null && Math.abs(marker.drift) > SCALE_DRIFT_WARNING;

  return (
    <>
      {status}
      {drifted && (
        <p className="hint tone-bad">
          ⚠ Scale changed {(marker.drift * 100).toFixed(1)}% — camera moved? Recapture the background and recalibrate.
        </p>
      )}
      <div className="seg-row">
        {rulerScale !== null ? (
          <button className="btn" onClick={props.onClearRuler}>
            Use marker
          </button>
        ) : (
          <button className="btn" onClick={props.onStartRuler}>
            Use a ruler
          </button>
        )}
        <button className="btn" onClick={props.onRecalibrate}>
          Recalibrate
        </button>
      </div>
      <p className="hint">Changes in % within one session don't depend on calibration.</p>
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
        {done ? '✓' : n}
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
  if (!autoTune) return <p className="hint">Manual detection settings (⚙ Settings → Detection).</p>;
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
        <p className="hint tone-good">
          ✓ Tuned{personMaskAvailable ? '' : ' (empty scene only — AI person model not available)'}
        </p>
      );
  }
}
