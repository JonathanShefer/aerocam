import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { FpsMeter } from '../../camera/fpsMeter';
import { watchVideoFrames } from '../../camera/videoFrames';
import { MarkerTracker, type MarkerReading } from '../../calibration/markerTracker';
import { toCameraPixels, frameCoverage } from '../../metrics/area';
import { AreaTracker, type AreaPoint } from '../../metrics/areaTracker';
import type { MaskView } from '../../settings/settings';
import type { TuningState } from '../../vision/autoTune';
import type { BackgroundState, PipelineParams, VisionPipeline } from '../../vision/pipeline';
import { isUsableRoi, pointerToVideoUV, rectFromPoints, roiToPixels, type NormalizedRect, type UV } from '../../vision/roi';
import { computeFramingGuide } from '../guides/framingGuide';
import { drawFramingGuide } from '../guides/drawFramingGuide';
import { paintMasks } from '../maskPainter';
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
}

const STATS_INTERVAL_MS = 250;
const MS_SMOOTHING = 0.1;

export function CameraStage(props: Props) {
  const { stream, mirror, showGuides, pipeline, roiEditing, onRoiDrawn, frozen } = props;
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
    let latest: Omit<VisionStats, 'processingFps' | 'background' | 'tuning' | 'marker' | 'history'> | null = null;

    const stopWatching = watchVideoFrames(video, (now, n) => {
      cameraFps.addFrames(now, n);
      const p = live.current;
      const frame = pipeline.process(video, now, p.params, p.roi);
      if (!frame) return;
      if (!p.frozen) markerTracker.process(video, now);
      processingFps.addFrames(now);
      smoothedMs = smoothedMs === 0 ? frame.timings.totalMs : smoothedMs + MS_SMOOTHING * (frame.timings.totalMs - smoothedMs);

      if (maskCanvas.width !== frame.width || maskCanvas.height !== frame.height) {
        maskCanvas.width = frame.width;
        maskCanvas.height = frame.height;
        image = null;
      }
      if (p.showMask || p.roiEditing) {
        if (!image) {
          image = maskCtx.createImageData(frame.width, frame.height);
          pixels = new Uint32Array(image.data.buffer);
        }
        const shownRoi = p.draftRoi ? roiToPixels(p.draftRoi, frame.width, frame.height) : frame.roi;
        paintMasks(frame, p.showMask ? p.maskView : 'roi-only', shownRoi, pixels!);
        maskCtx.putImageData(image, 0, 0);
      } else {
        maskCtx.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
      }

      if (overlay.width !== frame.cameraWidth || overlay.height !== frame.cameraHeight) {
        overlay.width = frame.cameraWidth;
        overlay.height = frame.cameraHeight;
      }
      drawCalibrationOverlay(overlayCtx, markerTracker.reading(now).corners, p.rulerPoints);

      const silhouettePx = toCameraPixels(frame.silhouettePx, frame.width, frame.height, frame.cameraWidth, frame.cameraHeight);
      const point = areaTracker.add(now, silhouettePx);
      latest = {
        silhouettePx,
        smoothedPx: point.smoothPx,
        coverage: frameCoverage(frame.silhouettePx, frame.width, frame.height),
        processingMs: smoothedMs,
        processingWidth: frame.width,
        processingHeight: frame.height,
        exposureShift: frame.exposureShift,
        personMaskActive: frame.personMask !== null,
      };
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
        };
      }
      onStats({ fps: cameraFps.fps(), width: s.width, height: s.height, vision });
    }, STATS_INTERVAL_MS);
    return () => {
      stopWatching();
      window.clearInterval(timer);
    };
  }, [stream, pipeline, markerTracker, areaTracker]);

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
    </div>
  );
}
