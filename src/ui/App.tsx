import { useCallback, useEffect, useRef, useState } from 'react';
import { listCameras, pickDefaultCamera, type CameraDevice } from '../camera/devices';
import { ScreenWakeLock } from '../camera/wakeLock';
import { MASK_VIEWS, type MaskView } from '../settings/settings';
import { CameraProblemView } from './components/CameraProblemView';
import { CameraStage, type StageStats } from './components/CameraStage';
import { SegmentationPanel, type SegmenterStatus } from './components/SegmentationPanel';
import { SetupTips } from './components/SetupTips';
import { StatsPanel } from './components/StatsPanel';
import { useCamera } from './useCamera';
import { useSettings } from './useSettings';
import { PersonSegmenter } from '../vision/personSegmenter';
import { VisionPipeline } from '../vision/pipeline';

/** Seconds to step out of frame before the clean plate is captured. */
const BACKGROUND_COUNTDOWN_S = 10;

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

  // Keyboard: F full screen, G guides, M mirror, B capture background, R draw region, V mask view.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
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
      else if (key === 'escape') setRoiEditing(false);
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
        <label className="camera-picker">
          <span className="visually-hidden">Camera</span>
          <select
            value={settings.cameraDeviceId ?? ''}
            onChange={(e) => updateSettings({ cameraDeviceId: e.target.value || null })}
            disabled={cameras.length === 0}
            title={cameras.length === 0 ? 'Allow camera access first, then the cameras appear here' : 'Camera'}
          >
            {cameras.length === 0 && <option value="">No cameras listed</option>}
            {settings.cameraDeviceId === null && cameras.length > 0 && <option value="">Choose camera…</option>}
            {cameras.map((c) => (
              <option key={c.deviceId} value={c.deviceId}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <button className="btn" onClick={retry} title="Look for cameras again (e.g. after connecting an iPhone)">
          ↻ Rescan
        </button>
        <div className="toolbar">
          <ToggleButton label="Mirror" hotkey="M" on={settings.mirror} onClick={() => updateSettings({ mirror: !settings.mirror })} />
          <ToggleButton
            label="Guides"
            hotkey="G"
            on={settings.showGuides}
            onClick={() => updateSettings({ showGuides: !settings.showGuides })}
          />
          <ToggleButton label="Full screen" hotkey="F" on={isFullscreen} onClick={toggleFullscreen} />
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
            />
          )}
          {countdown !== null && (
            <div className="countdown" aria-live="assertive">
              <span className="countdown-number">{countdown}</span>
              <span>Step out of the frame — capturing the empty scene</span>
            </div>
          )}
          {stats?.vision?.background.status === 'capturing' && countdown === null && (
            <div className="countdown">
              <span>Hold still… capturing background</span>
            </div>
          )}
          {status === 'starting' && <div className="stage-message">Starting camera…</div>}
          {problem && <CameraProblemView problem={problem} onRetry={retry} />}
        </div>
        <aside className="sidebar">
          <StatsPanel stats={status === 'live' ? stats : null} cameraLabel={activeLabel} wakeLockActive={wakeLockActive} />
          <SegmentationPanel
            settings={settings}
            onChange={updateSettings}
            background={stats?.vision?.background ?? null}
            countdown={countdown}
            onCaptureBackground={startBackgroundCountdown}
            onClearBackground={() => pipeline.clearBackground()}
            segmenterStatus={segmenterStatus}
            roiEditing={roiEditing}
            onToggleRoiEditing={() => setRoiEditing((on) => !on)}
          />
          <SetupTips open={settings.showTips} onToggle={() => updateSettings({ showTips: !settings.showTips })} />
        </aside>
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
