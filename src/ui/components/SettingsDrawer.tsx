import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import type { CameraDevice } from '../../camera/devices';
import { IDEAL_FPS, IDEAL_HEIGHT, IDEAL_WIDTH } from '../../camera/openCamera';
import {
  MASK_VIEWS,
  MEASUREMENT_RANGES,
  SEGMENTATION_RANGES,
  PHYSICS_RANGES,
  THEMES,
  TRAINING_RANGES,
  type PhysicsSettings,
  type MaskView,
  type SegmentationSettings,
  type Settings,
  type TrainingSettings,
} from '../../settings/settings';
import type { StageStats } from './CameraStage';

export type SegmenterStatus = 'loading' | 'ready' | 'failed';

const VIEW_LABELS: Record<MaskView, string> = {
  silhouette: 'Silhouette (combined)',
  background: 'Background difference',
  person: 'Person (AI)',
  debug: 'Debug: both in colors',
};

const TIPS = [
  'Put the camera on the bike’s centerline, 1.5–2.5 m in front. Farther = less perspective error.',
  'Camera at about shoulder height, level, pointing straight at the rider.',
  'Whole rider and bike inside the corner brackets.',
  'Plain background, ideally a different color from your kit.',
  'No bright window or lamp behind you.',
  'Don’t move the camera during a session.',
];

interface Props {
  settings: Settings;
  onChange: (patch: Partial<Settings>) => void;
  cameras: CameraDevice[];
  /** Camera in use (may be the demo rider). */
  cameraId: string | null;
  onRescan: () => void;
  stats: StageStats | null;
  cameraLabel: string;
  wakeLockActive: boolean;
  segmenterStatus: SegmenterStatus;
  /** Hand detector for the hands-free start; null when that option is off. */
  handStatus: SegmenterStatus | null;
  onBackToAuto: () => void;
  onPrintMarker: () => void;
  onClose: () => void;
}

function fpsTone(fps: number): string {
  if (fps >= 25) return 'tone-good';
  if (fps >= 15) return 'tone-warn';
  return 'tone-bad';
}

/** Everything technical lives here, out of the way while riding. */
export function SettingsDrawer(props: Props) {
  const { settings, onChange, cameras, stats, segmenterStatus } = props;
  const seg = settings.segmentation;
  // Moving a detection slider means the rider is tuning by hand: auto-tune off.
  const setManual = (patch: Partial<SegmentationSettings>) => onChange({ segmentation: { ...seg, ...patch, autoTune: false } });
  const setTraining = (patch: Partial<TrainingSettings>) => onChange({ training: { ...settings.training, ...patch } });
  const tr = settings.training;
  const vision = stats?.vision ?? null;
  const hasSize = stats !== null && stats.width > 0;

  return (
    <aside className="drawer panel" role="dialog" aria-label="Settings">
      <header className="drawer-head">
        <h2>Settings</h2>
        <button className="btn" onClick={props.onClose} aria-label="Close settings" title="Close (Esc)">
          ✕
        </button>
      </header>

      <Section title="Camera">
        <div className="seg-row">
          <select
            className="field"
            value={props.cameraId ?? ''}
            onChange={(e) => onChange({ cameraDeviceId: e.target.value || null })}
            disabled={cameras.length === 0}
            aria-label="Camera"
          >
            {cameras.length === 0 && <option value="">No cameras listed</option>}
            {props.cameraId === null && cameras.length > 0 && <option value="">Choose camera…</option>}
            {cameras.map((c) => (
              <option key={c.deviceId} value={c.deviceId}>
                {c.label}
              </option>
            ))}
          </select>
          <button className="btn" onClick={props.onRescan} title="Look for cameras again (e.g. after connecting an iPhone)">
            ↻ Rescan
          </button>
        </div>
        <Check label="Mirror" hotkey="M" checked={settings.mirror} onChange={(v) => onChange({ mirror: v })} />
        <Check label="Framing guides" hotkey="G" checked={settings.showGuides} onChange={(v) => onChange({ showGuides: v })} />
      </Section>

      <Section title="Theme">
        <div className="theme-grid" role="radiogroup" aria-label="Color theme">
          {THEMES.map((t) => (
            <button
              key={t.id}
              role="radio"
              aria-checked={settings.theme === t.id}
              className={`theme-option${settings.theme === t.id ? ' on' : ''}`}
              onClick={() => onChange({ theme: t.id })}
            >
              <span className={`theme-swatch ${t.dark ? 'dark' : 'light'}`} style={{ '--swatch': t.accent } as CSSProperties} />
              <span className="theme-name">{t.name}</span>
              <span className="hint">{t.dark ? 'Dark' : 'Light'}</span>
            </button>
          ))}
        </div>
      </Section>

      <Section title="Display">
        <Check label="Show mask" checked={settings.showMask} onChange={(v) => onChange({ showMask: v })} />
        <label className="field-row">
          <span>
            Mask view <kbd>V</kbd>
          </span>
          <select className="field" value={settings.maskView} onChange={(e) => onChange({ maskView: e.target.value as MaskView })}>
            {MASK_VIEWS.map((v) => (
              <option key={v} value={v}>
                {VIEW_LABELS[v]}
              </option>
            ))}
          </select>
        </label>
        {settings.maskView === 'debug' && (
          <p className="legend">
            <span className="swatch sw-bg" /> background only <span className="swatch sw-person" /> AI only{' '}
            <span className="swatch sw-both" /> both
          </p>
        )}
      </Section>

      <Section title="Training">
        <p className="hint">Green up to +{tr.yellowAbovePct}% vs the target, yellow up to +{tr.redAbovePct}%, red above.</p>
        <Slider
          label="Yellow above (%)"
          value={tr.yellowAbovePct}
          range={TRAINING_RANGES.yellowAbovePct}
          decimals={1}
          onChange={(v) => setTraining({ yellowAbovePct: v, redAbovePct: Math.max(tr.redAbovePct, v + 0.5) })}
        />
        <Slider
          label="Red above (%)"
          value={tr.redAbovePct}
          range={TRAINING_RANGES.redAbovePct}
          decimals={1}
          onChange={(v) => setTraining({ redAbovePct: v, yellowAbovePct: Math.min(tr.yellowAbovePct, v - 0.5) })}
        />
        <label className="field-row">
          <span>Judge position on</span>
          <select
            className="field"
            value={tr.zoneBasis}
            onChange={(e) => setTraining({ zoneBasis: e.target.value === 'whole' ? 'whole' : 'upper' })}
          >
            <option value="upper">Upper body (legs ignored)</option>
            <option value="whole">Whole silhouette</option>
          </select>
        </label>
        <Slider label="Fill opacity" value={tr.fillOpacity} range={TRAINING_RANGES.fillOpacity} onChange={(v) => setTraining({ fillOpacity: v })} />
        <Check label="Show why (red where you stick out)" checked={tr.showWhy} onChange={(v) => setTraining({ showWhy: v })} />
        <Check label="Target outline" checked={tr.showTargetOutline} onChange={(v) => setTraining({ showTargetOutline: v })} />
 <Check
          label="Hands-free start: show 10 fingers"
          checked={tr.gestureStart}
          onChange={(v) => setTraining({ gestureStart: v })}
          badge={
            props.handStatus && (
              <span className={`badge ${props.handStatus === 'ready' ? 'tone-good' : props.handStatus === 'failed' ? 'tone-bad' : ''}`}>
                {props.handStatus}
              </span>
            )
          }
        />
        <p className="hint">
          On the bike, hold both open hands up for 1 s: 5 s countdown with beeps, 15 s recording, saved automatically
          as the new target.
        </p>
        <Check label="Countdown beeps" checked={tr.countdownBeeps} onChange={(v) => setTraining({ countdownBeeps: v })} />
        <Check label="Beep when out of green" checked={tr.cueSound} onChange={(v) => setTraining({ cueSound: v })} />
        <Check label="Voice cue (on-device voice)" checked={tr.cueVoice} onChange={(v) => setTraining({ cueVoice: v })} />
        <Slider
          label="Cue after (s out of green)"
          value={tr.cueAfterSeconds}
          range={TRAINING_RANGES.cueAfterSeconds}
          onChange={(v) => setTraining({ cueAfterSeconds: v })}
        />
      </Section>

      <Section title="Watts model (estimates)">
        <p className="hint">
          A camera measures frontal area, not drag. CdA of the target comes from you (a field test is best); other
          positions are scaled from it by area.
        </p>
        {(
          [
            ['cdaRef', 'CdA of the target', 'm²'],
            ['massKg', 'Rider + bike', 'kg'],
            ['rho', 'Air density', 'kg/m³'],
            ['crr', 'Rolling resistance Crr', ''],
            ['refSpeedKmh', 'Show watts at', 'km/h'],
            ['refPowerW', 'Show speed at', 'W'],
          ] as const
        ).map(([key, label, unit]) => (
          <label key={key} className="field-row">
            <span>{label}</span>
            <NumberField
              value={settings.physics[key]}
              range={PHYSICS_RANGES[key]}
              onCommit={(v) => onChange({ physics: { ...settings.physics, [key]: v } as PhysicsSettings })}
            />
            {unit}
          </label>
        ))}
      </Section>

      <Section title="Detection">
        <div className="seg-row">
          <span className={`badge-inline ${seg.autoTune ? 'tone-good' : 'tone-warn'}`}>
            {seg.autoTune ? 'Auto-tune on' : 'Manual'}
          </span>
          <button className="btn" onClick={props.onBackToAuto}>
            {seg.autoTune ? 'Re-tune' : 'Back to auto'}
          </button>
        </div>
        <p className="hint">Moving a slider switches to manual.</p>
        <Check
          label="AI person mask"
          checked={seg.usePersonMask}
          onChange={(v) => onChange({ segmentation: { ...seg, usePersonMask: v } })}
          badge={<span className={`badge ${segmenterStatus === 'ready' ? 'tone-good' : segmenterStatus === 'failed' ? 'tone-bad' : ''}`}>{segmenterStatus}</span>}
        />
        <Slider
          label="Threshold (× pixel noise)"
          value={seg.sensitivity}
          range={SEGMENTATION_RANGES.sensitivity}
          onChange={(v) => setManual({ sensitivity: v })}
        />
        <Slider
          label="Min color difference"
          value={seg.minColorDistance}
          range={SEGMENTATION_RANGES.minColorDistance}
          decimals={1}
          onChange={(v) => setManual({ minColorDistance: v })}
        />
        <Slider
          label="Brightness weight (lower ignores shadows)"
          value={seg.lightnessWeight}
          range={SEGMENTATION_RANGES.lightnessWeight}
          onChange={(v) => setManual({ lightnessWeight: v })}
        />
        <Slider
          label="Clean-up radius (px)"
          value={seg.cleanupRadius}
          range={SEGMENTATION_RANGES.cleanupRadius}
          onChange={(v) => setManual({ cleanupRadius: v })}
        />
      </Section>

      <Section title="Calibration">
        <p className="hint">
          Print the ArUco marker (DICT_4X4_50, id 0), measure its black square and tape it to the front of the bike facing
          the camera. It is found automatically every session.
        </p>
        <div className="seg-row">
          <label className="field-row">
            Marker size
            <NumberField
              value={settings.markerSizeCm}
              range={MEASUREMENT_RANGES.markerSizeCm}
              onCommit={(v) => onChange({ markerSizeCm: v })}
            />
            cm
          </label>
          <button className="btn" onClick={props.onPrintMarker}>
            Print marker
          </button>
        </div>
        <Slider
          label="Smoothing (rolling median, s)"
          value={settings.smoothingSeconds}
          range={MEASUREMENT_RANGES.smoothingSeconds}
          decimals={1}
          onChange={(v) => onChange({ smoothingSeconds: v })}
        />
      </Section>

      <Section title="Diagnostics">
        <dl className="stat-list">
          <dt>Resolution</dt>
          <dd>{hasSize ? `${stats.width} × ${stats.height}` : '–'}</dd>
          <dt>Requested</dt>
          <dd>
            {IDEAL_WIDTH} × {IDEAL_HEIGHT} @ {IDEAL_FPS}
          </dd>
          <dt>Camera FPS</dt>
          <dd className={stats ? fpsTone(stats.fps) : ''}>{stats ? stats.fps.toFixed(1) : '–'}</dd>
          <dt>Processed FPS</dt>
          <dd className={vision ? fpsTone(vision.processingFps) : ''}>{vision ? vision.processingFps.toFixed(1) : '–'}</dd>
          <dt>Processing</dt>
          <dd>{vision ? `${vision.processingWidth} × ${vision.processingHeight} · ${vision.processingMs.toFixed(1)} ms` : '–'}</dd>
          <dt>Marker</dt>
          <dd>
            {vision?.marker.sidePx != null
              ? `${vision.marker.status} · ${vision.marker.sidePx.toFixed(1)} px · ${vision.marker.detectMs.toFixed(1)} ms`
              : (vision?.marker.status ?? '–')}
          </dd>
          <dt>Exposure shift</dt>
          <dd>{vision?.background.status === 'ready' ? vision.exposureShift.toFixed(1) : '–'}</dd>
          <dt>Camera</dt>
          <dd title={props.cameraLabel}>{props.cameraLabel || '–'}</dd>
          <dt>Screen awake</dt>
          <dd className={props.wakeLockActive ? 'tone-good' : ''}>{props.wakeLockActive ? 'On' : 'Off'}</dd>
        </dl>
      </Section>

      <Section title="Help">
        <ul className="tip-list">
          {TIPS.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <p className="keys">
          <kbd>F</kbd> full screen <kbd>G</kbd> guides <kbd>M</kbd> mirror <kbd>B</kbd> background <kbd>R</kbd> area{' '}
          <kbd>V</kbd> mask view <kbd>T</kbd> record target{' '}
          <kbd>Esc</kbd> close
        </p>
      </Section>
    </aside>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="drawer-section">
      <h3 className="panel-title">{title}</h3>
      {children}
    </section>
  );
}

interface CheckProps {
  label: string;
  hotkey?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  badge?: ReactNode;
}

function Check({ label, hotkey, checked, onChange, badge }: CheckProps) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label} {hotkey && <kbd>{hotkey}</kbd>}
      {badge}
    </label>
  );
}

interface SliderProps {
  label: string;
  value: number;
  range: { min: number; max: number; step: number };
  decimals?: number;
  onChange: (value: number) => void;
}

function Slider({ label, value, range, decimals, onChange }: SliderProps) {
  const shown = decimals ?? (range.step < 1 ? 2 : 0);
  return (
    <label className="slider">
      <span className="slider-head">
        <span>{label}</span>
        <span className="slider-value">{value.toFixed(shown)}</span>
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

interface NumberFieldProps {
  value: number;
  range: { min: number; max: number; step: number };
  onCommit: (value: number) => void;
}

/** Number input that commits on blur / Enter, so half-typed values are not rejected mid-typing. */
function NumberField({ value, range, onCommit }: NumberFieldProps) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const v = Number(text);
    if (text.trim() !== '' && v >= range.min && v <= range.max) onCommit(v);
    else setText(String(value));
  };
  return (
    <input
      className="field field-num"
      type="number"
      min={range.min}
      max={range.max}
      step={range.step}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
      }}
    />
  );
}
