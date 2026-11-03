import { FilesetResolver, GestureRecognizer } from '@mediapipe/tasks-vision';
import { handCommand, type DetectedHand, type HandCommand } from './handGestures';

/** Served from public/ like the segmenter — nothing loads from the internet. */
const WASM_PATH = `${import.meta.env.BASE_URL}mediapipe/wasm`;
const MODEL_PATH = `${import.meta.env.BASE_URL}models/gesture_recognizer.task`;

/** MediaPipe gesture recognizer → the hand command in view (open hands, thumb up / down). */
export class HandDetector {
  private lastTimestamp = 0;

  private constructor(private readonly recognizer: GestureRecognizer) {}

  static async create(): Promise<HandDetector> {
    const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
    for (const delegate of ['GPU', 'CPU'] as const) {
      try {
        const recognizer = await GestureRecognizer.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_PATH, delegate },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.5,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
        return new HandDetector(recognizer);
      } catch (err) {
        if (delegate === 'CPU') throw err;
      }
    }
    throw new Error('unreachable');
  }

  /** Hands in this frame with their top gesture and landmarks. */
  detect(source: HTMLVideoElement, timestampMs: number): DetectedHand[] {
    const ts = Math.max(Math.round(timestampMs), this.lastTimestamp + 1);
    this.lastTimestamp = ts;
    const result = this.recognizer.recognizeForVideo(source, ts);
    return result.landmarks.map((landmarks, i) => {
      const top = result.gestures[i]?.[0];
      return { gesture: top?.categoryName ?? 'None', score: top?.score ?? 0, landmarks };
    });
  }

  command(source: HTMLVideoElement, timestampMs: number): HandCommand | null {
    return handCommand(this.detect(source, timestampMs));
  }

  close(): void {
    this.recognizer.close();
  }
}
