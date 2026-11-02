import { IDEAL_FPS, IDEAL_HEIGHT, IDEAL_WIDTH } from '../../camera/openCamera';
import type { StageStats } from './CameraStage';

interface Props {
  stats: StageStats | null;
  cameraLabel: string;
  wakeLockActive: boolean;
}

function fpsTone(fps: number): string {
  if (fps >= 25) return 'tone-good';
  if (fps >= 15) return 'tone-warn';
  return 'tone-bad';
}

const pxFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

export function StatsPanel({ stats, cameraLabel, wakeLockActive }: Props) {
  const fps = stats?.fps ?? 0;
  const hasSize = stats !== null && stats.width > 0;
  const vision = stats?.vision ?? null;
  return (
    <section className="panel stats">
      <div className="stat">
        <span className="stat-label">Silhouette</span>
        <span className="stat-value">{vision ? pxFormat.format(vision.silhouettePx) : '–'}</span>
        <span className="stat-note">
          {vision ? `px at camera resolution · ${(vision.coverage * 100).toFixed(1)}% of frame` : 'pixels'}
        </span>
      </div>
      <div className="stat-pair">
        <div className="stat">
          <span className="stat-label">Camera FPS</span>
          <span className={`stat-value stat-value-sm ${stats ? fpsTone(fps) : ''}`}>{stats ? fps.toFixed(1) : '–'}</span>
        </div>
        <div className="stat">
          <span className="stat-label">Processed FPS</span>
          <span className={`stat-value stat-value-sm ${vision ? fpsTone(vision.processingFps) : ''}`}>
            {vision ? vision.processingFps.toFixed(1) : '–'}
          </span>
        </div>
      </div>
      <dl className="stat-list">
        <dt>Resolution</dt>
        <dd>{hasSize ? `${stats.width} × ${stats.height}` : '–'}</dd>
        <dt>Requested</dt>
        <dd>
          {IDEAL_WIDTH} × {IDEAL_HEIGHT} @ {IDEAL_FPS}
        </dd>
        <dt>Processing</dt>
        <dd>{vision ? `${vision.processingWidth} × ${vision.processingHeight} · ${vision.processingMs.toFixed(1)} ms` : '–'}</dd>
        <dt>Exposure shift</dt>
        <dd>{vision?.background.status === 'ready' ? vision.exposureShift.toFixed(1) : '–'}</dd>
        <dt>Camera</dt>
        <dd title={cameraLabel}>{cameraLabel || '–'}</dd>
        <dt>Screen awake</dt>
        <dd className={wakeLockActive ? 'tone-good' : ''}>{wakeLockActive ? 'On' : 'Off'}</dd>
      </dl>
    </section>
  );
}
