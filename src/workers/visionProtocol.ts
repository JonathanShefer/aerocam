import type { TuningCandidate } from '../vision/autoTune';
import type { FrameInput, ProcessedFrame, ProcessorStatus } from '../vision/frameProcessor';

export type VisionRequest = { type: 'frame'; input: FrameInput } | { type: 'startBackgroundCapture' } | { type: 'retune' };

export interface VisionReply {
  frame: ProcessedFrame;
  status: ProcessorStatus;
  tuningResult: TuningCandidate | null;
}
