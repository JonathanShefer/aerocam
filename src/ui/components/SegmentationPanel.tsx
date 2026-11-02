import { DEFAULT_SEGMENTATION, MASK_VIEWS, SEGMENTATION_RANGES, type MaskView, type SegmentationSettings, type Settings } from '../../settings/settings';
import type { BackgroundState } from '../../vision/pipeline';

export type SegmenterStatus = 'loading' | 'ready' | 'failed';

const VIEW_LABELS: Record<MaskView, string> = {
  silhouette: 'Silhouette (combined)',
  background: 'Background difference',
  person: 'Person (AI)',
  debug: 'Debug: both in colors',
};

interface Props {
  settings: Settings;
  onChange: (patch: Partial<Settings>) => void;
  background: BackgroundState | null;
  countdown: number | null;
  onCaptureBackground: () => void;
  onClearBackground: () => void;
  segmenterStatus: SegmenterStatus;
  roiEditing: boolean;
  onToggleRoiEditing: () => void;
}

export function SegmentationPanel(props: Props) {
  const { settings, onChange, background, countdown, segmenterStatus, roiEditing } = props;
  const seg = settings.segmentation;
  const setSeg = (patch: Partial<SegmentationSettings>) => onChange({ segmentation: { ...seg, ...patch } });

  const capturing = countdown !== null || background?.status === 'capturing';
  let captureLabel = background?.status === 'ready' ? 'Recapture background' : 'Capture background';
  if (countdown !== null) captureLabel = `Step out… ${countdown}`;
  else if (background?.status === 'capturing') captureLabel = `Capturing ${background.captured}/${background.total}`;

  return (
    <section className="panel seg">
      <h3 className="panel-title">Segmentation</h3>

      <div className="seg-row">
        <button className="btn btn-primary btn-block" onClick={props.onCaptureBackground} disabled={capturing}>
          {captureLabel} <kbd>B</kbd>
        </button>
        {background?.status === 'ready' && (
          <button className="btn" onClick={props.onClearBackground} title="Forget the clean plate">
            Clear
          </button>
        )}
      </div>
      <p className="hint">
        {background?.status === 'ready'
          ? 'Background ready. Recapture if the light or camera changes.'
          : 'Empty scene needed: no rider — and no bike, so the bike counts as foreground.'}
      </p>

      <label className="check">
        <input type="checkbox" checked={seg.usePersonMask} onChange={(e) => setSeg({ usePersonMask: e.target.checked })} />
        AI person mask
        <span className={`badge ${segmenterStatus === 'ready' ? 'tone-good' : segmenterStatus === 'failed' ? 'tone-bad' : ''}`}>
          {segmenterStatus}
        </span>
      </label>

      <div className="seg-row">
        <label className="check">
          <input type="checkbox" checked={settings.showMask} onChange={(e) => onChange({ showMask: e.target.checked })} />
          Show mask
        </label>
        <select value={settings.maskView} onChange={(e) => onChange({ maskView: e.target.value as MaskView })}>
          {MASK_VIEWS.map((v) => (
            <option key={v} value={v}>
              {VIEW_LABELS[v]}
            </option>
          ))}
        </select>
      </div>
      {settings.maskView === 'debug' && (
        <p className="legend">
          <span className="swatch sw-bg" /> background only <span className="swatch sw-person" /> AI only{' '}
          <span className="swatch sw-both" /> both
        </p>
      )}

      <div className="seg-row">
        <button className={`btn btn-toggle${roiEditing ? ' on' : ''}`} onClick={props.onToggleRoiEditing}>
          {roiEditing ? 'Drag on the video…' : 'Draw region'} <kbd>R</kbd>
        </button>
        {settings.roi && (
          <button className="btn" onClick={() => onChange({ roi: null })}>
            Clear region
          </button>
        )}
      </div>

      <Slider
        label="Threshold (× pixel noise)"
        value={seg.sensitivity}
        range={SEGMENTATION_RANGES.sensitivity}
        onChange={(v) => setSeg({ sensitivity: v })}
      />
      <Slider
        label="Min color difference"
        value={seg.minColorDistance}
        range={SEGMENTATION_RANGES.minColorDistance}
        onChange={(v) => setSeg({ minColorDistance: v })}
      />
      <Slider
        label="Brightness weight (lower ignores shadows)"
        value={seg.lightnessWeight}
        range={SEGMENTATION_RANGES.lightnessWeight}
        onChange={(v) => setSeg({ lightnessWeight: v })}
      />
      <Slider
        label="Clean-up radius (px)"
        value={seg.cleanupRadius}
        range={SEGMENTATION_RANGES.cleanupRadius}
        onChange={(v) => setSeg({ cleanupRadius: v })}
      />
      <button className="btn btn-link" onClick={() => setSeg({ ...DEFAULT_SEGMENTATION, usePersonMask: seg.usePersonMask })}>
        Reset tuning
      </button>
    </section>
  );
}

interface SliderProps {
  label: string;
  value: number;
  range: { min: number; max: number; step: number };
  onChange: (value: number) => void;
}

function Slider({ label, value, range, onChange }: SliderProps) {
  const decimals = range.step < 1 ? 2 : 0;
  return (
    <label className="slider">
      <span className="slider-head">
        <span>{label}</span>
        <span className="slider-value">{value.toFixed(decimals)}</span>
      </span>
      <input
        type="range"
        min={range.min}
        max={range.max}
        step={range.step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}
