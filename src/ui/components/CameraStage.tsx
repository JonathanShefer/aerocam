import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { FpsMeter } from '../../camera/fpsMeter';
import { watchVideoFrames } from '../../camera/videoFrames';
import { MarkerTracker, type MarkerReading } from '../../calibration/markerTracker';
import { combineScales, referenceSource, type CombinedScale, type Reference, type ScaleSource } from '../../calibration/combine';
import { cameraDistance, focalFromDistance, type CameraDistance } from '../../calibration/distance';

/** The distance and where it came from (a tape measure counts too). */
export type CameraDistanceReading = { meters: number; source: CameraDistance['source'] | 'measured' };
import { toCameraPixels, frameCoverage } from '../../metrics/area';
import { AreaTracker, type AreaPoint } from '../../metrics/areaTracker';
import type { StripCell } from '../../metrics/holdTracker';
import type { RecordedTarget } from '../../metrics/targetRecorder';
import type { TrainingController, TrainingReading } from '../../metrics/training';
import type { HandDetector } from '../../vision/handDetector';
import { GestureTrigger, type GestureState, type HandCommand } from '../../vision/handGestures';
import { BarLineHandle } from './BarLineHandle';
import type { MaskView } from '../../settings/settings';
import type { TuningState } from '../../vision/autoTune';
import type { BackgroundState, PipelineParams, VisionPipeline } from '../../vision/pipeline';
import { isUsableRoi, pointerToVideoUV, rectFromPoints, roiToPixels, type NormalizedRect, type UV } from '../../vision/roi';
import { computeFramingGuide } from '../guides/framingGuide';
import { drawFramingGuide } from '../guides/drawFramingGuide';
import { paintMasks, rgba } from '../maskPainter';
import { FillColor, liveCell } from '../zoneColor';
import { drawCalibrationOverlay } from '../calibrationOverlay';

export interface VisionStats {
  /** Silhouette area in camera pixels (full resolution), this frame. */
  silhouettePx: number;
  /** Rolling median of silhouettePx. */
  smoothedPx: number;
  /** Share of the ROI-free frame the silhouette covers (0..1). */
  coverage: number;
  processingFps: number;
  /** Smoothed processing time per frame. */
  processingMs: number;
  processingWidth: number;
  processingHeight: number;
  exposureShift: number;
  personMaskActive: boolean;
  background: BackgroundState;
  tuning: TuningState;
  marker: Omit<MarkerReading, 'corners'>;
  /** Recent samples for the live chart. */
  history: readonly AreaPoint[];
  /** Scale used this frame (all enabled sources combined), m per camera px. */
  metersPerPixel: number | null;
  calibration: CombinedScale | null;
  training: TrainingReading;
  /** Zone per second, last 5 minutes. */
  strip: readonly StripCell[];
  /** Hand sign seen in the last check (null = none). */
  handSign: HandCommand | null;
  /** Top edge of the marker as a share of the frame height (null = not in view): the proposed bar line. */
  markerTopV: number | null;
  /** Camera lens to the base bar, and how it was found. */
  distance: CameraDistanceReading;
  gesture: GestureState;
}

export interface StageStats {
  fps: number;
  width: number;
  height: number;
  vision: VisionStats | null;
}

interface Props {
  stream: MediaStream;
  mirror: boolean;
  showGuides: boolean;
  pipeline: VisionPipeline;
  params: PipelineParams;
  roi: NormalizedRect | null;
  showMask: boolean;
  maskView: MaskView;
  roiEditing: boolean;
  onRoiDrawn: (roi: NormalizedRect) => void;
  onStats: (stats: StageStats) => void;
  markerSizeCm: number;
  smoothingSeconds: number;
  /** Bumped to forget the marker scale (recalibrate). */
  calibrationEpoch: number;
  /** Show a frozen frame (ruler calibration). */
  frozen: boolean;
  /** Clicks on the stage pick ruler ends. */
  rulerPicking: boolean;
  rulerPoints: readonly UV[];
  onRulerPoint: (point: UV) => void;
  /** Clicked known lengths (bike parts, ruler), combined with the marker. */
  references: readonly Reference[];
  /** How far each kind of ruler sits in front of the base bar, m (negative = behind). */
  referenceAheadM: Readonly<Record<Reference['kind'], number>>;
  /** Camera lens to the base bar as measured by tape, m; null = work it out from the picture. */
  measuredCameraToBarsM: number | null;
  /** Extension tips ahead of the base bar, m (their raw scale against the bar gives the distance). */
  tipsAheadM: number | null;
  /** Learned lens (focal length / frame width); null = not learned yet. */
  focalPerWidth: number | null;
  /** The lens was worked out from tips + bar + marker: save it so the marker alone gives the distance next time. */
  onLensLearned: (focalPerWidth: number) => void;
  useMarker: boolean;
  training: TrainingController;
  fillOpacity: number;
  showWhy: boolean;
  showTargetOutline: boolean;
  showLimitLines: boolean;
  zoneBasis: 'upper' | 'whole';
  /** A target recording finished: its data plus a JPEG of the frame. */
  onRecorded: (rec: RecordedTarget, snapshot: Blob | null) => void;
  /** Hand detector; null while loading or when the gesture start is off. */
  handDetector: HandDetector | null;
  /** Look for hand signs now (off while a countdown or recording runs). */
  gestureArmed: boolean;
  /** A hand sign was held for its full time. */
  onGesture: (command: HandCommand) => void;
  /** Base bar line set by the rider (share of the frame height); null = the marker's top edge. */
  barLineV: number | null;
  /** While checking the base bar: the line is shown as a draggable handle. */
  barEdit: { v: number; onChange: (v: number) => void } | null;
}

/** Hands are checked this often (the recognizer costs ~10–20 ms, so not every frame). */
const GESTURE_INTERVAL_MS = 150;

/** JPEG of the current camera frame, 640 wide (raw orientation). */
function grabSnapshot(video: HTMLVideoElement): Promise<Blob | null> {
  const w = Math.min(640, video.videoWidth);
  const h = Math.round((w * video.videoHeight) / video.videoWidth);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx || w === 0) return Promise.resolve(null);
  ctx.drawImage(video, 0, 0, w, h);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
}

const STATS_INTERVAL_MS = 250;
const MS_SMOOTHING = 0.1;

export function CameraStage(props: Props) {
  const { stream, mirror, showGuides, pipeline, roiEditing, onRoiDrawn, frozen, training } = props;
  const videoRef = useRef<HTMLVideoElement>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement>(null);
  const guideCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const freezeCanvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [draftRoi, setDraftRoi] = useState<NormalizedRect | null>(null);
  const dragStart = useRef<UV | null>(null);
  const [markerTracker] = useState(() => new MarkerTracker(props.markerSizeCm / 100));
  const [areaTracker] = useState(() => new AreaTracker(props.smoothingSeconds * 1000));

  // Latest props for the per-frame loop, without restarting it.
  const live = useRef({ ...props, size, draftRoi });
  live.current = { ...props, size, draftRoi };

  useEffect(() => markerTracker.setMarkerSize(props.markerSizeCm / 100), [markerTracker, props.markerSizeCm]);
  useEffect(() => areaTracker.setSmoothing(props.smoothingSeconds * 1000), [areaTracker, props.smoothingSeconds]);
  // Recalibrate on request and whenever the frame size changes (scale no longer valid).
  useEffect(() => markerTracker.reset(), [markerTracker, props.calibrationEpoch, size.width, size.height]);

  // Attach stream and track the true frame size (it can change mid-stream).
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.srcObject = stream;
    void video.play().catch(() => undefined);
    const readSize = () => setSize({ width: video.videoWidth, height: video.videoHeight });
    video.addEventListener('loadedmetadata', readSize);
    video.addEventListener('resize', readSize);
    return () => {
      video.removeEventListener('loadedmetadata', readSize);
      video.removeEventListener('resize', readSize);
      video.srcObject = null;
    };
  }, [stream]);

  // Freeze: copy the current frame once, show it until unfrozen.
  useEffect(() => {
    const video = videoRef.current;
    const canvas = freezeCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!frozen || !video || !canvas || !ctx || video.videoWidth === 0) return;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    ctx.drawImage(video, 0, 0);
  }, [frozen]);

  // Per camera frame: count FPS, run the vision pipeline and the marker, paint the mask.
  useEffect(() => {
    const video = videoRef.current;
    const maskCanvas = maskCanvasRef.current;
    const maskCtx = maskCanvas?.getContext('2d');
    const overlay = overlayCanvasRef.current;
    const overlayCtx = overlay?.getContext('2d');
    if (!video || !maskCanvas || !maskCtx || !overlay || !overlayCtx) return;
    const cameraFps = new FpsMeter(1000);
    const processingFps = new FpsMeter(1000);
    let image: ImageData | null = null;
    let pixels: Uint32Array | null = null;
    let smoothedMs = 0;
    let latest: Omit<VisionStats, 'processingFps' | 'background' | 'tuning' | 'marker' | 'history' | 'training' | 'strip' | 'handSign' | 'gesture' | 'markerTopV' | 'distance'> | null =
      null;
    const fillColor = new FillColor();
    const gestureTrigger = new GestureTrigger();
    let lastGestureCheck = -Infinity;
    let handSign: HandCommand | null = null;
    let markerTopV: number | null = null;
    let distance: CameraDistanceReading = { meters: 2, source: 'default' };

    pipeline.onFrame = (frame, now) => {
      const p = live.current;
      if (!p.frozen) markerTracker.process(video, now);
      processingFps.addFrames(now);
      const markerNow = markerTracker.reading(now);

      // measure → smooth → classify
      const silhouettePx = toCameraPixels(frame.silhouettePx, frame.width, frame.height, frame.cameraWidth, frame.cameraHeight);
      const point = areaTracker.add(now, silhouettePx);
      const sources: ScaleSource[] = [];
      if (p.useMarker && markerNow.metersPerPixel !== null && markerNow.sidePx !== null) {
        // Four sides averaged and a 2 s median: at least as good as a ruler twice the side.
        sources.push({ id: 'marker', label: 'Marker', metersPerPixel: markerNow.metersPerPixel, lengthPx: 2 * markerNow.sidePx });
      }
      // How far the camera is: tips vs bar, else the marker and the lens, else 2 m (tape measure wins).
      const rawMpp = (kind: Reference['kind']) => {
        const ref = p.references.find((r) => r.kind === kind);
        return ref ? (referenceSource(ref, frame.cameraWidth, frame.cameraHeight, kind, { aheadM: 0, cameraToBarsM: 2 })?.metersPerPixel ?? null) : null;
      };
      const markerSideM = p.markerSizeCm / 100;
      distance =
        p.measuredCameraToBarsM !== null
          ? { meters: p.measuredCameraToBarsM, source: 'measured' }
          : cameraDistance({
              barMpp: rawMpp('bar'),
              tipsMpp: rawMpp('gap'),
              tipsAheadM: p.tipsAheadM,
              markerSidePx: markerNow.sidePx,
              markerSizeM: markerSideM,
              focalPerWidth: p.focalPerWidth,
              cameraWidth: frame.cameraWidth,
            });
      // Two planes and the marker in one picture: that is the lens. Saved when it moved over 2 %.
      if (distance.source === 'tips+bar' && markerNow.sidePx !== null && markerNow.status === 'locked') {
        const lens = focalFromDistance(markerNow.sidePx, markerSideM, distance.meters) / frame.cameraWidth;
        if (p.focalPerWidth === null || Math.abs(lens / p.focalPerWidth - 1) > 0.02) p.onLensLearned(lens);
      }
      p.references.forEach((ref, i) => {
        const s = referenceSource(ref, frame.cameraWidth, frame.cameraHeight, `ref-${i}`, {
          aheadM: p.referenceAheadM[ref.kind],
          cameraToBarsM: distance.meters,
        });
        if (s) sources.push(s);
      });
      const calibration = combineScales(sources);
      const metersPerPixel = calibration?.metersPerPixel ?? null;
      const corners = markerNow.corners;
      // A marker that falls off or gets hidden leaves the line where it last was.
      if (corners) markerTopV = Math.min(corners[0].y, corners[1].y, corners[2].y, corners[3].y) / frame.cameraHeight;
      // The rider's own line wins; otherwise the marker's top edge (taped at bar height).
      const lineV = p.barLineV ?? markerTopV;
      const markerSplit = lineV === null ? null : lineV * frame.height;
      const reading = training.update({
        t: now,
        areaPx: silhouettePx,
        smoothedPx: point.smoothPx,
        metersPerPixel,
        cameraWidth: frame.cameraWidth,
        cameraHeight: frame.cameraHeight,
        silhouette: frame.silhouetteMask,
        maskWidth: frame.width,
        maskHeight: frame.height,
        markerCenter: corners
          ? { x: (corners[0].x + corners[1].x + corners[2].x + corners[3].x) / 4, y: (corners[0].y + corners[1].y + corners[2].y + corners[3].y) / 4 }
          : null,
        // The marker sits at the front of the bike, at the bars: its top edge splits upper body from legs.
        splitRow: markerSplit,
      });
      // Hands-free commands: open hands = record a target, thumb up / down = start / stop a session.
      if (p.handDetector && p.gestureArmed && !p.frozen && now - lastGestureCheck >= GESTURE_INTERVAL_MS) {
        lastGestureCheck = now;
        try {
          handSign = p.handDetector.command(video, now);
        } catch (err) {
          console.error('Hand detection failed', err);
          handSign = null;
        }
        const command = gestureTrigger.update(now, handSign);
        if (command) p.onGesture(command);
      } else if (!p.handDetector || !p.gestureArmed) {
        handSign = null;
        gestureTrigger.reset();
      }
      const recorded = training.takeRecording();
      if (recorded) void grabSnapshot(video).then((blob) => live.current.onRecorded(recorded, blob));
      smoothedMs = smoothedMs === 0 ? frame.timings.totalMs : smoothedMs + MS_SMOOTHING * (frame.timings.totalMs - smoothedMs);

      if (maskCanvas.width !== frame.width || maskCanvas.height !== frame.height) {
        maskCanvas.width = frame.width;
        maskCanvas.height = frame.height;
        image = null;
      }
      // Legs below the bars are not judged, so they are not painted either (whole-silhouette mode paints all).
      const barRow =
        p.zoneBasis !== 'upper' ? null : p.barEdit ? p.barEdit.v * frame.height : (training.splitRow() ?? markerSplit);
      if (p.showMask || p.roiEditing) {
        if (!image) {
          image = maskCtx.createImageData(frame.width, frame.height);
          pixels = new Uint32Array(image.data.buffer);
        }
        const shownRoi = p.draftRoi ? roiToPixels(p.draftRoi, frame.width, frame.height) : frame.roi;
        let fill: number | null = null;
        if (training.hasTarget()) {
          const [r, g, b] = fillColor.step(liveCell(reading));
          fill = rgba(Math.round(r), Math.round(g), Math.round(b), Math.round(p.fillOpacity * 255));
        }
        paintMasks(frame, p.showMask ? p.maskView : 'roi-only', shownRoi, pixels!, {
          fill,
          why: fill !== null && p.showWhy && reading.zone !== null && reading.zone !== 'green' ? training.whyMask() : null,
          outline: fill !== null && p.showTargetOutline ? training.outlineMask() : null,
          limits: fill !== null && p.showLimitLines ? training.limitMasks() : null,
          splitRow: barRow,
        });
        maskCtx.putImageData(image, 0, 0);
      } else {
        maskCtx.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
      }

      if (overlay.width !== frame.cameraWidth || overlay.height !== frame.cameraHeight) {
        overlay.width = frame.cameraWidth;
        overlay.height = frame.cameraHeight;
      }
      drawCalibrationOverlay(
        overlayCtx,
        corners,
        p.rulerPoints,
        barRow !== null && p.showMask && !p.barEdit ? (barRow * frame.cameraHeight) / frame.height : null,
        p.mirror,
      );

      latest = {
        silhouettePx,
        smoothedPx: point.smoothPx,
        coverage: frameCoverage(frame.silhouettePx, frame.width, frame.height),
        processingMs: smoothedMs,
        processingWidth: frame.width,
        processingHeight: frame.height,
        exposureShift: frame.exposureShift,
        personMaskActive: frame.personMask !== null,
        metersPerPixel,
        calibration,
      };
    };
    const stopWatching = watchVideoFrames(video, (now, n) => {
      cameraFps.addFrames(now, n);
      const p = live.current;
      pipeline.process(video, now, p.params, p.roi);
    });

    const timer = window.setInterval(() => {
      const { size: s, onStats } = live.current;
      let vision: VisionStats | null = null;
      if (latest) {
        const { corners: _corners, ...marker } = markerTracker.reading(performance.now());
        vision = {
          ...latest,
          processingFps: processingFps.fps(),
          background: pipeline.backgroundState(),
          tuning: pipeline.tuningState(),
          marker,
          history: areaTracker.points().slice(),
          training: training.reading(),
          strip: training.strip().slice(),
          handSign,
          markerTopV,
          distance,
          gesture: gestureTrigger.state(),
        };
      }
      onStats({ fps: cameraFps.fps(), width: s.width, height: s.height, vision });
    }, STATS_INTERVAL_MS);
    return () => {
      stopWatching();
      pipeline.onFrame = null;
      window.clearInterval(timer);
    };
  }, [stream, pipeline, markerTracker, areaTracker, training]);

  // Guides are static: redraw only when size or toggles change.
  useEffect(() => {
    const canvas = guideCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || size.width === 0) return;
    canvas.width = size.width;
    canvas.height = size.height;
    if (showGuides) drawFramingGuide(ctx, computeFramingGuide(size.width, size.height), mirror);
    else ctx.clearRect(0, 0, canvas.width, canvas.height);
  }, [size, showGuides, mirror]);

  // Drag a rectangle to set the region of interest, or click ruler ends.
  const uvFrom = (e: PointerEvent<HTMLDivElement>): UV | null => {
    const box = stageRef.current?.getBoundingClientRect();
    return box ? pointerToVideoUV(e.clientX, e.clientY, box, mirror) : null;
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (props.rulerPicking) {
      const uv = uvFrom(e);
      if (uv) props.onRulerPoint(uv);
      return;
    }
    if (!roiEditing) return;
    const uv = uvFrom(e);
    if (!uv) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStart.current = uv;
    setDraftRoi(rectFromPoints(uv, uv));
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const start = dragStart.current;
    const uv = uvFrom(e);
    if (start && uv) setDraftRoi(rectFromPoints(start, uv));
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const start = dragStart.current;
    const uv = uvFrom(e);
    dragStart.current = null;
    setDraftRoi(null);
    if (!start || !uv) return;
    const rect = rectFromPoints(start, uv);
    if (isUsableRoi(rect)) onRoiDrawn(rect);
  };

  const aspect = size.width > 0 ? size.width / size.height : 16 / 9;
  const stageStyle = { '--aspect': aspect } as CSSProperties;
  const crosshair = roiEditing || props.rulerPicking;

  return (
    <div className="stage-fit">
      <div
        ref={stageRef}
        className={`stage${mirror ? ' mirrored' : ''}${crosshair ? ' roi-editing' : ''}`}
        style={stageStyle}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <video ref={videoRef} className="stage-layer" autoPlay playsInline muted />
        <canvas ref={freezeCanvasRef} className="stage-layer" hidden={!frozen} />
        <canvas ref={maskCanvasRef} className="stage-layer" hidden={frozen} />
        <canvas ref={guideCanvasRef} className="stage-layer" />
        <canvas ref={overlayCanvasRef} className="stage-layer" />
      </div>
      {props.barEdit && (
        <div className="stage stage-ui" style={stageStyle}>
          <BarLineHandle v={props.barEdit.v} onChange={props.barEdit.onChange} />
        </div>
      )}
    </div>
  );
}
