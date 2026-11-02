import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { FpsMeter } from '../../camera/fpsMeter';
import { watchVideoFrames } from '../../camera/videoFrames';
import { toCameraPixels, frameCoverage } from '../../metrics/area';
import type { MaskView } from '../../settings/settings';
import type { TuningState } from '../../vision/autoTune';
import type { BackgroundState, PipelineParams, VisionPipeline } from '../../vision/pipeline';
import { isUsableRoi, pointerToVideoUV, rectFromPoints, roiToPixels, type NormalizedRect, type UV } from '../../vision/roi';
import { computeFramingGuide } from '../guides/framingGuide';
import { drawFramingGuide } from '../guides/drawFramingGuide';
import { paintMasks } from '../maskPainter';

export interface VisionStats {
  /** Silhouette area in camera pixels (full resolution). */
  silhouettePx: number;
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
}

const STATS_INTERVAL_MS = 250;
const MS_SMOOTHING = 0.1;

export function CameraStage(props: Props) {
  const { stream, mirror, showGuides, pipeline, roiEditing, onRoiDrawn } = props;
  const videoRef = useRef<HTMLVideoElement>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement>(null);
  const guideCanvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [draftRoi, setDraftRoi] = useState<NormalizedRect | null>(null);
  const dragStart = useRef<UV | null>(null);

  // Latest props for the per-frame loop, without restarting it.
  const live = useRef({ ...props, size, draftRoi });
  live.current = { ...props, size, draftRoi };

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

  // Per camera frame: count FPS, run the vision pipeline, paint the mask.
  useEffect(() => {
    const video = videoRef.current;
    const maskCanvas = maskCanvasRef.current;
    const maskCtx = maskCanvas?.getContext('2d');
    if (!video || !maskCanvas || !maskCtx) return;
    const cameraFps = new FpsMeter(1000);
    const processingFps = new FpsMeter(1000);
    let image: ImageData | null = null;
    let pixels: Uint32Array | null = null;
    let smoothedMs = 0;
    let latest: VisionStats | null = null;

    const stopWatching = watchVideoFrames(video, (now, n) => {
      cameraFps.addFrames(now, n);
      const p = live.current;
      const frame = pipeline.process(video, now, p.params, p.roi);
      if (!frame) return;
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

      latest = {
        silhouettePx: toCameraPixels(frame.silhouettePx, frame.width, frame.height, frame.cameraWidth, frame.cameraHeight),
        coverage: frameCoverage(frame.silhouettePx, frame.width, frame.height),
        processingFps: 0,
        processingMs: smoothedMs,
        processingWidth: frame.width,
        processingHeight: frame.height,
        exposureShift: frame.exposureShift,
        personMaskActive: frame.personMask !== null,
        background: pipeline.backgroundState(),
        tuning: pipeline.tuningState(),
      };
    });

    const timer = window.setInterval(() => {
      const { size: s, onStats } = live.current;
      const vision = latest
        ? { ...latest, processingFps: processingFps.fps(), background: pipeline.backgroundState(), tuning: pipeline.tuningState() }
        : null;
      onStats({ fps: cameraFps.fps(), width: s.width, height: s.height, vision });
    }, STATS_INTERVAL_MS);
    return () => {
      stopWatching();
      window.clearInterval(timer);
    };
  }, [stream, pipeline]);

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

  // Drag a rectangle to set the region of interest.
  const uvFrom = (e: PointerEvent<HTMLDivElement>): UV | null => {
    const box = stageRef.current?.getBoundingClientRect();
    return box ? pointerToVideoUV(e.clientX, e.clientY, box, mirror) : null;
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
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

  return (
    <div className="stage-fit">
      <div
        ref={stageRef}
        className={`stage${mirror ? ' mirrored' : ''}${roiEditing ? ' roi-editing' : ''}`}
        style={stageStyle}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <video ref={videoRef} className="stage-layer" autoPlay playsInline muted />
        <canvas ref={maskCanvasRef} className="stage-layer" />
        <canvas ref={guideCanvasRef} className="stage-layer" />
      </div>
    </div>
  );
}

