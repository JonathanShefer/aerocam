import { AutoTuner, type TuningCandidate, type TuningState } from './autoTune';
import { adaptPlate, ADAPT_TIME_MS, BackgroundPlateBuilder, type BackgroundPlate } from './backgroundModel';
import { rgbaToLab } from './colorSpace';
import { dilate } from './morphology';
import type { PersonSegmenter } from './personSegmenter';
import { roiToPixels, type NormalizedRect, type PixelRect } from './roi';
import { SegmentationBuffers, segmentFrame, type SegmentationOutput, type SegmentationParams } from './segmentFrame';

/** Frames are processed at this width (height follows the camera aspect ratio). */
export const PROCESSING_WIDTH = 640;
/** Frames averaged into the clean plate. */
export const PLATE_FRAMES = 30;
/** The slow background update runs every this many frames (it follows minutes, not frames). */
export const ADAPT_EVERY_FRAMES = 4;
/** Pixels this close to the silhouette (processing px) are never adapted: edges, shadow, hair. */
export const ADAPT_GUARD_PX = 8;

export interface PipelineParams extends SegmentationParams {
  usePersonMask: boolean;
  personThreshold: number;
  /** Let the clean plate follow slow light changes (needs the AI person mask to guard the rider). */
  adaptBackground: boolean;
}

export type BackgroundState =
  | { status: 'none' }
  | { status: 'capturing'; captured: number; total: number }
  | { status: 'ready'; frameCount: number };

export interface VisionTimings {
  grabMs: number;
  personMs: number;
  backgroundMs: number;
  totalMs: number;
}

export interface VisionFrame extends SegmentationOutput {
  width: number;
  height: number;
  cameraWidth: number;
  cameraHeight: number;
  roi: PixelRect;
  timings: VisionTimings;
}

export function processingSize(cameraWidth: number, cameraHeight: number): { width: number; height: number } {
  const width = Math.min(PROCESSING_WIDTH, cameraWidth);
  return { width, height: Math.round((width * cameraHeight) / cameraWidth) };
}

/**
 * capture → segment for one video frame. Holds the clean plate and reusable buffers.
 * No React here; the UI calls process() once per camera frame.
 */
export class VisionPipeline {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private buffers: SegmentationBuffers | null = null;
  private plate: BackgroundPlate | null = null;
  private builder: BackgroundPlateBuilder | null = null;
  private segmenter: PersonSegmenter | null = null;
  /** Capture requested before the first frame set the processing size. */
  private pendingCapture = false;
  private readonly tuner = new AutoTuner();
  private framesSinceAdapt = 0;
  private lastAdaptT: number | null = null;

  constructor() {
    this.canvas = document.createElement('canvas');
    const ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('2D canvas not available');
    this.ctx = ctx;
  }

  setSegmenter(segmenter: PersonSegmenter | null): void {
    this.segmenter = segmenter;
  }

  startBackgroundCapture(): void {
    this.plate = null;
    this.tuner.reset();
    this.builder = this.buffers ? new BackgroundPlateBuilder(this.buffers.width, this.buffers.height) : null;
    this.pendingCapture = this.builder === null;
  }

  clearBackground(): void {
    this.plate = null;
    this.builder = null;
    this.pendingCapture = false;
    this.tuner.reset();
  }

  tuningState(): TuningState {
    return this.tuner.state();
  }

  /** Tune again with the rider on the bike (keeps the empty-scene floors). */
  retune(): void {
    this.tuner.retune();
  }

  /** A newly finished tuning result, once; the caller decides whether to apply it. */
  takeTuningResult(): TuningCandidate | null {
    return this.tuner.takeResult();
  }

  backgroundState(): BackgroundState {
    if (this.builder || this.pendingCapture) {
      return { status: 'capturing', captured: this.builder?.frameCount ?? 0, total: PLATE_FRAMES };
    }
    if (this.plate) return { status: 'ready', frameCount: this.plate.frameCount };
    return { status: 'none' };
  }

  process(video: HTMLVideoElement, timestampMs: number, params: PipelineParams, roi: NormalizedRect | null): VisionFrame | null {
    const cameraWidth = video.videoWidth;
    const cameraHeight = video.videoHeight;
    if (cameraWidth === 0 || cameraHeight === 0) return null;
    const t0 = performance.now();

    const { width, height } = processingSize(cameraWidth, cameraHeight);
    if (!this.buffers || this.buffers.width !== width || this.buffers.height !== height) {
      // Resolution changed: old plate no longer lines up.
      this.buffers = new SegmentationBuffers(width, height);
      this.canvas.width = width;
      this.canvas.height = height;
      this.plate = null;
      this.builder = null;
      this.tuner.reset();
    }
    if (this.pendingCapture) {
      this.builder = new BackgroundPlateBuilder(width, height);
      this.pendingCapture = false;
    }
    const buf = this.buffers;

    this.ctx.drawImage(video, 0, 0, width, height);
    const rgba = this.ctx.getImageData(0, 0, width, height).data;
    const t1 = performance.now();

    // While the plate is built and the empty scene checked, nothing is segmented.
    const sceneMustBeEmpty = this.builder !== null || this.tuner.checkingEmptyScene;
    let personOk = false;
    if (params.usePersonMask && this.segmenter && !sceneMustBeEmpty) {
      personOk = this.segmenter.segment(this.canvas, timestampMs, params.personThreshold, buf.person, width, height);
    }
    const t2 = performance.now();

    if (this.plate || this.builder) rgbaToLab(rgba, buf.lab);
    if (this.builder) {
      this.builder.addFrame(buf.lab);
      if (this.builder.frameCount >= PLATE_FRAMES) {
        this.plate = this.builder.build();
        this.builder = null;
        this.tuner.start();
      }
    }

    const roiPx = roiToPixels(roi, width, height);
    if (this.plate && !this.builder) {
      if (this.tuner.checkingEmptyScene) this.tuner.addEmptyFrame(buf.lab, this.plate, roiPx);
      else if (this.tuner.wantsRiderFrames) {
        this.tuner.addRiderFrame(buf.lab, this.plate, personOk ? buf.person : null, params, roiPx, buf);
      }
    }
    const segment = !sceneMustBeEmpty && !this.tuner.checkingEmptyScene;
    const out = segmentFrame(
      segment ? buf.lab : null,
      segment ? this.plate : null,
      segment && personOk ? buf.person : null,
      params,
      roiPx,
      buf,
    );
    if (segment && this.plate && personOk && params.adaptBackground) {
      this.adaptBackground(timestampMs, params, out.exposureShift, out.silhouetteMask, roiPx, buf);
    } else {
      this.lastAdaptT = null;
    }
    const t3 = performance.now();

    return {
      ...out,
      width,
      height,
      cameraWidth,
      cameraHeight,
      roi: roiPx,
      timings: { grabMs: t1 - t0, personMs: t2 - t1, backgroundMs: t3 - t2, totalMs: t3 - t0 },
    };
  }

  private adaptBackground(t: number, params: PipelineParams, shift: number, silhouette: Uint8Array, roi: PixelRect, buf: SegmentationBuffers): void {
    if (++this.framesSinceAdapt < ADAPT_EVERY_FRAMES && this.lastAdaptT !== null) return;
    this.framesSinceAdapt = 0;
    const plate = this.plate;
    if (!plate) return;
    const dt = this.lastAdaptT === null ? 0 : Math.max(0, t - this.lastAdaptT);
    this.lastAdaptT = t;
    // A long gap (tab hidden) is not a reason to jump: at most one second's worth.
    const rate = Math.min(dt, 1000) / ADAPT_TIME_MS;
    if (rate <= 0) return;
    dilate(silhouette, buf.guard, buf.width, buf.height, ADAPT_GUARD_PX, buf.tmpA);
    adaptPlate(plate, buf.lab, params, shift, buf.guard, roi, rate);
  }
}
