import { FrameProcessor } from '../vision/frameProcessor';
import type { VisionReply, VisionRequest } from './visionProtocol';

const processor = new FrameProcessor();

self.addEventListener('message', (event: MessageEvent<VisionRequest>) => {
  const request = event.data;
  if (request.type === 'startBackgroundCapture') processor.startBackgroundCapture();
  else if (request.type === 'retune') processor.retune();
  else {
    const frame = processor.process(request.input);
    const reply: VisionReply = { frame, status: processor.status(), tuningResult: processor.takeTuningResult() };
    const transfer = [frame.silhouetteMask, frame.backgroundMask, frame.personMask].flatMap((mask) => (mask ? [mask.buffer] : []));
    self.postMessage(reply, { transfer });
  }
});
