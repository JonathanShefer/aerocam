import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import { confidenceToMask, type Mask } from './maskOps';

/** Served from public/ (wasm copied there by scripts/copy-mediapipe.mjs) — nothing loads from the internet. */
const WASM_PATH = `${import.meta.env.BASE_URL}mediapipe/wasm`;
const MODEL_PATH = `${import.meta.env.BASE_URL}models/selfie_segmenter_landscape.tflite`;

/** MediaPipe selfie segmenter → binary person mask. */
export class PersonSegmenter {
  private lastTimestamp = 0;

  private constructor(
    private readonly segmenter: ImageSegmenter,
    readonly delegate: 'GPU' | 'CPU',
  ) {}

  static async create(): Promise<PersonSegmenter> {
    const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
    for (const delegate of ['GPU', 'CPU'] as const) {
      try {
        const segmenter = await ImageSegmenter.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_PATH, delegate },
          runningMode: 'VIDEO',
          outputCategoryMask: false,
          outputConfidenceMasks: true,
        });
        return new PersonSegmenter(segmenter, delegate);
      } catch (err) {
        if (delegate === 'CPU') throw err;
      }
    }
    throw new Error('unreachable');
  }

  /** Writes a 0/1 person mask of size width×height into `out`. Returns false if no mask came back. */
  segment(source: HTMLCanvasElement, timestampMs: number, threshold: number, out: Mask, width: number, height: number): boolean {
    // MediaPipe requires strictly increasing timestamps.
    const ts = Math.max(Math.round(timestampMs), this.lastTimestamp + 1);
    this.lastTimestamp = ts;
    let ok = false;
    this.segmenter.segmentForVideo(source, ts, (result) => {
      const masks = result.confidenceMasks;
      // Single-channel models give one mask (person); two-class models put person last.
      const mask = masks?.[masks.length - 1];
      if (!mask) return;
      confidenceToMask(mask.getAsFloat32Array(), mask.width, mask.height, threshold, out, width, height);
      ok = true;
    });
    return ok;
  }

  close(): void {
    this.segmenter.close();
  }
}
