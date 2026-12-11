import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listCameras, pickDefaultCamera, type CameraDevice } from '../camera/devices';
import { ScreenWakeLock } from '../camera/wakeLock';
import { DEMO_CAMERA_ID, DEMO_CAMERA_LABEL, type DemoPose } from '../camera/demoCamera';
import { cameraForStart, type StartChoice } from './startChoice';
import { markerPrintPage } from '../calibration/markerPrint';
import { depthFactor, REFERENCE_HELP, REFERENCE_LABELS, wheelDiameterMm, type Reference, type ReferenceKind } from '../calibration/combine';
import { TARGET_RECORD_MS, type RecordedTarget } from '../metrics/targetRecorder';
import { TrainingController } from '../metrics/training';
import { analyzeSession, SessionRecorder, STOP_TRIM_S, type SessionRecord } from '../metrics/session';
import { deleteSession, downloadFile, listSessions, saveSession } from '../storage/sessions';
import { buildBackup, MAX_BACKUP_BYTES, parseBackup, restoreBackup } from '../storage/backup';
import { ensurePersistentStorage, type PersistState } from '../storage/persist';
import { backToAuto, MASK_VIEWS, withTuning, zoneThresholds, type MaskView } from '../settings/settings';
import type { PositionKind } from '../metrics/positionKind';
import { deletePosition, detectionDiffers, listPositions, positionFromRecording, savePosition, type SavedPosition } from '../storage/positions';
import type { UV } from '../vision/roi';
import { Icon } from './components/Icon';
import { CoachCard } from './components/CoachCard';
import { FocusOverlay, type Focus } from './components/FocusOverlay';
import { Sheet } from './components/Sheet';
import { useSecondsWhile } from './useSecondsWhile';
import { guideStep, shownStep, stepBack, stepForward, type GuideAction, type GuideInput, type GuideStepId } from './guideFlow';
import { usePresence } from './usePresence';
import { CameraProblemView } from './components/CameraProblemView';
import { DemoControls } from './components/DemoControls';
import { CameraStage, type StageStats } from './components/CameraStage';
import { MainPanel, type RulerStep } from './components/MainPanel';
import { SettingsDrawer, type SegmenterStatus } from './components/SettingsDrawer';
import { CompareView } from './components/CompareView';
import { TargetSection, type PendingTarget } from './components/TargetSection';
import { TrainingHud } from './components/TrainingHud';
import { findPreviousSession } from '../metrics/sessionVerdict';
import { SessionHistory, SessionSection, SessionSummary } from './components/SessionViews';
import { useCues } from './useCues';
import { useCamera } from './useCamera';
import { useSettings } from './useSettings';
import { PersonSegmenter } from '../vision/personSegmenter';
import { HandDetector } from '../vision/handDetector';
import { GESTURE_HOLD_MS, type HandCommand } from '../vision/handGestures';
import { doneBeep, gestureBeep, goBeep, retryBeep, savedBeep, tickBeep } from './sounds';
import { handsFreeOutcome, HANDS_FREE_RETRY_TEXT, targetLockReason } from './targetGuards';
import { VisionPipeline } from '../vision/pipeline';
import { widgetView } from './widgetView';
import { roiBigEnough } from '../vision/roi';
import { useWidgetRelay } from './useWidgetRelay';

/** Hosted demo build: start with the demo rider when no camera was chosen. */
const DEMO_BUILD = import.meta.env.VITE_DEMO === '1';
/** Demo rider gets back on the bike this long after the background is captured. */
const DEMO_MOUNT_DELAY_MS = 2500;

/** Seconds to step out of frame before the clean plate is captured. */
const BACKGROUND_COUNTDOWN_S = 10;
/** Proposed base bar line when no marker is in view (share of the frame height). */
const DEFAULT_BAR_V = 0.55;
const APP_THEME = 'aero';
/** Longest exit transition of the coach card (styles.css). */
const COACH_EXIT_MS = 320;
const HAND_COMMAND_LABELS: Record<HandCommand, string> = {
  record: 'Record a target',
  'start-session': 'Start the ride',
};
/** Seconds to get the ruler into the rider's plane before the frame freezes. */
const RULER_COUNTDOWN_S = 5;
/** Seconds to get into the aero position before the target is recorded. */
const TARGET_COUNTDOWN_S = 5;
/** After the hands-up sign the rider is already on the bike: 3, 2, 1 is enough to settle into the tuck. */
const HANDS_COUNTDOWN_S = 3;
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

export function App({ start = null }: { start?: StartChoice | null }) {
  const [settings, updateSettings] = useSettings();
  const [attempt, setAttempt] = useState(0);
  // Entered from the intro page: Start riding = the real camera, Try the demo rider = the demo scene.
  // Used for the first render only (so the wrong camera never opens), then saved like any other camera choice.
  const [startCamera, setStartCamera] = useState(() => (start === null ? undefined : cameraForStart(start, settings.cameraDeviceId, DEMO_CAMERA_ID)));
  useEffect(() => {
    if (startCamera === undefined) return;
    updateSettings({ cameraDeviceId: startCamera });
    setStartCamera(undefined);
  }, [startCamera, updateSettings]);
  const cameraId = (startCamera !== undefined ? startCamera : settings.cameraDeviceId) ?? (DEMO_BUILD ? DEMO_CAMERA_ID : null);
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
  /** Which sheet slides over the camera: positions and setup, or settings (one at a time). */
  const [sheet, setSheet] = useState<'positions' | 'settings' | null>(null);
  const settingsOpen = sheet === 'settings';
  const setSettingsOpen = (open: boolean) => setSheet(open ? 'settings' : null);
  /** Base bar line for this session: confirmed by the rider, null = follow the marker's top edge. */
  const [barLineV, setBarLineV] = useState<number | null>(null);
  const [barConfirmed, setBarConfirmed] = useState(false);
  /** Where the line sits while the rider checks it (null = not moved yet). */
  const [barDraftV, setBarDraftV] = useState<number | null>(null);
  const [calibrationSkipped, setCalibrationSkipped] = useState(false);
  /** A setup step the rider went back to with the coach card's Back (null = the current step). */
  const [revisit, setRevisit] = useState<GuideStepId | null>(null);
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
  const sessionRunningRef = useRef(false);
  sessionRunningRef.current = sessionRunning;
  // Riding, minimal view (key H, like Rouvy's Hide interface): only the fill, Position % and the cue.
  const [minimalHud, setMinimalHud] = useState(false);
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
    document.documentElement.dataset.aeroTheme = APP_THEME;
  }, []);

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
  useEffect(() => training.setShowLimits(settings.training.showLimitLines), [training, settings.training.showLimitLines]);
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
    // A new target mid-ride would swap the reference and reset the clocks (§7n).
    if (sessionRunningRef.current) return;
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
          // Never mid-ride: that would swap the reference the running session is judged against.
          if (kind === 'aero' && !sessionRunningRef.current) updateSettings({ activeTargetId: position.id });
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
      // Hands-free: no click needed on the bike — save right away under the next default name,
      // unless it moved too much (the Save form would warn): then keep the old target and ask again.
      handsFreeRecording.current = false;
      if (handsFreeOutcome(rec.steadiness, settingsRef.current.training.yellowAbovePct / 100) === 'retry') {
        window.setTimeout(retryBeep, 600);
        setNotice({ text: HANDS_FREE_RETRY_TEXT, tone: 'bad' });
        return;
      }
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

  // A hand-held ruler's length is typed in the Positions sheet: bring it back for that.
  const rulerNeedsLength = ruler?.step === 'length';
  useEffect(() => {
    if (rulerNeedsLength) setSheet('positions');
  }, [rulerNeedsLength]);

  // A recorded target waits for a name in the Positions sheet: bring it in.
  useEffect(() => {
    if (pendingTarget) setSheet('positions');
  }, [pendingTarget]);

  const busyRef = useRef(false);
  const recordByHand = useCallback(() => {
    if (busyRef.current) return;
    gestureBeep();
    setPendingTarget(null);
    handsFreeRecording.current = true;
    setTargetCountdown((c) => c ?? HANDS_COUNTDOWN_S);
  }, []);
  const removePosition = (id: string) => {
    if (sessionRunning && id === activeTargetId) return;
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
    // A new empty room may mean a moved camera: check the base bar line again.
    setBarConfirmed(false);
    setBarLineV(null);
    setBarDraftV(null);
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
    pads: cal.padsWidthCm === null ? null : cal.padsWidthCm / 100,
    wheel: tyreMm === null ? null : tyreMm / 1000,
    gap: cal.extensionGapCm === null ? null : cal.extensionGapCm / 100,
    ruler: null,
  };

  /** Depth of each ruler relative to the base bar (marker taped there): nearer rulers look bigger. */
  const referenceAheadM: Record<ReferenceKind, number> = {
    bar: 0,
    pads: -(cal.padsBehindCm ?? 0) / 100,
    gap: (cal.tipsAheadCm ?? 0) / 100,
    wheel: 0,
    ruler: 0,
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
    // Clicking needs the whole frame: the sheet steps aside.
    setSheet(null);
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
      else if (key === 'b' && !sessionRunningRef.current) startBackgroundCountdown();
      else if (key === 'r') setRoiEditing((on) => !on);
      else if (key === 'v') updateSettings({ maskView: nextMaskView(s.maskView) });
      else if (key === 'h') setMinimalHud((on) => !on);
      else if (key === 't' && !sessionRunningRef.current) startTargetRecording();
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
  // Floating widget: the ride numbers in a small always-on-top window while another app is in front.
  const miniView = widgetView(sessionRunning, trainingReading?.hold ?? null, trainingReading?.zone ?? null);
  // The same numbers for the native Mac mini window, which stays on top of full-screen apps.
  useWidgetRelay(miniView, {
    target: activeTarget?.name ?? null,
    zone: trainingReading?.zone ?? null,
    delta: trainingReading?.delta ?? null,
    wholeDelta: trainingReading?.wholeDelta ?? null,
    kind: trainingReading?.kind ?? null,
    onBreak: trainingReading?.onBreak ?? null,
    recording: trainingReading?.recorder ?? null,
    camera: vision ? [vision.processingWidth, vision.processingHeight] : null,
    targetCamera: activeTarget ? [activeTarget.cameraWidth, activeTarget.cameraHeight] : null,
    scale: vision?.metersPerPixel ?? null,
  });
  // Cues only while a session runs: never while setting up or recording targets.
  useCues(
    sessionRunning && trainingReading && trainingReading.zone !== null ? trainingReading.hold.outOfGreenMs : null,
    settings.training,
  );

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
    setRevisit(null);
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
  // Stop is pressed off the bike: the last seconds (climbing off, walking over) are left out.
  const stopSession = () => {
    const id = sessionIdRef.current ?? `ses-${Date.now().toString(36)}`;
    const record = recorder.stop(performance.now(), id, STOP_TRIM_S);
    sessionIdRef.current = null;
    setSessionRunning(false);
    if (!record) return;
    if (record.rows.length === 0) {
      // Nothing was riding: no summary, and the autosave under this id goes too.
      setNotice({ text: 'Nothing to save — you were not in view', tone: 'bad' });
      queueSessionWrite(() => deleteSession(id))
        .then(reloadSessions)
        .catch(failed('remove the empty session'));
      return;
    }
    setSummary(record);
    queueSessionWrite(() => saveSession(record))
      .then(reloadSessions)
      .catch(failed('save the session'));
  };
  const previousSession = useMemo(() => (summary ? findPreviousSession(sessions, summary) : null), [summary, sessions]);
  // The summary's reference point: the best In position share of every other ride.
  const bestInPosition = useMemo(() => {
    if (!summary) return null;
    let best: number | null = null;
    for (const s of sessions) {
      if (s.id === summary.id) continue;
      const a = analyzeSession(s.rows);
      if (a.activeS > 0 && (best === null || a.inPosition > best)) best = a.inPosition;
    }
    return best;
  }, [summary, sessions]);
  const closeSummary = useCallback(() => setSummary(null), []);
  // Hand signs from the bike, setup only: open hands record a target, thumb up starts the ride (clocks reset).
  // During a ride the detector is not even run (gestureArmed), and nothing here acts either.
  const onHandCommand = (command: HandCommand) => {
    if (sessionRunning || busyRef.current) return;
    if (command === 'record') recordByHand();
    else if (command === 'start-session') {
      goBeep();
      startSession();
    }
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
        const plan = await restoreBackup(contents);
        // Settings come along, but this computer's camera choice stays.
        if (contents.settings) updateSettings({ ...contents.settings, cameraDeviceId: settingsRef.current.cameraDeviceId });
        await Promise.all([reloadPositions(), reloadSessions()]);
        const skipped = contents.skipped > 0 ? ` (${contents.skipped} damaged records left out)` : '';
        const kept = plan.keptNewer > 0 ? ` Kept ${plan.keptNewer} newer records already here.` : '';
        setNotice({ text: `Restored ${plan.positions.length} positions and ${plan.sessions.length} sessions${skipped}.${kept}`, tone: 'good' });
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
  // A running ride is never changed by what the camera sees: no hand signs at all.
  const gestureArmed = !busy && !sessionRunning;
  const gesture = vision?.gesture ?? null;

  const cameraOptions = [...cameras, { deviceId: DEMO_CAMERA_ID, label: DEMO_CAMERA_LABEL }];
  const activeLabel = cameraOptions.find((c) => c.deviceId === cameraId)?.label ?? '';

  // The guide on the camera: one step, one instruction, one button.
  const backgroundPhase =
    countdown !== null
      ? 'countdown'
      : vision?.background.status === 'capturing' || vision?.tuning.phase === 'checking-empty'
        ? 'capturing'
        : vision?.background.status === 'ready'
          ? 'ready'
          : 'none';
  const tuningPhase = vision?.tuning.phase ?? 'idle';
  // The rider chose to go on with the empty-scene settings (already applied) instead of waiting to be tuned.
  const [tuningSkipped, setTuningSkipped] = useState(false);
  useEffect(() => {
    if (backgroundPhase !== 'ready') setTuningSkipped(false);
  }, [backgroundPhase]);
  const hasBikeRuler = knownLengthM.bar !== null || knownLengthM.pads !== null || knownLengthM.wheel !== null || knownLengthM.gap !== null;
  const guideMounted = tuningPhase === 'tuned' || (tuningPhase === 'idle' && backgroundPhase === 'ready') || tuningSkipped;
  const guideLive = status === 'live' && vision !== null && backgroundPhase === 'ready' && barConfirmed;
  const waitingSeconds = useSecondsWhile(guideLive && !guideMounted && tuningPhase === 'waiting-for-rider');
  const markerSeen = vision?.marker.status === 'locked';
  const markerSearchSeconds = useSecondsWhile(
    guideLive && guideMounted && vision?.metersPerPixel === null && !calibrationSkipped && settings.calibration.useMarker && !markerSeen,
  );
  const guideInput: GuideInput | null =
    status === 'live' && vision
      ? {
          background: backgroundPhase,
          barConfirmed,
          mounted: guideMounted,
          tuningProgress: tuningPhase === 'tuning' ? vision.tuning.progress : null,
          calibrated: vision.metersPerPixel !== null,
          calibrationSkipped,
          mmPerPixel: vision.metersPerPixel === null ? null : vision.metersPerPixel * 1000,
          markerSeen,
          useMarker: settings.calibration.useMarker,
          hasBikeRuler,
          waitingSeconds,
          markerSearchSeconds,
          targetName: activeTarget?.name ?? null,
          recording: targetCountdown !== null || recordingNow,
          sessionRunning,
          handSigns: gestureStart && handStatus === 'ready',
        }
      : null;
  const currentGuide = guideInput ? guideStep(guideInput) : null;
  const guide = guideInput ? shownStep(currentGuide, revisit, guideInput) : null;
  const markerTopV = vision?.markerTopV ?? null;
  const barEditing = guide?.step === 'bar';
  const barShownV = barDraftV ?? markerTopV ?? DEFAULT_BAR_V;
  const confirmBar = () => {
    // Untouched while the marker is in view: keep following the marker live.
    setBarLineV(barDraftV === null && markerTopV !== null ? null : barShownV);
    setBarConfirmed(true);
    setBarDraftV(null);
  };
  const recalibrate = () => {
    setReferences([]);
    if (cal.keepBetweenSessions) updateSettings({ calibration: { ...cal, saved: [] } });
    setCalibrationEpoch((n) => n + 1);
  };
  const onGuideAction = (action: GuideAction) => {
    // Redoing a step hands the guide back to the app's state, which walks on from there.
    setRevisit(null);
    if (action === 'capture') startBackgroundCountdown();
    else if (action === 'confirm-bar') confirmBar();
    else if (action === 'skip-calibration') setCalibrationSkipped(true);
    else if (action === 'skip-tuning') setTuningSkipped(true);
    else if (action === 'record') startTargetRecording();
    else if (action === 'start-session') startSession();
    else if (action === 'retune') {
      setTuningSkipped(false);
      returnToAuto();
    }
    else if (action === 'recalibrate') {
      setCalibrationSkipped(false);
      recalibrate();
    }
  };
  const goToStep = (id: GuideStepId | null) => {
    setRevisit(id);
    // Back on the base bar check starts from the line in use, not from the marker.
    if (id === 'bar') setBarDraftV(barLineV);
  };
  const guideBack = guide ? stepBack(guide) : null;
  const onGuideBack = guideBack === null ? null : () => goToStep(guideBack);
  const onGuideNext = guide?.revisit && revisit !== null && currentGuide ? () => goToStep(stepForward(revisit, currentGuide)) : null;
  // The one thing to watch in the middle of the camera, if any.
  const targetRec = vision?.training.recorder;
  const focus: Focus | null =
    countdown !== null
      ? { kind: 'count', n: countdown, caption: 'Step out of view' }
      : targetCountdown !== null
        ? { kind: 'count', n: targetCountdown, caption: 'Into your best aero position' }
        : targetRec?.status === 'recording'
          ? { kind: 'ring', progress: targetRec.progress, label: `${Math.ceil((1 - targetRec.progress) * TARGET_RECORD_MS / 1000)}`, caption: 'Hold it — keep pedaling', tone: 'rec' }
          : gesture?.status === 'holding'
            ? {
                kind: 'ring',
                progress: gesture.progress,
                icon: 'hand',
                label: HAND_COMMAND_LABELS[gesture.command],
                caption: `Hold ${Math.max(1, Math.ceil(((1 - gesture.progress) * GESTURE_HOLD_MS) / 1000))} s`,
              }
            : null;
  // One voice at a time: the card steps aside for a countdown or a ring, and for an open sheet.
  const coach = usePresence(guide !== null && sheet === null && focus === null, COACH_EXIT_MS);
  const lastGuide = useRef(guide);
  if (guide) lastGuide.current = guide;
  const shownGuide = guide ?? lastGuide.current;

  return (
    <div className="app">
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
                if (roiBigEnough(roi)) updateSettings({ roi });
                else setNotice({ text: 'That area is too small for you and the bike, so it was not used. Draw a box around both.', tone: 'bad' });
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
              referenceAheadM={referenceAheadM}
              measuredCameraToBarsM={cal.cameraToBarsCm === null ? null : cal.cameraToBarsCm / 100}
              tipsAheadM={cal.tipsAheadCm === null ? null : cal.tipsAheadCm / 100}
              focalPerWidth={cal.focalPerWidth}
              onLensLearned={(focalPerWidth) => updateSettings({ calibration: { ...settingsRef.current.calibration, focalPerWidth } })}
              useMarker={settings.calibration.useMarker}
              training={training}
              fillOpacity={settings.training.fillOpacity}
              showWhy={settings.training.showWhy}
              showTargetOutline={settings.training.showTargetOutline}
              showLimitLines={settings.training.showLimitLines}
              zoneBasis={settings.training.zoneBasis}
              onRecorded={onRecorded}
              handDetector={handDetector}
              gestureArmed={gestureArmed}
              onGesture={onHandCommand}
              barLineV={barLineV}
              barEdit={barEditing ? { v: barShownV, onChange: setBarDraftV } : null}
            />
          )}
          {activeTarget && vision && (
            <TrainingHud
              reading={vision.training}
              strip={vision.strip}
              targetName={activeTarget.name}
              metersPerPixel={vision.metersPerPixel}
              depth={depthFactor(Math.round(vision.distance.meters * 100), cal.bodyBehindBarsCm)}
              detectionChanged={
                activeTarget.maskWidth !== vision.processingWidth ||
                (activeTarget.detection ? detectionDiffers(activeTarget.detection, settings.segmentation) : false)
              }
              quiet={guide !== null || focus !== null}
              riding={sessionRunning}
              limits={{ yellowAbove: settings.training.yellowAbovePct / 100, redAbove: settings.training.redAbovePct / 100 }}
              elapsedS={sessionRunning ? recorder.elapsedS(performance.now()) : 0}
              minimal={minimalHud}
            />
          )}
          {!activeTarget && (
            <div className="brand-mark" aria-hidden>
              <span className="brand-dot" />
              AeroCam
            </div>
          )}
          <nav className="dock" aria-label="App">
            {sessionRunning && (
              <button className="dock-btn dock-stop" onClick={stopSession} title={`Stop the ride (the last ${STOP_TRIM_S} s are left out)`}>
                <Icon name="stop" size={16} />
                <span>Stop</span>
              </button>
            )}
            {sessionRunning && (
              <button
                className={`dock-btn${minimalHud ? ' on' : ''}`}
                aria-pressed={minimalHud}
                onClick={() => setMinimalHud((on) => !on)}
                title="Minimal view: only the fill, Position % and the cue (H)"
              >
                <Icon name="layers" size={18} />
                <span className="visually-hidden">Minimal view</span>
              </button>
            )}
            <button
              className="dock-btn"
              onClick={() => {
                // Opens the AeroCam Mini Mac app (tools/mini), which stays on top of full-screen apps.
                window.location.href = 'aerocam-mini://open';
              }}
              title="Mini window: your numbers in a small Mac window that stays on top of full-screen Netflix, YouTube and Rouvy"
            >
              <Icon name="popout" size={18} />
              <span>Mini window</span>
            </button>
            <button
              className={`dock-btn${sheet === 'positions' ? ' on' : ''}`}
              aria-pressed={sheet === 'positions'}
              onClick={() => setSheet((s) => (s === 'positions' ? null : 'positions'))}
              title="Positions, sessions and setup"
            >
              <Icon name="target" size={18} />
              <span>Positions</span>
            </button>
            {document.fullscreenEnabled && (
              <button className={`dock-btn${isFullscreen ? ' on' : ''}`} aria-pressed={isFullscreen} onClick={toggleFullscreen} title="Full screen (F)">
                <Icon name={isFullscreen ? 'shrink' : 'expand'} size={18} />
                <span className="visually-hidden">Full screen</span>
              </button>
            )}
            <button
              className={`dock-btn${settingsOpen ? ' on' : ''}`}
              aria-pressed={settingsOpen}
              onClick={() => setSheet((s) => (s === 'settings' ? null : 'settings'))}
              title="Settings"
            >
              <Icon name="gear" size={18} />
              <span className="visually-hidden">Settings</span>
            </button>
          </nav>
          {focus && <FocusOverlay focus={focus} />}
          {coach.mounted && shownGuide && (
            <CoachCard
              view={shownGuide}
              closing={coach.closing}
              onAction={onGuideAction}
              onBack={onGuideBack}
              onNext={onGuideNext}
              position={settings.coachPosition}
              onMove={(coachPosition) => updateSettings({ coachPosition })}
              secondary={
                shownGuide.step === 'bar' && barDraftV !== null && markerTopV !== null
                  ? { label: 'Back to the marker', onClick: () => setBarDraftV(null) }
                  : shownGuide.secondary
                    ? { label: shownGuide.secondary.label, onClick: () => onGuideAction(shownGuide.secondary!.action) }
                    : null
              }
            />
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
              onShowHands={settings.training.gestureStart ? recordByHand : null}
            />
          )}
        </div>
        <Sheet open={sheet === 'positions'} title="Positions" onClose={() => setSheet(null)}>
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
                  lockedReason={targetLockReason(sessionRunning)}
                  onRecord={startTargetRecording}
                  onCancelRecord={cancelTargetRecording}
                  onSave={saveTarget}
                  onDiscard={() => setPendingTarget(null)}
                  onSelect={(id) => {
                    if (!sessionRunning) updateSettings({ activeTargetId: id });
                  }}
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
              available={{ bar: knownLengthM.bar !== null, pads: knownLengthM.pads !== null, wheel: knownLengthM.wheel !== null, gap: knownLengthM.gap !== null, ruler: true }}
              references={references}
              onStartReference={startReference}
              onCancelRuler={() => setRuler(null)}
              onRulerLength={setRulerLength}
              onRemoveReference={(i) => setReferences(references.filter((_, j) => j !== i))}
              onRecalibrate={recalibrate}
            />
        </Sheet>
        <Sheet open={sheet === 'settings'} title="Settings" onClose={() => setSheet(null)}>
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
        </Sheet>
        {summary && <SessionSummary session={summary} previous={previousSession} best={bestInPosition} onClose={closeSummary} />}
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

