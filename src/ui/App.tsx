import { useCallback, useEffect, useRef, useState } from 'react';
import { listCameras, pickDefaultCamera, type CameraDevice } from '../camera/devices';
import { ScreenWakeLock } from '../camera/wakeLock';
import { DEMO_CAMERA_ID, DEMO_CAMERA_LABEL, type DemoPose } from '../camera/demoCamera';
import { markerPrintPage } from '../calibration/markerPrint';
import { depthFactor, REFERENCE_HELP, REFERENCE_LABELS, wheelDiameterMm, type Reference, type ReferenceKind } from '../calibration/combine';
import type { RecordedTarget } from '../metrics/targetRecorder';
import { TrainingController } from '../metrics/training';
import { SessionRecorder, type SessionRecord } from '../metrics/session';
import { deleteSession, downloadFile, listSessions, saveSession } from '../storage/sessions';
import { buildBackup, MAX_BACKUP_BYTES, parseBackup, restoreBackup } from '../storage/backup';
import { ensurePersistentStorage, type PersistState } from '../storage/persist';
import { backToAuto, MASK_VIEWS, withTuning, zoneThresholds, type MaskView } from '../settings/settings';
import type { PositionKind } from '../metrics/positionKind';
import { deletePosition, detectionDiffers, listPositions, positionFromRecording, savePosition, type SavedPosition } from '../storage/positions';
import type { UV } from '../vision/roi';
import { Icon } from './components/Icon';
import { CameraProblemView } from './components/CameraProblemView';
import { DemoControls } from './components/DemoControls';
import { CameraStage, type StageStats } from './components/CameraStage';
import { MainPanel, type RulerStep } from './components/MainPanel';
import { SettingsDrawer, type SegmenterStatus } from './components/SettingsDrawer';
import { CompareView } from './components/CompareView';
import { TargetSection, type PendingTarget } from './components/TargetSection';
import { TrainingHud } from './components/TrainingHud';
import { SessionHistory, SessionSection, SessionSummary } from './components/SessionViews';
import { useCues } from './useCues';
import { useCamera } from './useCamera';
import { useSettings } from './useSettings';
import { PersonSegmenter } from '../vision/personSegmenter';
import { HandDetector } from '../vision/handDetector';
import { doneBeep, gestureBeep, goBeep, savedBeep, tickBeep } from './sounds';
import { VisionPipeline } from '../vision/pipeline';

/** Hosted demo build: start with the demo rider when no camera was chosen. */
const DEMO_BUILD = import.meta.env.VITE_DEMO === '1';
/** Demo rider gets back on the bike this long after the background is captured. */
const DEMO_MOUNT_DELAY_MS = 2500;

/** Seconds to step out of frame before the clean plate is captured. */
const BACKGROUND_COUNTDOWN_S = 10;
/** Seconds to get the ruler into the rider's plane before the frame freezes. */
const RULER_COUNTDOWN_S = 5;
/** Seconds to get into the aero position before the target is recorded. */
const TARGET_COUNTDOWN_S = 5;
/** A running session is saved this often, so closing the laptop mid-ride loses at most this much. */
const SESSION_AUTOSAVE_MS = 30_000;
/** Notices (saved, failed, restored) stay this long. */
const NOTICE_MS = 7000;

interface Notice {
  text: string;
  tone: 'good' | 'bad';
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function openMarkerPrintPage(sideCm: number): void {
  const url = URL.createObjectURL(new Blob([markerPrintPage(sideCm)], { type: 'text/html' }));
  const page = window.open(url, '_blank');
  // The page has no script of its own (the content security policy allows none): wire its button from here.
  page?.addEventListener('load', () => page.document.getElementById('print')?.addEventListener('click', () => page.print()));
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function toggleFullscreen(): void {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen().catch(() => undefined);
}

export function App() {
  const [settings, updateSettings] = useSettings();
  const [attempt, setAttempt] = useState(0);
  const cameraId = settings.cameraDeviceId ?? (DEMO_BUILD ? DEMO_CAMERA_ID : null);
  const { stream, problem, status, demo } = useCamera(cameraId, attempt);
  const [demoPose, setDemoPose] = useState<DemoPose>('away');
  useEffect(() => demo?.setPose(demoPose), [demo, demoPose]);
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
  // Clicked known lengths. Kept between sessions only when the user chose so (camera on its floor mark).
  const [references, setReferences] = useState<Reference[]>(() =>
    settings.calibration.keepBetweenSessions ? settings.calibration.saved.map(({ kind, a, b, lengthM }) => ({ kind, a, b, lengthM })) : [],
  );
  const [training] = useState(() => new TrainingController(zoneThresholds(settings.training)));
  const [positions, setPositions] = useState<SavedPosition[]>([]);
  const [positionsLoaded, setPositionsLoaded] = useState(false);
  const [pendingTarget, setPendingTarget] = useState<PendingTarget | null>(null);
  const [targetCountdown, setTargetCountdown] = useState<number | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const [recorder] = useState(() => new SessionRecorder());
  const [sessionRunning, setSessionRunning] = useState(false);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [summary, setSummary] = useState<SessionRecord | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [handDetector, setHandDetector] = useState<HandDetector | null>(null);
  const [handStatus, setHandStatus] = useState<SegmenterStatus>('loading');
  const [persist, setPersist] = useState<PersistState | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  /** Session writes run one after another, so a late autosave can never overwrite the final record. */
  const sessionWrites = useRef<Promise<unknown>>(Promise.resolve());
  const queueSessionWrite = useCallback((write: () => Promise<unknown>) => {
    const next = sessionWrites.current.then(write, write);
    sessionWrites.current = next.catch(() => undefined);
    return next;
  }, []);
  /** The running recording was started by the hand gesture: save it without a click. */
  const handsFreeRecording = useRef(false);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const statsRef = useRef(stats);
  statsRef.current = stats;

  // Color theme: CSS tokens keyed on <html data-aero-theme> (not data-theme: hosts like claude.ai set that one).
  useEffect(() => {
    document.documentElement.dataset.aeroTheme = settings.theme;
  }, [settings.theme]);

  // Ask the browser to keep positions and sessions even when the disk runs low.
  useEffect(() => void ensurePersistentStorage().then(setPersist), []);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(t);
  }, [notice]);
  /** A failed save or load must be seen: data the rider thinks is kept may not be. */
  const failed = useCallback(
    (what: string) => (err: unknown) => {
      console.error(`Could not ${what}`, err);
      setNotice({ text: `Could not ${what}: ${errorText(err)}`, tone: 'bad' });
    },
    [],
  );

  // Saved positions (IndexedDB, this browser only).
  const reloadPositions = useCallback(() => {
    return listPositions()
      .then(setPositions)
      .catch(failed('read the saved positions'))
      .finally(() => setPositionsLoaded(true));
  }, [failed]);
  useEffect(() => void reloadPositions(), [reloadPositions]);

  const reloadSessions = useCallback(() => {
    return listSessions()
      .then(setSessions)
      .catch(failed('read the session history'));
  }, [failed]);
  useEffect(() => void reloadSessions(), [reloadSessions]);

  const activeTarget = positions.find((p) => p.id === settings.activeTargetId) ?? null;
  // Keyed on the id: reloading the list (after saving another position) must not reset the clocks.
  const activeTargetId = activeTarget?.id ?? null;
  useEffect(() => training.setTarget(activeTarget), [training, activeTargetId]);
  // Base bar / climbing positions: recognised while riding, never the target.
  const kindRefsKey = positions
    .filter((p) => p.kind !== 'aero')
    .map((p) => p.id)
    .join(',');
  useEffect(() => {
    training.setReferences(
      positions.flatMap((p) =>
        p.kind === 'aero'
          ? []
          : [{ kind: p.kind, mask: p.mask, maskWidth: p.maskWidth, maskHeight: p.maskHeight, markerCenter: p.markerCenter, metersPerPixel: p.metersPerPixel }],
      ),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the set of saved references changes
  }, [training, kindRefsKey]);
  const { detectPositions, baseBarRed, kindMatchPct } = settings.training;
  useEffect(
    () => training.setKindOptions({ detect: detectPositions, baseBarRed, minMatch: kindMatchPct / 100 }),
    [training, detectPositions, baseBarRed, kindMatchPct],
  );
  useEffect(() => training.setThresholds(zoneThresholds(settings.training)), [training, settings.training]);
  useEffect(() => training.setZoneBasis(settings.training.zoneBasis), [training, settings.training.zoneBasis]);
  useEffect(() => training.setSmoothing(settings.smoothingSeconds * 1000), [training, settings.smoothingSeconds]);
  // A target id whose position is gone (deleted elsewhere) is cleared once the list is loaded.
  useEffect(() => {
    if (positionsLoaded && settings.activeTargetId !== null && activeTarget === null) updateSettings({ activeTargetId: null });
  }, [positionsLoaded, settings.activeTargetId, activeTarget, updateSettings]);

  // Hand detector for the hands-free start, loaded only while that option is on.
  // The hosted demo has no camera, so no hands to see: don't load the 8 MB hand model there.
  const gestureStart = settings.training.gestureStart && !DEMO_BUILD;
  useEffect(() => {
    if (!gestureStart) return;
    let cancelled = false;
    let loaded: HandDetector | null = null;
    setHandStatus('loading');
    HandDetector.create()
      .then((detector) => {
        if (cancelled) {
          detector.close();
          return;
        }
        loaded = detector;
        setHandDetector(detector);
        setHandStatus('ready');
      })
      .catch((err: unknown) => {
        console.error('Hand detector failed to load', err);
        if (!cancelled) setHandStatus('failed');
      });
    return () => {
      cancelled = true;
      setHandDetector(null);
      loaded?.close();
    };
  }, [gestureStart]);

  const beeps = settings.training.countdownBeeps;
  const beepsRef = useRef(beeps);
  beepsRef.current = beeps;

  // Target countdown (beeping each second), then 15 s of recording in the training controller.
  useEffect(() => {
    if (targetCountdown === null) return;
    if (targetCountdown === 0) {
      if (beepsRef.current) goBeep();
      training.startRecording();
      setTargetCountdown(null);
      return;
    }
    if (beepsRef.current) tickBeep();
    const t = window.setTimeout(() => setTargetCountdown(targetCountdown - 1), 1000);
    return () => window.clearTimeout(t);
  }, [targetCountdown, training]);

  const startTargetRecording = useCallback(() => {
    handsFreeRecording.current = false;
    setPendingTarget(null);
    setTargetCountdown((c) => c ?? TARGET_COUNTDOWN_S);
  }, []);
  const cancelTargetRecording = () => {
    handsFreeRecording.current = false;
    setTargetCountdown(null);
    training.cancelRecording();
  };

  const storePosition = useCallback(
    (pending: PendingTarget, name: string, kind: PositionKind = 'aero') => {
      const position = positionFromRecording(pending.rec, name, pending.snapshot, Date.now(), kind, pending.detection);
      return savePosition(position)
        .then(reloadPositions)
        .then(() => {
          // Only an aero position becomes the target; base bar / climbing ones are recognised.
          if (kind === 'aero') updateSettings({ activeTargetId: position.id });
        });
    },
    [reloadPositions, updateSettings],
  );
  const kindCount = (k: PositionKind) => positions.filter((p) => p.kind === k).length;
  const defaultNames: Record<PositionKind, string> = {
    aero: `Aero ${kindCount('aero') + 1}`,
    basebar: kindCount('basebar') ? `Base bar ${kindCount('basebar') + 1}` : 'Base bar',
    climb: kindCount('climb') ? `Climb ${kindCount('climb') + 1}` : 'Climb',
  };
  const nextNameRef = useRef('Aero 1');
  nextNameRef.current = defaultNames.aero;

  const onRecorded = useCallback(
    (rec: RecordedTarget, snapshot: Blob | null) => {
      if (beepsRef.current) doneBeep();
      const { lightnessWeight, minColorDistance, sensitivity, usePersonMask } = settingsRef.current.segmentation;
      const detection = { lightnessWeight, minColorDistance, sensitivity, usePersonMask };
      if (!handsFreeRecording.current) {
        setPendingTarget({ rec, snapshot, detection });
        return;
      }
      // Hands-free: no click needed on the bike — save right away under the next default name.
      handsFreeRecording.current = false;
      storePosition({ rec, snapshot, detection }, nextNameRef.current)
        .then(() => window.setTimeout(savedBeep, 600))
        .catch(failed('save the position'));
    },
    [storePosition, failed],
  );
  const saveTarget = (name: string, kind: PositionKind) => {
    if (!pendingTarget) return;
    setPendingTarget(null);
    storePosition(pendingTarget, name, kind).catch(failed('save the position'));
  };

  const busyRef = useRef(false);
  const onGesture = useCallback(() => {
    if (busyRef.current) return;
    gestureBeep();
    setPendingTarget(null);
    handsFreeRecording.current = true;
    setTargetCountdown((c) => c ?? TARGET_COUNTDOWN_S);
  }, []);
  const removePosition = (id: string) => {
    deletePosition(id)
      .then(reloadPositions)
      .catch(failed('delete the position'));
  };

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
    if (beepsRef.current && countdown <= 3) tickBeep();
    const t = window.setTimeout(() => setCountdown(countdown - 1), 1000);
    return () => window.clearTimeout(t);
  }, [countdown, pipeline]);

  const startBackgroundCountdown = useCallback(() => {
    setCountdown((c) => c ?? BACKGROUND_COUNTDOWN_S);
    // Demo: the rider steps out of the frame, like a real one would.
    setDemoPose('away');
  }, []);

  // Ruler countdown, then the frame freezes for clicking both ends.
  useEffect(() => {
    if (ruler?.step !== 'countdown') return;
    if (ruler.secondsLeft === 0) {
      setRuler({ kind: ruler.kind, step: 'picking', points: [] });
      return;
    }
    const t = window.setTimeout(() => setRuler({ kind: ruler.kind, step: 'countdown', secondsLeft: ruler.secondsLeft - 1 }), 1000);
    return () => window.clearTimeout(t);
  }, [ruler]);

  /** Known length of each bike ruler from the profile; null = not set, so not offered. */
  const cal = settings.calibration;
  const tyreMm = wheelDiameterMm(cal.tyreSize);
  const knownLengthM: Record<ReferenceKind, number | null> = {
    bar: cal.barWidthCm === null ? null : cal.barWidthCm / 100,
    wheel: tyreMm === null ? null : tyreMm / 1000,
    gap: cal.extensionGapCm === null ? null : cal.extensionGapCm / 100,
    ruler: null,
  };

  const knownLengthRef = useRef(knownLengthM);
  knownLengthRef.current = knownLengthM;

  // One of each bike part; a new click replaces the old one.
  const addReference = useCallback((ref: Reference) => {
    setReferences((refs) => [...refs.filter((r) => r.kind === 'ruler' || r.kind !== ref.kind), ref]);
  }, []);

  // Keep the clicked references between sessions when chosen (camera always on its floor mark).
  useEffect(() => {
    const c = settingsRef.current.calibration;
    const size = statsRef.current;
    if (!c.keepBetweenSessions || !size || size.width === 0) return;
    updateSettings({ calibration: { ...c, saved: references.map((r) => ({ ...r, cameraWidth: size.width, cameraHeight: size.height })) } });
  }, [references, settings.calibration.keepBetweenSessions, updateSettings]);

  const addRulerPoint = useCallback(
    (point: UV) => {
      setRuler((r) => {
        if (r?.step !== 'picking') return r;
        const [first] = r.points;
        if (!first) return { ...r, points: [point] };
        const known = knownLengthRef.current[r.kind];
        if (known !== null) {
          addReference({ kind: r.kind, a: first, b: point, lengthM: known });
          return null;
        }
        return { kind: r.kind, step: 'length', points: [first, point] };
      });
    },
    [addReference],
  );

  const setRulerLength = (lengthCm: number) => {
    if (ruler?.step !== 'length') return;
    addReference({ kind: 'ruler', a: ruler.points[0], b: ruler.points[1], lengthM: lengthCm / 100 });
    setRuler(null);
  };

  const startReference = (kind: ReferenceKind) => {
    // A hand-held ruler needs time to get into place; bike parts are already there.
    setRuler(kind === 'ruler' ? { kind, step: 'countdown', secondsLeft: RULER_COUNTDOWN_S } : { kind, step: 'picking', points: [] });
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
      // The demo scene is chosen on purpose: never swap it for a real camera.
      if (demo) return;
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
  }, [stream, demo, updateSettings]);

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

  // Keyboard: F full screen, G guides, M mirror, B capture background, R draw area, V mask view,
  // T record target, P break, Esc close.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      // Esc works even from a slider or select in the drawer.
      if (e.key === 'Escape') {
        setRoiEditing(false);
        setSettingsOpen(false);
        setCompareOpen(false);
        setSummary(null);
        setHistoryOpen(false);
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
      else if (key === 't') startTargetRecording();
      // P, or PageDown from a presentation clicker held on the bars.
      else if (key === 'p' || e.key === 'PageDown') training.setBreak(!training.isOnBreak);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [updateSettings, startBackgroundCountdown, startTargetRecording, training]);

  const retry = () => {
    refreshCameras();
    setAttempt((n) => n + 1);
  };

  const vision = status === 'live' ? (stats?.vision ?? null) : null;
  const trainingReading = vision?.training ?? null;
  useCues(trainingReading && trainingReading.zone !== null ? trainingReading.hold.outOfGreenMs : null, settings.training);

  // Session: one row per second from the 4 Hz stats (smoothed area, delta, zone).
  useEffect(() => {
    if (!recorder.running || !vision) return;
    recorder.add(performance.now(), {
      areaPx: vision.smoothedPx,
      metersPerPixel: vision.metersPerPixel,
      delta: vision.training.delta?.delta ?? null,
      zone: vision.training.zone,
      onBreak: vision.training.onBreak,
      kind: vision.training.kind,
      shape: vision.training.shape,
    });
  }, [recorder, vision]);
  const startSession = () => {
    sessionIdRef.current = `ses-${Date.now().toString(36)}`;
    recorder.start(performance.now(), Date.now(), activeTarget?.id ?? null, activeTarget?.name ?? null);
    training.resetHold();
    setSessionRunning(true);
  };
  // Autosave: a closed lid, a crash or a reload mid-ride keeps all but the last half minute.
  useEffect(() => {
    if (!sessionRunning) return;
    const timer = window.setInterval(() => {
      const id = sessionIdRef.current;
      const snap = id ? recorder.snapshot(performance.now(), id) : null;
      if (snap) queueSessionWrite(() => saveSession(snap)).catch(failed('autosave the session'));
    }, SESSION_AUTOSAVE_MS);
    return () => window.clearInterval(timer);
  }, [sessionRunning, recorder, failed, queueSessionWrite]);
  const stopSession = () => {
    const record = recorder.stop(performance.now(), sessionIdRef.current ?? `ses-${Date.now().toString(36)}`);
    sessionIdRef.current = null;
    setSessionRunning(false);
    if (!record) return;
    setSummary(record);
    queueSessionWrite(() => saveSession(record))
      .then(reloadSessions)
      .catch(failed('save the session'));
  };

  const backup = () => {
    buildBackup(positions, sessions, settingsRef.current)
      .then((text) => {
        downloadFile(`aerocam-backup-${new Date().toISOString().slice(0, 10)}.json`, text, 'application/json');
        setNotice({ text: `Backup saved: ${positions.length} positions, ${sessions.length} sessions.`, tone: 'good' });
      })
      .catch(failed('make the backup'));
  };
  const restore = (file: File) => {
    if (file.size > MAX_BACKUP_BYTES) {
      setNotice({ text: 'That file is too big to be an AeroCam backup.', tone: 'bad' });
      return;
    }
    file
      .text()
      .then(async (text) => {
        const contents = parseBackup(text);
        if ('error' in contents) {
          setNotice({ text: contents.error, tone: 'bad' });
          return;
        }
        await restoreBackup(contents);
        // Settings come along, but this computer's camera choice stays.
        if (contents.settings) updateSettings({ ...contents.settings, cameraDeviceId: settingsRef.current.cameraDeviceId });
        await Promise.all([reloadPositions(), reloadSessions()]);
        const skipped = contents.skipped > 0 ? ` (${contents.skipped} damaged records left out)` : '';
        setNotice({ text: `Restored ${contents.positions.length} positions and ${contents.sessions.length} sessions${skipped}.`, tone: 'good' });
      })
      .catch(failed('restore the backup'));
  };
  const backgroundReady = vision?.background.status === 'ready' && vision.tuning.phase !== 'checking-empty';
  useEffect(() => {
    if (!demo || !backgroundReady || demoPose !== 'away') return;
    const t = window.setTimeout(() => setDemoPose('aero'), DEMO_MOUNT_DELAY_MS);
    return () => window.clearTimeout(t);
  }, [demo, backgroundReady]); // eslint-disable-line react-hooks/exhaustive-deps
  const recordingNow = trainingReading?.recorder.status === 'recording';
  // No gesture while counting down, recording, capturing the background or calibrating.
  const busy =
    targetCountdown !== null ||
    recordingNow ||
    countdown !== null ||
    vision?.background.status !== 'ready' ||
    ruler !== null ||
    pendingTarget !== null;
  busyRef.current = busy;
  const gesture = vision?.gesture ?? null;

  const cameraOptions = [...cameras, { deviceId: DEMO_CAMERA_ID, label: DEMO_CAMERA_LABEL }];
  const activeLabel = cameraOptions.find((c) => c.deviceId === cameraId)?.label ?? '';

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
            <Icon name="gear" /> Settings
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
              references={references}
              useMarker={settings.calibration.useMarker}
              training={training}
              fillOpacity={settings.training.fillOpacity}
              showWhy={settings.training.showWhy}
              showTargetOutline={settings.training.showTargetOutline}
              zoneBasis={settings.training.zoneBasis}
              onRecorded={onRecorded}
              handDetector={handDetector}
              gestureArmed={!busy}
              onGesture={onGesture}
            />
          )}
          {activeTarget && vision && (
            <TrainingHud
              reading={vision.training}
              strip={vision.strip}
              targetName={activeTarget.name}
              metersPerPixel={vision.metersPerPixel}
              depth={depthFactor(cal.cameraToBarsCm, cal.bodyBehindBarsCm)}
              detectionChanged={activeTarget.detection ? detectionDiffers(activeTarget.detection, settings.segmentation) : false}
            />
          )}
          {gesture?.status === 'holding' && (
            <div className="countdown gesture-hold">
              <span className="countdown-number countdown-icon">
                <Icon name="hand" size={44} />
                <Icon name="hand" size={44} className="flip" />
              </span>
              <span>Hold your hands up… {Math.round(gesture.progress * 100)}%</span>
            </div>
          )}
          {targetCountdown !== null && (
            <div className="countdown" aria-live="assertive">
              <span className="countdown-number">{targetCountdown}</span>
              <span>Get into your best aero position and keep pedaling</span>
            </div>
          )}
          {vision?.training.recorder.status === 'recording' && (
            <div className="countdown">
              <span>Recording target — hold it… {Math.round(vision.training.recorder.progress * 100)}%</span>
            </div>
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
              <span>{REFERENCE_HELP.ruler.measure}</span>
            </div>
          )}
          {ruler?.step === 'picking' && (
            <div className="countdown countdown-wide">
              <span>
                {REFERENCE_LABELS[ruler.kind]} — {ruler.points.length === 0 ? 'click the first end' : 'now the other end'}. {REFERENCE_HELP[ruler.kind].click}
              </span>
            </div>
          )}
          {status === 'starting' && <div className="stage-message">Starting camera…</div>}
          {problem && (
            <CameraProblemView problem={problem} onRetry={retry} onUseDemo={() => updateSettings({ cameraDeviceId: DEMO_CAMERA_ID })} />
          )}
          {demo && (
            <DemoControls
              pose={demoPose}
              onPose={setDemoPose}
              onShowHands={settings.training.gestureStart ? onGesture : null}
            />
          )}
        </div>
        <MainPanel
          vision={vision}
          target={
            <TargetSection
              positions={positions}
              activeId={activeTarget?.id ?? null}
              recorder={vision?.training.recorder ?? { status: 'idle' }}
              countdown={targetCountdown}
              pending={pendingTarget}
              mirror={settings.mirror}
              defaultNames={defaultNames}
              yellowLimit={settings.training.yellowAbovePct / 100}
              handsFree={settings.training.gestureStart && handStatus === 'ready'}
              onRecord={startTargetRecording}
              onCancelRecord={cancelTargetRecording}
              onSave={saveTarget}
              onDiscard={() => setPendingTarget(null)}
              onSelect={(id) => updateSettings({ activeTargetId: id })}
              onDelete={removePosition}
              onCompare={() => setCompareOpen(true)}
              onResetHold={() => training.resetHold()}
              onBreak={vision?.training.onBreak ?? false}
              onToggleBreak={() => training.setBreak(!training.isOnBreak)}
            />
          }
          session={
            <SessionSection
              running={sessionRunning}
              elapsedS={recorder.elapsedS(performance.now())}
              hasTarget={activeTarget !== null}
              sessionCount={sessions.length}
              onStart={startSession}
              onStop={stopSession}
              onHistory={() => setHistoryOpen(true)}
            />
          }
          countdown={countdown}
          autoTune={settings.segmentation.autoTune}
          personMaskAvailable={settings.segmentation.usePersonMask && segmenterStatus === 'ready'}
          hasRoi={settings.roi !== null}
          roiEditing={roiEditing}
          onCaptureBackground={startBackgroundCountdown}
          onRetune={returnToAuto}
          onToggleRoiEditing={() => setRoiEditing((on) => !on)}
          onClearRoi={() => updateSettings({ roi: null })}
          ruler={ruler}
          available={{ bar: knownLengthM.bar !== null, wheel: knownLengthM.wheel !== null, gap: knownLengthM.gap !== null, ruler: true }}
          references={references}
          onStartReference={startReference}
          onCancelRuler={() => setRuler(null)}
          onRulerLength={setRulerLength}
          onRemoveReference={(i) => setReferences(references.filter((_, j) => j !== i))}
          onRecalibrate={() => {
            setReferences([]);
            if (cal.keepBetweenSessions) updateSettings({ calibration: { ...cal, saved: [] } });
            setCalibrationEpoch((n) => n + 1);
          }}
        />
        {summary && <SessionSummary session={summary} onClose={() => setSummary(null)} />}
        {historyOpen && !summary && (
          <SessionHistory
            sessions={sessions}
            onOpen={setSummary}
            onDelete={(id) => {
              deleteSession(id).then(reloadSessions).catch(failed('delete the session'));
            }}
            onClose={() => setHistoryOpen(false)}
          />
        )}
        {compareOpen && <CompareView positions={positions.filter((p) => p.kind === 'aero')} mirror={settings.mirror} onClose={() => setCompareOpen(false)} />}
        {settingsOpen && (
          <SettingsDrawer
            settings={settings}
            onChange={updateSettings}
            cameras={cameraOptions}
            cameraId={cameraId}
            onRescan={retry}
            stats={status === 'live' ? stats : null}
            cameraLabel={activeLabel}
            wakeLockActive={wakeLockActive}
            segmenterStatus={segmenterStatus}
            handStatus={gestureStart ? handStatus : null}
            onBackToAuto={returnToAuto}
            onPrintMarker={() => openMarkerPrintPage(settings.markerSizeCm)}
            onClose={() => setSettingsOpen(false)}
            persist={persist}
            positionCount={positions.length}
            sessionCount={sessions.length}
            onBackup={backup}
            onRestore={restore}
          />
        )}
        {notice && (
          <div className={`toast panel tone-${notice.tone}`} role={notice.tone === 'bad' ? 'alert' : 'status'}>
            <Icon name={notice.tone === 'bad' ? 'warning' : 'check'} />
            <span>{notice.text}</span>
            <button className="btn btn-icon" onClick={() => setNotice(null)} aria-label="Dismiss">
              <Icon name="close" />
            </button>
          </div>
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
