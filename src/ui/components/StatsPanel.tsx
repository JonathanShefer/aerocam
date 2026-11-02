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

export function StatsPanel({ stats, cameraLabel, wakeLockActive }: Props) {
  const fps = stats?.fps ?? 0;
  const hasSize = stats !== null && stats.width > 0;
  return (
    <section className="panel stats">
      <div className="stat">
        <span className="stat-label">Camera FPS</span>
        <span className={`stat-value ${stats ? fpsTone(fps) : ''}`}>{stats ? fps.toFixed(1) : '–'}</span>
      </div>
      <div className="stat">
        <span className="stat-label">Resolution</span>
        <span className="stat-value stat-value-sm">
          {hasSize ? `${stats.width} × ${stats.height}` : '–'}
        </span>
        <span className="stat-note">
          requested {IDEAL_WIDTH} × {IDEAL_HEIGHT} @ {IDEAL_FPS}
        </span>
      </div>
      <dl className="stat-list">
        <dt>Camera</dt>
        <dd title={cameraLabel}>{cameraLabel || '–'}</dd>
        <dt>Screen awake</dt>
        <dd className={wakeLockActive ? 'tone-good' : ''}>{wakeLockActive ? 'On' : 'Off'}</dd>
      </dl>
    </section>
  );
}
