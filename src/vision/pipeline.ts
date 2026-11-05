import type { VisionReply, VisionRequest } from '../workers/visionProtocol';
import type { TuningCandidate, TuningState } from './autoTune';
import {
  FrameProcessor,
  PLATE_FRAMES,
  type BackgroundState,
  type FrameInput,
  type PersonConfidence,
  type PipelineParams,
  type ProcessedFrame,
  type ProcessorStatus,
} from './frameProcessor';
import type { PersonSegmenter } from './personSegmenter';
import { boxHeight, boxWidth } from './riderBox';
import { fullFrame, type NormalizedRect, type PixelRect } from './roi';
import type { SegmentationOutput } from './segmentFrame';

export type { BackgroundState, PipelineParams } from './frameProcessor';

/** Frames are processed at this width at most (height follows the camera aspect ratio). */
export const PROCESSING_WIDTH = 1280;
/** Grabbing the next frame overlaps the worker's work on the last one, but the delay stays short. */
const MAX_IN_FLIGHT = 2;
/** The AI model gets the frame at this width. */
const AI_INPUT_WIDTH = 640;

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

/** What is known about a frame on this side while the pixel work runs. */
interface FrameInFlight {
  timestampMs: number;
  cameraWidth: number;
  cameraHeight: number;
  grabMs: number;
  personMs: number;
}

export function processingSize(cameraWidth: number, cameraHeight: number): { width: number; height: number } {
  const width = Math.min(PROCESSING_WIDTH, cameraWidth);
  return { width, height: Math.round((width * cameraHeight) / cameraWidth) };
}

/**
 * capture → segment. This side grabs the rider's box and runs the AI model on the whole frame (it needs
 * the page's GPU); the per-pixel work runs in a worker so the screen stays smooth. Results arrive through onFrame.
 * If the worker cannot run, the same work runs here. No React here.
 */
export class VisionPipeline {
  /** Called once per finished frame, with the time of the camera frame it came from. */
  onFrame: ((frame: VisionFrame, timestampMs: number) => void) | null = null;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly aiCanvas: HTMLCanvasElement;
  private readonly aiCtx: CanvasRenderingContext2D;
  private segmenter: PersonSegmenter | null = null;
  private worker: Worker | null = null;
  /** Runs the pixel work on this thread once the worker has failed. */
  private local: FrameProcessor | null = null;
  /** Frames at the worker, oldest first. Beyond MAX_IN_FLIGHT a camera frame is skipped. */
  private inFlight: FrameInFlight[] = [];
  private status: ProcessorStatus = new FrameProcessor().status();
  private tuningResult: TuningCandidate | null = null;

  constructor() {
    this.canvas = document.createElement('canvas');
    const ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('2D canvas not available');
    this.ctx = ctx;
    this.aiCanvas = document.createElement('canvas');
    this.aiCanvas.width = AI_INPUT_WIDTH;
    const aiCtx = this.aiCanvas.getContext('2d');
    if (!aiCtx) throw new Error('2D canvas not available');
    this.aiCtx = aiCtx;
  }

  setSegmenter(segmenter: PersonSegmenter | null): void {
    this.segmenter = segmenter;
  }

  startBackgroundCapture(): void {
    this.send({ type: 'startBackgroundCapture' });
    // Known at once, so the next frame already skips the person mask.
    this.status = { ...this.status, background: { status: 'capturing', captured: 0, total: PLATE_FRAMES }, sceneMustBeEmpty: true, box: null };
  }

  tuningState(): TuningState {
    return this.status.tuning;
  }

  /** Tune again with the rider on the bike (keeps the empty-scene floors). */
  retune(): void {
    this.send({ type: 'retune' });
  }

  /** A newly finished tuning result, once; the caller decides whether to apply it. */
  takeTuningResult(): TuningCandidate | null {
    const result = this.tuningResult;
    this.tuningResult = null;
    return result;
  }

  backgroundState(): BackgroundState {
    return this.status.background;
  }

  process(video: HTMLVideoElement, timestampMs: number, params: PipelineParams, roi: NormalizedRect | null): void {
    const cameraWidth = video.videoWidth;
    const cameraHeight = video.videoHeight;
    if (cameraWidth === 0 || cameraHeight === 0 || this.inFlight.length >= MAX_IN_FLIGHT) return;
    const t0 = performance.now();

    const { width, height } = processingSize(cameraWidth, cameraHeight);
    const wanted = this.status.box;
    const box = wanted && wanted.x1 <= width && wanted.y1 <= height ? wanted : fullFrame(width, height);
    const boxW = boxWidth(box);
    const boxH = boxHeight(box);
    if (this.canvas.width !== boxW || this.canvas.height !== boxH) {
      this.canvas.width = boxW;
      this.canvas.height = boxH;
    }
    const aiHeight = Math.round((AI_INPUT_WIDTH * cameraHeight) / cameraWidth);
    if (this.aiCanvas.height !== aiHeight) this.aiCanvas.height = aiHeight;
    const toCamera = cameraWidth / width;
    this.ctx.drawImage(video, box.x0 * toCamera, box.y0 * toCamera, boxW * toCamera, boxH * toCamera, 0, 0, boxW, boxH);
    const rgba = this.ctx.getImageData(0, 0, boxW, boxH).data;
    const t1 = performance.now();

    const usePerson = params.usePersonMask && this.segmenter && !this.status.sceneMustBeEmpty;
    let person: PersonConfidence | null = null;
    if (usePerson && this.segmenter) {
      // Same small canvas as always: this is the input the model is proven with on real cameras.
      this.aiCtx.drawImage(video, 0, 0, AI_INPUT_WIDTH, this.aiCanvas.height);
      person = this.segmenter.segment(this.aiCanvas, timestampMs);
    }
    const t2 = performance.now();

    const input: FrameInput = { rgba, frameWidth: width, frameHeight: height, box, timestampMs, params, roi, person };
    this.inFlight.push({ timestampMs, cameraWidth, cameraHeight, grabMs: t1 - t0, personMs: t2 - t1 });
    this.send({ type: 'frame', input }, person ? [rgba.buffer, person.confidence.buffer] : [rgba.buffer]);
  }

  private send(request: VisionRequest, transfer: Transferable[] = []): void {
    if (!this.worker && !this.local) this.startWorker();
    if (this.worker) this.worker.postMessage(request, transfer);
    else if (this.local) this.runLocally(this.local, request);
  }

  private startWorker(): void {
    try {
      const worker = new Worker(new URL('../workers/vision.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<VisionReply>) => this.finish(event.data);
      worker.onerror = (event) => {
        console.error('Vision worker failed, working on the page instead', event.message);
        worker.terminate();
        this.fallBack();
      };
      this.worker = worker;
    } catch (err) {
      console.error('Vision worker could not start, working on the page instead', err);
      this.fallBack();
    }
  }

  /** The plate went with the worker, so the rider has to capture the background again. */
  private fallBack(): void {
    this.worker = null;
    this.local = new FrameProcessor();
    this.inFlight = [];
    this.status = this.local.status();
  }

  private runLocally(local: FrameProcessor, request: VisionRequest): void {
    if (request.type === 'startBackgroundCapture') local.startBackgroundCapture();
    else if (request.type === 'retune') local.retune();
    else this.finish({ frame: local.process(request.input), status: local.status(), tuningResult: local.takeTuningResult() });
  }

  private finish({ frame, status, tuningResult }: VisionReply): void {
    const sent = this.inFlight.shift();
    this.status = status;
    if (tuningResult) this.tuningResult = tuningResult;
    if (sent) this.onFrame?.(visionFrame(frame, sent), sent.timestampMs);
  }
}

function visionFrame(frame: ProcessedFrame, sent: FrameInFlight): VisionFrame {
  const { processMs, ...rest } = frame;
  const { cameraWidth, cameraHeight, grabMs, personMs } = sent;
  return { ...rest, cameraWidth, cameraHeight, timings: { grabMs, personMs, backgroundMs: processMs, totalMs: grabMs + personMs + processMs } };
}
