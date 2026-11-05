import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import type { PersonConfidence } from './frameProcessor';

/** Served from public/ (wasm copied there by scripts/copy-mediapipe.mjs) — nothing loads from the internet. */
const WASM_PATH = `${import.meta.env.BASE_URL}mediapipe/wasm`;
const MODEL_PATH = `${import.meta.env.BASE_URL}models/selfie_segmenter_landscape.tflite`;

/**
 * The hosted demo can't serve .tflite files, so its build ships the model base64-encoded in a
 * script next to the page (scripts/embed-models.mjs); everywhere else it is loaded as a file.
 */
async function modelSource(): Promise<{ modelAssetPath: string } | { modelAssetBuffer: Uint8Array }> {
  if (import.meta.env.VITE_DEMO !== '1') return { modelAssetPath: MODEL_PATH };
  const url = new URL(`${import.meta.env.BASE_URL}models/selfie_segmenter_landscape.js`, document.baseURI).href;
  const mod = (await import(/* @vite-ignore */ url)) as { default: string };
  const bin = atob(mod.default);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { modelAssetBuffer: bytes };
}

/** MediaPipe selfie segmenter → binary person mask. */
export class PersonSegmenter {
  private lastTimestamp = 0;

  private constructor(
    private readonly segmenter: ImageSegmenter,
    readonly delegate: 'GPU' | 'CPU',
  ) {}

  static async create(): Promise<PersonSegmenter> {
    const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
    const model = await modelSource();
    for (const delegate of ['GPU', 'CPU'] as const) {
      try {
        const segmenter = await ImageSegmenter.createFromOptions(fileset, {
          baseOptions: { ...model, delegate },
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

  /** The model's own confidence map for this video frame, or null if none came back. */
  segment(source: HTMLVideoElement, timestampMs: number): PersonConfidence | null {
    // MediaPipe requires strictly increasing timestamps.
    const ts = Math.max(Math.round(timestampMs), this.lastTimestamp + 1);
    this.lastTimestamp = ts;
    let found = null as PersonConfidence | null;
    this.segmenter.segmentForVideo(source, ts, (result) => {
      const masks = result.confidenceMasks;
      // Single-channel models give one mask (person); two-class models put person last.
      const mask = masks?.[masks.length - 1];
      if (!mask) return;
      // The array belongs to MediaPipe and goes away with this callback.
      found = { confidence: mask.getAsFloat32Array().slice(), width: mask.width, height: mask.height };
    });
    return found;
  }

  close(): void {
    this.segmenter.close();
  }
}
