import { useCallback, useEffect, useRef, useState } from 'react';
import { listCameras, pickDefaultCamera, type CameraDevice } from '../camera/devices';
import { ScreenWakeLock } from '../camera/wakeLock';
import { markerPrintPage } from '../calibration/markerPrint';
import { rulerMetersPerPixel } from '../calibration/scale';
import { backToAuto, MASK_VIEWS, withTuning, type MaskView } from '../settings/settings';
import type { UV } from '../vision/roi';
import { CameraProblemView } from './components/CameraProblemView';
import { CameraStage, type StageStats } from './components/CameraStage';
import { MainPanel, type RulerStep } from './components/MainPanel';
import { SettingsDrawer, type SegmenterStatus } from './components/SettingsDrawer';
import { useCamera } from './useCamera';
import { useSettings } from './useSettings';
import { PersonSegmenter } from '../vision/personSegmenter';
import { VisionPipeline } from '../vision/pipeline';

/** Seconds to step out of frame before the clean plate is captured. */
const BACKGROUND_COUNTDOWN_S = 10;
/** Seconds to get the ruler into the rider's plane before the frame freezes. */
const RULER_COUNTDOWN_S = 5;

function openMarkerPrintPage(sideCm: number): void {
  const url = URL.createObjectURL(new Blob([markerPrintPage(sideCm)], { type: 'text/html' }));
  window.open(url, '_blank');
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function toggleFullscreen(): void {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen().catch(() => undefined);
}

export function App() {
  const [settings, updateSettings] = useSettings();
  const [attempt, setAttempt] = useState(0);
  const { stream, problem, status } = useCamera(settings.cameraDeviceId, attempt);
  const [cameras, setCameras] = useState<CameraDevice[]>([]);
  const [stats, setStats] = useState<StageStats | null>(null);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [pipeline] = useState(() => new VisionPipeline());
  const [segmenterStatus, setSegmenterStatus] = useState<SegmenterStatus>('loading');
  const [countdown, setCountdown] = useState<number | null>(null);
  const [roiEditing, setRoiEditing] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Calibration is per session: none of this is saved; every app start calibrates again.
  const [calibrationEpoch, setCalibrationEpoch] = useState(0);
  const [ruler, setRuler] = useState<RulerStep | null>(null);
  const [rulerScale, setRulerScale] = useState<number | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  // Load the MediaPipe person segmenter once (model and wasm are served locally).
  useEffect(() => {
    let cancelled = false;
    let loaded: PersonSegmenter | null = null;
    PersonSegmenter.create()
      .then((segmenter) => {
        if (cancelled) {
          segmenter.close();
          return;
        }
        loaded = segmenter;
        pipeline.setSegmenter(segmenter);
        setSegmenterStatus('ready');
      })
      .catch((err: unknown) => {
        console.error('Person segmenter failed to load', err);
        if (!cancelled) setSegmenterStatus('failed');
      });
    return () => {
      cancelled = true;
      pipeline.setSegmenter(null);
      loaded?.close();
    };
  }, [pipeline]);

  // Background capture countdown: gives the rider time to step out of frame.
  useEffect(() => {
    if (countdown === null) return;
    if (countdown === 0) {
      pipeline.startBackgroundCapture();
      setCountdown(null);
      return;
    }
    const t = window.setTimeout(() => setCountdown(countdown - 1), 1000);
    return () => window.clearTimeout(t);
  }, [countdown, pipeline]);

  const startBackgroundCountdown = useCallback(() => {
    setCountdown((c) => c ?? BACKGROUND_COUNTDOWN_S);
  }, []);

  // Ruler countdown, then the frame freezes for clicking both ends.
  useEffect(() => {
    if (ruler?.step !== 'countdown') return;
    if (ruler.secondsLeft === 0) {
      setRuler({ step: 'picking', points: [] });
      return;
    }
    const t = window.setTimeout(() => setRuler({ step: 'countdown', secondsLeft: ruler.secondsLeft - 1 }), 1000);
    return () => window.clearTimeout(t);
  }, [ruler]);

  const addRulerPoint = useCallback((point: UV) => {
    setRuler((r) => {
      if (r?.step !== 'picking') return r;
      const [first] = r.points;
      return first ? { step: 'length', points: [first, point] } : { step: 'picking', points: [point] };
    });
  }, []);

  const setRulerLength = (lengthCm: number) => {
    if (ruler?.step !== 'length' || !stats || stats.width === 0) return;
    const scale = rulerMetersPerPixel(ruler.points[0], ruler.points[1], stats.width, stats.height, lengthCm / 100);
    if (scale === null) return;
    setRulerScale(scale);
    setRuler(null);
  };

  // Apply each finished tuning result, unless the rider switched to manual sliders.
  useEffect(() => {
    const result = pipeline.takeTuningResult();
    const seg = settingsRef.current.segmentation;
    if (result && seg.autoTune) updateSettings({ segmentation: withTuning(seg, result) });
  }, [stats, pipeline, updateSettings]);

  const returnToAuto = useCallback(() => {
    updateSettings({ segmentation: backToAuto(settingsRef.current.segmentation) });
    pipeline.retune();
  }, [pipeline, updateSettings]);

  const refreshCameras = useCallback(() => {
    void listCameras().then(setCameras);
  }, []);

  // Device list: on start, on plug/unplug.
  useEffect(() => {
    refreshCameras();
    navigator.mediaDevices?.addEventListener('devicechange', refreshCameras);
    return () => navigator.mediaDevices?.removeEventListener('devicechange', refreshCameras);
  }, [refreshCameras]);

  // Once live, labels are available: remember the camera, prefer the laptop one on first run.
  useEffect(() => {
    if (!stream) return;
    setStats(null);
    let cancelled = false;
    void listCameras().then((list) => {
      if (cancelled) return;
      setCameras(list);
      const activeId = stream.getVideoTracks()[0]?.getSettings().deviceId ?? null;
      const preferred = pickDefaultCamera(list, settingsRef.current.cameraDeviceId);
      const chosen = preferred ?? activeId;
      if (chosen !== null && chosen !== settingsRef.current.cameraDeviceId) {
        updateSettings({ cameraDeviceId: chosen });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [stream, updateSettings]);

  // Keep the screen awake while live.
  useEffect(() => {
    if (status !== 'live') return;
    const lock = new ScreenWakeLock(setWakeLockActive);
    void lock.enable();
    return () => void lock.disable();
  }, [status]);

  useEffect(() => {
    const onChange = () => setIsFullscreen(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // Keyboard: F full screen, G guides, M mirror, B capture background, R draw area, V mask view, Esc close.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      // Esc works even from a slider or select in the drawer.
      if (e.key === 'Escape') {
        setRoiEditing(false);
        setSettingsOpen(false);
        setRuler(null);
        return;
      }
      const target = e.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement) {
        return;
      }
      const key = e.key.toLowerCase();
      const s = settingsRef.current;
      if (key === 'f') toggleFullscreen();
      else if (key === 'g') updateSettings({ showGuides: !s.showGuides });
      else if (key === 'm') updateSettings({ mirror: !s.mirror });
      else if (key === 'b') startBackgroundCountdown();
      else if (key === 'r') setRoiEditing((on) => !on);
      else if (key === 'v') updateSettings({ maskView: nextMaskView(s.maskView) });
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [updateSettings, startBackgroundCountdown]);

  const retry = () => {
    refreshCameras();
    setAttempt((n) => n + 1);
  };

  const activeLabel = cameras.find((c) => c.deviceId === settings.cameraDeviceId)?.label ?? '';

  return (
    <div className="app">
      <header className="topbar panel">
        <div className="brand">
          <span className="brand-dot" aria-hidden />
          AeroCam
        </div>
        <div className="toolbar">
          <ToggleButton label="Full screen" hotkey="F" on={isFullscreen} onClick={toggleFullscreen} />
          <button
            className={`btn btn-toggle${settingsOpen ? ' on' : ''}`}
            aria-pressed={settingsOpen}
            onClick={() => setSettingsOpen((open) => !open)}
          >
            ⚙ Settings
          </button>
        </div>
      </header>

      <main className="main">
        <div className="stage-area">
          {stream && (
            <CameraStage
              stream={stream}
              mirror={settings.mirror}
              showGuides={settings.showGuides}
              pipeline={pipeline}
              params={settings.segmentation}
              roi={settings.roi}
              showMask={settings.showMask}
              maskView={settings.maskView}
              roiEditing={roiEditing}
              onRoiDrawn={(roi) => {
                updateSettings({ roi });
                setRoiEditing(false);
              }}
              onStats={setStats}
              markerSizeCm={settings.markerSizeCm}
              smoothingSeconds={settings.smoothingSeconds}
              calibrationEpoch={calibrationEpoch}
              frozen={ruler !== null && ruler.step !== 'countdown'}
              rulerPicking={ruler?.step === 'picking'}
              rulerPoints={ruler && ruler.step !== 'countdown' ? ruler.points : []}
              onRulerPoint={addRulerPoint}
            />
          )}
          {countdown !== null && (
            <div className="countdown" aria-live="assertive">
              <span className="countdown-number">{countdown}</span>
              <span>Step out of the frame — capturing the empty scene</span>
            </div>
          )}
          {countdown === null &&
            (stats?.vision?.background.status === 'capturing' || stats?.vision?.tuning.phase === 'checking-empty') && (
              <div className="countdown">
                <span>Stay out of view… capturing the empty scene</span>
              </div>
            )}
          {ruler?.step === 'countdown' && (
            <div className="countdown" aria-live="assertive">
              <span className="countdown-number">{ruler.secondsLeft}</span>
              <span>Hold the ruler level, across the rider's plane (e.g. on the handlebars)</span>
            </div>
          )}
          {ruler?.step === 'picking' && (
            <div className="countdown">
              <span>Frozen — click {ruler.points.length === 0 ? 'one end' : 'the other end'} of the ruler</span>
            </div>
          )}
          {status === 'starting' && <div className="stage-message">Starting camera…</div>}
          {problem && <CameraProblemView problem={problem} onRetry={retry} />}
        </div>
        <MainPanel
          vision={status === 'live' ? (stats?.vision ?? null) : null}
          countdown={countdown}
          autoTune={settings.segmentation.autoTune}
          personMaskAvailable={settings.segmentation.usePersonMask && segmenterStatus === 'ready'}
          hasRoi={settings.roi !== null}
          roiEditing={roiEditing}
          onCaptureBackground={startBackgroundCountdown}
          onRetune={returnToAuto}
          onToggleRoiEditing={() => setRoiEditing((on) => !on)}
          onClearRoi={() => updateSettings({ roi: null })}
          rulerScale={rulerScale}
          ruler={ruler}
          onStartRuler={() => setRuler({ step: 'countdown', secondsLeft: RULER_COUNTDOWN_S })}
          onCancelRuler={() => setRuler(null)}
          onRulerLength={setRulerLength}
          onClearRuler={() => setRulerScale(null)}
          onRecalibrate={() => {
            setRulerScale(null);
            setCalibrationEpoch((n) => n + 1);
          }}
        />
        {settingsOpen && (
          <SettingsDrawer
            settings={settings}
            onChange={updateSettings}
            cameras={cameras}
            onRescan={retry}
            stats={status === 'live' ? stats : null}
            cameraLabel={activeLabel}
            wakeLockActive={wakeLockActive}
            segmenterStatus={segmenterStatus}
            onBackToAuto={returnToAuto}
            onPrintMarker={() => openMarkerPrintPage(settings.markerSizeCm)}
            onClose={() => setSettingsOpen(false)}
          />
        )}
      </main>
    </div>
  );
}

function nextMaskView(view: MaskView): MaskView {
  return MASK_VIEWS[(MASK_VIEWS.indexOf(view) + 1) % MASK_VIEWS.length] ?? 'silhouette';
}

interface ToggleButtonProps {
  label: string;
  hotkey: string;
  on: boolean;
  onClick: () => void;
}

function ToggleButton({ label, hotkey, on, onClick }: ToggleButtonProps) {
  return (
    <button className={`btn btn-toggle${on ? ' on' : ''}`} aria-pressed={on} onClick={onClick} title={`${label} (${hotkey})`}>
      {label} <kbd>{hotkey}</kbd>
    </button>
  );
}
