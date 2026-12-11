import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import type { CameraDevice } from '../../camera/devices';
import { IDEAL_FPS, IDEAL_HEIGHT, IDEAL_WIDTH } from '../../camera/openCamera';
import {
  MASK_VIEWS,
  MEASUREMENT_RANGES,
  SEGMENTATION_RANGES,
  PHYSICS_RANGES,
  TRAINING_RANGES,
  type PhysicsSettings,
  CALIBRATION_RANGES,
  type CalibrationSettings,
  type MaskView,
  type SegmentationSettings,
  type Settings,
  type TrainingSettings,
} from '../../settings/settings';
import type { StageStats } from './CameraStage';
import { KIND_LABELS } from '../../metrics/positionKind';
import { REFERENCE_HELP, wheelDiameterMm } from '../../calibration/combine';
import type { PersistState } from '../../storage/persist';
import { STOP_TRIM_S } from '../../metrics/session';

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
  /** Whether the browser promised to keep this site's data (null = not known yet). */
  persist: PersistState | null;
  positionCount: number;
  sessionCount: number;
  onBackup: () => void;
  onRestore: (file: File) => void;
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
  const setCal = (patch: Partial<CalibrationSettings>) => onChange({ calibration: { ...settings.calibration, ...patch } });
  const setTraining = (patch: Partial<TrainingSettings>) => onChange({ training: { ...settings.training, ...patch } });
  const tr = settings.training;
  const vision = stats?.vision ?? null;
  const hasSize = stats !== null && stats.width > 0;
  const [advancedOpen, setAdvancedOpen] = useState(false);

  return (
    <div className="settings-body">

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
            Rescan
          </button>
        </div>
        <Check label="Mirror" hotkey="M" checked={settings.mirror} onChange={(v) => onChange({ mirror: v })} />
        <Check label="Framing guides" hotkey="G" checked={settings.showGuides} onChange={(v) => onChange({ showGuides: v })} />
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
        <Check label="Use the printed marker when it is seen" checked={settings.calibration.useMarker} onChange={(v) => setCal({ useMarker: v })} />
        <p className="hint">Without a marker everything still works, in % of your target; the marker adds head and sideways movement in cm.</p>
      </Section>

      <Section title="Green, yellow and red">
        <Check
          label="Show where yellow and red start (dashed lines on the video)"
          checked={tr.showLimitLines}
          onChange={(v) => setTraining({ showLimitLines: v })}
        />
        <p className="hint">
          Green up to +{tr.yellowAbovePct}% vs your target, yellow up to +{tr.redAbovePct}%, red above. With the lines on, move a
          slider and watch the yellow and red lines move around your silhouette.
        </p>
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
      </Section>

      <Section title="Hand signs and sounds">
        <Check
          label="Hand signs from the bike"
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
          Hold each sign for 3 s, only while setting up. Both open hands: 3-2-1, then 15 s recording, saved as the new
          target. Thumb up: start the ride. Once the ride runs, hands are ignored — stop it with the Stop button; the
          last {STOP_TRIM_S} s (getting off the bike) are left out.
        </p>
        <Check label="Countdown beeps" checked={tr.countdownBeeps} onChange={(v) => setTraining({ countdownBeeps: v })} />
        <Check label="Beep when out of green (during a session)" checked={tr.cueSound} onChange={(v) => setTraining({ cueSound: v })} />
        <Check label="Voice cue (on-device voice)" checked={tr.cueVoice} onChange={(v) => setTraining({ cueVoice: v })} />
        <Slider
          label="Cue after (s out of green)"
          value={tr.cueAfterSeconds}
          range={TRAINING_RANGES.cueAfterSeconds}
          onChange={(v) => setTraining({ cueAfterSeconds: v })}
        />
      </Section>

      <details className="advanced" open={advancedOpen} onToggle={(e) => setAdvancedOpen(e.currentTarget.open)}>
        <summary className="advanced-summary">
          <span className="advanced-title">Advanced</span>
          <span className="hint">Zones, display, detection, bike rulers, watts, diagnostics</span>
        </summary>
      <Section title="Zones and recognition">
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
        <Check
          label="Recognise base bar and climbing"
          checked={tr.detectPositions}
          onChange={(v) => setTraining({ detectPositions: v })}
        />
        <Check
          label="Base bar counts as out of position (red)"
          checked={tr.baseBarRed}
          onChange={(v) => setTraining({ baseBarRed: v })}
        />
        <Slider
          label="Recognise at match ≥ (%)"
          value={tr.kindMatchPct}
          range={TRAINING_RANGES.kindMatchPct}
          onChange={(v) => setTraining({ kindMatchPct: v })}
        />
        <p className="hint">
          Record a base bar and a climbing position (pick the kind when saving). While riding, the upper body is matched
          against them; climbing is never counted, the base bar is counted apart unless set to red. Raise the match % if
          a slip in aero is taken for the base bar; lower it if the base bar is missed.
          {vision?.training.kindScores.aero !== undefined && (
            <>
              {' '}
              Match now:{' '}
              {(['aero', 'basebar', 'climb'] as const)
                .filter((k) => vision.training.kindScores[k] !== undefined)
                .map((k) => `${KIND_LABELS[k]} ${Math.round((vision.training.kindScores[k] ?? 0) * 100)}%`)
                .join(' · ')}
            </>
          )}
        </p>
        <Slider label="Fill opacity" value={tr.fillOpacity} range={TRAINING_RANGES.fillOpacity} onChange={(v) => setTraining({ fillOpacity: v })} />
        <Check label="Show why (red where you stick out)" checked={tr.showWhy} onChange={(v) => setTraining({ showWhy: v })} />
        <Check label="Target outline" checked={tr.showTargetOutline} onChange={(v) => setTraining({ showTargetOutline: v })} />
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
        <Check
          label="Follow slow light changes"
          checked={seg.adaptBackground}
          onChange={(v) => onChange({ segmentation: { ...seg, adaptBackground: v } })}
        />
        <p className="hint">
          Daylight moving across the room slowly changes the empty background. With this on the background follows it (never where you
          are), so a long ride does not drift. Needs the AI person mask.
        </p>
        <Slider
          label="Smoothing (rolling median, s)"
          value={settings.smoothingSeconds}
          range={MEASUREMENT_RANGES.smoothingSeconds}
          decimals={1}
          onChange={(v) => onChange({ smoothingSeconds: v })}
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

      <Section title={settings.calibration.bikeName ? `Bike profile — ${settings.calibration.bikeName}` : 'Bike profile (rulers)'}>
        <label className="field-row">
          <span>Bike name</span>
          <input
            className="field"
            placeholder="My TT bike"
            defaultValue={settings.calibration.bikeName}
            onBlur={(e) => setCal({ bikeName: e.target.value.trim().slice(0, 40) })}
          />
        </label>
        <p className="hint">
          Fill in only what you have; empty fields are not used. Each one you fill adds a button under step 3 to click it on the
          video once. Everything set is combined, longer lengths counting more, and checked against each other.
        </p>
        <OptionalField
          label="Base bar width"
          unit="cm"
          help={REFERENCE_HELP.bar.measure}
          value={settings.calibration.barWidthCm}
          range={CALIBRATION_RANGES.barWidthCm}
          onCommit={(v) => setCal({ barWidthCm: v })}
        />
        <OptionalField
          label="Arm pads width"
          unit="cm"
          help={REFERENCE_HELP.pads.measure}
          value={settings.calibration.padsWidthCm}
          range={CALIBRATION_RANGES.padsWidthCm}
          onCommit={(v) => setCal({ padsWidthCm: v })}
        />
        <OptionalField
          label="Pads behind the base bar"
          unit="cm"
          help="Seen from above: base bar to the middle of the arm pads. Pads sitting on the bar are a few cm behind it."
          value={settings.calibration.padsBehindCm}
          range={CALIBRATION_RANGES.padsBehindCm}
          onCommit={(v) => setCal({ padsBehindCm: v })}
        />
        <label className="field-col">
          <span className="field-row">
            <span>Front tyre size</span>
            <input
              className="field"
              placeholder="700x25"
              defaultValue={settings.calibration.tyreSize}
              onBlur={(e) => setCal({ tyreSize: e.target.value.trim() })}
            />
          </span>
          <span className="hint">
            {REFERENCE_HELP.wheel.measure}
            {settings.calibration.tyreSize &&
              (wheelDiameterMm(settings.calibration.tyreSize) === null
                ? ' — not recognised; try 700x25 or 25-622.'
                : ` — wheel height ${(wheelDiameterMm(settings.calibration.tyreSize)! / 10).toFixed(1)} cm.`)}
          </span>
        </label>
        <OptionalField
          label="Extension tips width"
          unit="cm"
          help={REFERENCE_HELP.gap.measure}
          value={settings.calibration.extensionGapCm}
          range={CALIBRATION_RANGES.extensionGapCm}
          onCommit={(v) => setCal({ extensionGapCm: v })}
        />
        <OptionalField
          label="Tips ahead of the base bar"
          unit="cm"
          help="Seen from above: base bar forward to the shifters at the extension tips. Closer to the camera, they look bigger — this corrects that."
          value={settings.calibration.tipsAheadCm}
          range={CALIBRATION_RANGES.tipsAheadCm}
          onCommit={(v) => setCal({ tipsAheadCm: v })}
        />
        <Check
          label="Keep clicked parts between sessions"
          checked={settings.calibration.keepBetweenSessions}
          onChange={(v) => setCal({ keepBetweenSessions: v })}
        />
        <p className="hint">Only if the camera always stands on the same floor mark; the marker still checks it every session.</p>
        <OptionalField
          label="Camera to bars (optional)"
          unit="cm"
          help="Leave empty: the app works it out every session from the marker (and, once, the base bar + extension tips). Fill only to override it with a tape measure."
          value={settings.calibration.cameraToBarsCm}
          range={CALIBRATION_RANGES.cameraToBarsCm}
          onCommit={(v) => setCal({ cameraToBarsCm: v })}
        />
        <OptionalField
          label="Head behind bars"
          unit="cm"
          help="In your aero position, how far your forehead sits behind the front of the base bar (seen from the side). Corrects head / sideways / width cm for distance."
          value={settings.calibration.bodyBehindBarsCm}
          range={CALIBRATION_RANGES.bodyBehindBarsCm}
          onCommit={(v) => setCal({ bodyBehindBarsCm: v })}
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

      </details>

      <Section title="Help">
        <ul className="tip-list">
          {TIPS.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <p className="keys">
          <kbd>F</kbd> full screen <kbd>G</kbd> guides <kbd>M</kbd> mirror <kbd>B</kbd> background <kbd>R</kbd> area{' '}
          <kbd>V</kbd> mask view <kbd>T</kbd> record target <kbd>P</kbd> break (or a clicker&apos;s next){' '}
          <kbd>H</kbd> minimal view while riding <kbd>Esc</kbd> close
        </p>
      </Section>
      <Section title="Your data">
        <p className="hint with-icon">
          <Icon name="shield" /> Positions, sessions and settings are kept only in this browser. Nothing is sent anywhere: the app
          blocks every connection to other sites.
        </p>
        <dl className="stat-list">
          <dt>Saved</dt>
          <dd>
            {props.positionCount} position{props.positionCount === 1 ? '' : 's'} · {props.sessionCount} session
            {props.sessionCount === 1 ? '' : 's'}
          </dd>
          <dt>Kept by the browser</dt>
          <dd className={props.persist === 'persistent' ? 'tone-good' : props.persist === 'best-effort' ? 'tone-warn' : ''}>
            {props.persist === 'persistent'
              ? 'Yes, protected'
              : props.persist === 'best-effort'
                ? 'May be cleared when the disk is full'
                : props.persist === 'unsupported'
                  ? 'Unknown'
                  : '…'}
          </dd>
        </dl>
        {props.persist === 'best-effort' && <p className="hint">Make a backup now and then: the browser did not promise to keep the data.</p>}
        <div className="seg-row">
          <button className="btn" onClick={props.onBackup}>
            <Icon name="download" /> Back up everything
          </button>
          <label className="btn file-btn">
            <Icon name="upload" /> Restore…
            <input
              type="file"
              accept="application/json,.json"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) props.onRestore(file);
              }}
            />
          </label>
        </div>
        <p className="hint">One file with every position (silhouettes and snapshots), session and setting. Restoring adds to what is here.</p>
      </Section>

    </div>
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

interface OptionalFieldProps {
  label: string;
  unit: string;
  help: string;
  value: number | null;
  range: { min: number; max: number; step: number };
  onCommit: (value: number | null) => void;
}

/** A number that may be left empty (= not used); commits on blur / Enter. */
function OptionalField({ label, unit, help, value, range, onCommit }: OptionalFieldProps) {
  const [text, setText] = useState(value === null ? '' : String(value));
  useEffect(() => setText(value === null ? '' : String(value)), [value]);
  const commit = () => {
    if (text.trim() === '') return onCommit(null);
    const v = Number(text);
    if (v >= range.min && v <= range.max) onCommit(v);
    else setText(value === null ? '' : String(value));
  };
  return (
    <label className="field-col">
      <span className="field-row">
        <span>{label}</span>
        <input
          className="field field-num"
          type="number"
          min={range.min}
          max={range.max}
          step={range.step}
          placeholder="not set"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
          }}
        />
        {unit}
      </span>
      <span className="hint">{help}</span>
    </label>
  );
}
