import { AutoTuner, type TuningCandidate, type TuningState } from './autoTune';
import { adaptPlate, ADAPT_TIME_MS, BackgroundPlateBuilder, cropPlate, type BackgroundPlate } from './backgroundModel';
import { rgbaToLab } from './colorSpace';
import { confidenceToMask, type Mask } from './maskOps';
import { dilate } from './morphology';
import { BOX_MARGIN_SHARE, boxHeight, boxWidth, confidenceBounds, coversFrame, maskBounds, nextRiderBox } from './riderBox';
import { roiToPixels, type NormalizedRect, type PixelRect } from './roi';
import { SegmentationBuffers, segmentFrame, type SegmentationOutput, type SegmentationParams } from './segmentFrame';

/** Frames averaged into the clean plate. */
export const PLATE_FRAMES = 30;
/** Radii in settings and here are in pixels of a frame this wide; wider frames scale them up. */
export const REFERENCE_WIDTH = 640;
/** Every this many frames the whole frame is checked: nothing new is missed, and the plate follows the light. */
export const WHOLE_FRAME_EVERY = 60;
/** Pixels this close to the silhouette (reference px) are never adapted: edges, shadow, hair. */
export const ADAPT_GUARD_PX = 8;
/** Band inside the AI mask's edge where colour alone decides (reference px). */
export const PERSON_INSET_PX = 8;
/** Longest gap between plate updates that still counts in full. */
const ADAPT_MAX_GAP_MS = 2500;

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

/** The AI model's output for a whole frame, at the model's own size. */
export interface PersonConfidence {
  confidence: Float32Array;
  width: number;
  height: number;
}

/** One frame's pixels and what is already known about them. */
export interface FrameInput {
  /** Pixels of `box` only. */
  rgba: Uint8ClampedArray;
  frameWidth: number;
  frameHeight: number;
  box: PixelRect;
  timestampMs: number;
  params: PipelineParams;
  roi: NormalizedRect | null;
  /** 'previous' = the AI skipped this frame: its last answer still says where the rider is. */
  person: PersonConfidence | 'previous' | null;
}

export interface ProcessedFrame extends SegmentationOutput {
  width: number;
  height: number;
  roi: PixelRect;
  processMs: number;
}

export interface ProcessorStatus {
  background: BackgroundState;
  tuning: TuningState;
  /** The scene has to stay empty for now, so the AI person mask is not needed. */
  sceneMustBeEmpty: boolean;
  /** The part of the frame to send next; null = the whole frame. */
  box: PixelRect | null;
}

/** The whole-frame mask for a mask of `box`: a new array, so it can be handed over. */
function toFrameMask(mask: Mask, box: PixelRect, frameWidth: number, frameHeight: number): Mask {
  const out = new Uint8Array(frameWidth * frameHeight);
  const width = boxWidth(box);
  for (let y = box.y0; y < box.y1; y++) {
    const from = (y - box.y0) * width;
    out.set(mask.subarray(from, from + width), y * frameWidth + box.x0);
  }
  return out;
}

/** The ROI in a box's own coordinates. */
function roiInBox(roi: PixelRect, box: PixelRect): PixelRect {
  const x0 = Math.max(roi.x0, box.x0) - box.x0;
  const y0 = Math.max(roi.y0, box.y0) - box.y0;
  return { x0, y0, x1: Math.max(x0, Math.min(roi.x1, box.x1) - box.x0), y1: Math.max(y0, Math.min(roi.y1, box.y1) - box.y0) };
}

/**
 * The pixel work for one frame: Lab conversion, clean plate, auto-tune, segmentation, slow background
 * update. Plain TypeScript with no DOM, so it can run in a worker and keep the screen free.
 *
 * Works at full resolution, but only inside the rider's box, so the edge is sharp and the cost stays
 * low. The whole frame is used while setting up, when no rider is seen, and every WHOLE_FRAME_EVERY frames.
 */
export class FrameProcessor {
  private frameSize: { width: number; height: number } | null = null;
  private buffers: SegmentationBuffers | null = null;
  private plate: BackgroundPlate | null = null;
  /** The plate inside `croppedFor`, rebuilt when the box or the plate changes. */
  private crop: BackgroundPlate | null = null;
  private croppedFor: PixelRect | null = null;
  private box: PixelRect | null = null;
  private framesSinceWhole = 0;
  private lastPerson: PersonConfidence | null = null;
  private builder: BackgroundPlateBuilder | null = null;
  /** Capture requested before the first frame set the processing size. */
  private pendingCapture = false;
  private readonly tuner = new AutoTuner();
  private lastAdaptT: number | null = null;

  startBackgroundCapture(): void {
    this.setPlate(null);
    this.box = null;
    this.lastPerson = null;
    this.tuner.reset();
    const size = this.frameSize;
    this.builder = size ? new BackgroundPlateBuilder(size.width, size.height) : null;
    this.pendingCapture = this.builder === null;
  }

  /** Tune again with the rider on the bike (keeps the empty-scene floors). */
  retune(): void {
    this.tuner.retune();
  }

  /** A newly finished tuning result, once; the caller decides whether to apply it. */
  takeTuningResult(): TuningCandidate | null {
    return this.tuner.takeResult();
  }

  status(): ProcessorStatus {
    return {
      background: this.backgroundState(),
      tuning: this.tuner.state(),
      sceneMustBeEmpty: this.builder !== null || this.pendingCapture || this.tuner.checkingEmptyScene,
      box: this.wantsWholeFrame() ? null : this.box,
    };
  }

  private wantsWholeFrame(): boolean {
    return (
      this.plate === null ||
      this.tuner.checkingEmptyScene ||
      this.tuner.wantsRiderFrames ||
      this.framesSinceWhole >= WHOLE_FRAME_EVERY
    );
  }

  private setPlate(plate: BackgroundPlate | null): void {
    this.plate = plate;
    this.crop = null;
  }

  private plateFor(plate: BackgroundPlate, box: PixelRect, whole: boolean): BackgroundPlate {
    if (whole) return plate;
    const c = this.croppedFor;
    if (!this.crop || !c || c.x0 !== box.x0 || c.y0 !== box.y0 || c.x1 !== box.x1 || c.y1 !== box.y1) {
      this.crop = cropPlate(plate, box);
      this.croppedFor = box;
    }
    return this.crop;
  }

  /** Reference-size settings for this frame and box. */
  private scaledParams(params: PipelineParams, box: PixelRect, frameWidth: number, frameHeight: number, whole: boolean): PipelineParams {
    return {
      ...params,
      cleanupRadius: (params.cleanupRadius * frameWidth) / REFERENCE_WIDTH,
      personInsetPx: (PERSON_INSET_PX * frameWidth) / REFERENCE_WIDTH,
      // The hole limit is a share of the frame, and segmentation only sees the box.
      maxHoleFraction: (params.maxHoleFraction * frameWidth * frameHeight) / (boxWidth(box) * boxHeight(box)),
      // The rider can fill most of the box; its margin is background.
      exposureRingPx: whole ? 0 : Math.round(BOX_MARGIN_SHARE * frameWidth),
    };
  }

  private backgroundState(): BackgroundState {
    if (this.builder || this.pendingCapture) {
      return { status: 'capturing', captured: this.builder?.frameCount ?? 0, total: PLATE_FRAMES };
    }
    if (this.plate) return { status: 'ready', frameCount: this.plate.frameCount };
    return { status: 'none' };
  }

  process(input: FrameInput): ProcessedFrame {
    const { rgba, frameWidth, frameHeight, box, timestampMs } = input;
    const t0 = performance.now();
    const size = this.frameSize;
    if (!size || size.width !== frameWidth || size.height !== frameHeight) {
      // Resolution changed: old plate no longer lines up.
      this.frameSize = { width: frameWidth, height: frameHeight };
      this.setPlate(null);
      this.box = null;
      this.lastPerson = null;
      this.builder = null;
      this.tuner.reset();
    }
    if (this.pendingCapture) {
      this.builder = new BackgroundPlateBuilder(frameWidth, frameHeight);
      this.pendingCapture = false;
    }
    const whole = coversFrame(box, frameWidth, frameHeight);
    const width = boxWidth(box);
    const height = boxHeight(box);
    if (!this.buffers || this.buffers.width !== width || this.buffers.height !== height) {
      this.buffers = new SegmentationBuffers(width, height);
    }
    const buf = this.buffers;
    const params = this.scaledParams(input.params, box, frameWidth, frameHeight, whole);

    // While the plate is built and the empty scene checked, nothing is segmented.
    const sceneMustBeEmpty = this.builder !== null || this.tuner.checkingEmptyScene;
    if (input.person !== 'previous') this.lastPerson = input.person;
    const person = this.lastPerson;
    const personOk = person !== null && !sceneMustBeEmpty;
    if (personOk) {
      confidenceToMask(person.confidence, person.width, person.height, params.personThreshold, buf.person, frameWidth, frameHeight, box);
    }

    if (this.plate || this.builder) rgbaToLab(rgba, buf.lab);
    if (this.builder && whole) {
      this.builder.addFrame(buf.lab);
      if (this.builder.frameCount >= PLATE_FRAMES) {
        this.setPlate(this.builder.build());
        this.builder = null;
        this.tuner.start();
      }
    }

    const roiFrame = roiToPixels(input.roi, frameWidth, frameHeight);
    const roiPx = roiInBox(roiFrame, box);
    if (this.plate && !this.builder && whole) {
      if (this.tuner.checkingEmptyScene) this.tuner.addEmptyFrame(buf.lab, this.plate, roiPx);
      else if (this.tuner.wantsRiderFrames) {
        this.tuner.addRiderFrame(buf.lab, this.plate, personOk ? buf.person : null, params, roiPx, buf);
      }
    }
    const segment = !sceneMustBeEmpty && !this.tuner.checkingEmptyScene;
    const plate = segment && this.plate ? this.plateFor(this.plate, box, whole) : null;
    const out = segmentFrame(segment ? buf.lab : null, plate, segment && personOk ? buf.person : null, params, roiPx, buf);
    if (!segment || !this.plate || !personOk || !params.adaptBackground) this.lastAdaptT = null;
    else if (whole) this.adaptBackground(timestampMs, params, out.exposureShift, out.silhouetteMask, roiPx, buf, frameWidth);

    this.framesSinceWhole = whole ? 0 : this.framesSinceWhole + 1;
    this.box = this.plate
      ? nextRiderBox(
          [
            maskBounds(out.silhouetteMask, width, height, box.x0, box.y0),
            personOk ? confidenceBounds(person.confidence, person.width, person.height, params.personThreshold, frameWidth, frameHeight) : null,
          ],
          this.box,
          frameWidth,
          frameHeight,
        )
      : null;
    if (this.box && coversFrame(this.box, frameWidth, frameHeight)) this.box = null;

    const inFrame = (mask: Mask) => toFrameMask(mask, box, frameWidth, frameHeight);
    return {
      ...out,
      silhouetteMask: inFrame(out.silhouetteMask),
      backgroundMask: out.backgroundMask && inFrame(out.backgroundMask),
      personMask: out.personMask && inFrame(out.personMask),
      width: frameWidth,
      height: frameHeight,
      roi: roiFrame,
      processMs: performance.now() - t0,
    };
  }

  /** Runs on whole frames only (the plate follows minutes, not frames). */
  private adaptBackground(
    t: number,
    params: PipelineParams,
    shift: number,
    silhouette: Mask,
    roi: PixelRect,
    buf: SegmentationBuffers,
    frameWidth: number,
  ): void {
    const plate = this.plate;
    if (!plate) return;
    const dt = this.lastAdaptT === null ? 0 : Math.max(0, t - this.lastAdaptT);
    this.lastAdaptT = t;
    // A long gap (tab hidden) is not a reason to jump.
    const rate = Math.min(dt, ADAPT_MAX_GAP_MS) / ADAPT_TIME_MS;
    if (rate <= 0) return;
    const guard = Math.round((ADAPT_GUARD_PX * frameWidth) / REFERENCE_WIDTH);
    dilate(silhouette, buf.guard, buf.width, buf.height, guard, buf.tmpA);
    adaptPlate(plate, buf.lab, params, shift, buf.guard, roi, rate);
    this.crop = null;
  }
}
