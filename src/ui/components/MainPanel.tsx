import type { ReactNode } from 'react';
import type { TuningState } from '../../vision/autoTune';
import type { BackgroundState } from '../../vision/pipeline';
import type { VisionStats } from './CameraStage';

const pxFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

interface Props {
  vision: VisionStats | null;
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
}

/** The one side panel while riding: the silhouette number, then three setup steps. */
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

  return (
    <aside className="sidebar panel main-panel">
      <section className="mp-section">
        <span className="stat-label">Silhouette</span>
        <span className="stat-value">{vision ? pxFormat.format(vision.silhouettePx) : '–'}</span>
        <span className="stat-note">
          {vision ? `pixels · ${(vision.coverage * 100).toFixed(1)}% of frame` : 'pixels'}
        </span>
      </section>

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

          <Step n={3} done={hasRoi} title="Ignore floor / trainer (optional)">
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
