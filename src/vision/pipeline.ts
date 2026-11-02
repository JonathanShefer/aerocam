import { BackgroundPlateBuilder, type BackgroundPlate } from './backgroundModel';
import { rgbaToLab } from './colorSpace';
import type { PersonSegmenter } from './personSegmenter';
import { roiToPixels, type NormalizedRect, type PixelRect } from './roi';
import { SegmentationBuffers, segmentFrame, type SegmentationOutput, type SegmentationParams } from './segmentFrame';

/** Frames are processed at this width (height follows the camera aspect ratio). */
export const PROCESSING_WIDTH = 640;
/** Frames averaged into the clean plate. */
export const PLATE_FRAMES = 30;

export interface PipelineParams extends SegmentationParams {
  usePersonMask: boolean;
  personThreshold: number;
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
    this.builder = this.buffers ? new BackgroundPlateBuilder(this.buffers.width, this.buffers.height) : null;
    this.pendingCapture = this.builder === null;
  }

  clearBackground(): void {
    this.plate = null;
    this.builder = null;
    this.pendingCapture = false;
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
    }
    if (this.pendingCapture) {
      this.builder = new BackgroundPlateBuilder(width, height);
      this.pendingCapture = false;
    }
    const buf = this.buffers;

    this.ctx.drawImage(video, 0, 0, width, height);
    const rgba = this.ctx.getImageData(0, 0, width, height).data;
    const t1 = performance.now();

    let personOk = false;
    if (params.usePersonMask && this.segmenter && !this.builder) {
      personOk = this.segmenter.segment(this.canvas, timestampMs, params.personThreshold, buf.person, width, height);
    }
    const t2 = performance.now();

    if (this.plate || this.builder) rgbaToLab(rgba, buf.lab);
    if (this.builder) {
      this.builder.addFrame(buf.lab);
      if (this.builder.frameCount >= PLATE_FRAMES) {
        this.plate = this.builder.build();
        this.builder = null;
      }
    }

    const roiPx = roiToPixels(roi, width, height);
    const capturing = this.builder !== null;
    const out = segmentFrame(
      capturing ? null : buf.lab,
      capturing ? null : this.plate,
      personOk ? buf.person : null,
      params,
      roiPx,
      buf,
    );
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
}
