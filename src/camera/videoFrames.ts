/**
 * Call onFrames(nowMs, newFrames) every time the video element gets new camera frames.
 * Uses requestVideoFrameCallback (Chrome); presentedFrames lets us count frames the
 * compositor skipped, so the count reflects what the camera actually delivers.
 * Returns a stop function.
 */
export function watchVideoFrames(
  video: HTMLVideoElement,
  onFrames: (nowMs: number, newFrames: number) => void,
): () => void {
  let stopped = false;

  // Typed as always present, but older browsers lack it.
  const hasFrameCallback = typeof (video as Partial<HTMLVideoElement>).requestVideoFrameCallback === 'function';
  if (hasFrameCallback) {
    let lastPresented: number | null = null;
    let handle = 0;
    const tick = (now: DOMHighResTimeStamp, meta: VideoFrameCallbackMetadata) => {
      if (stopped) return;
      const delta = lastPresented === null ? 1 : meta.presentedFrames - lastPresented;
      lastPresented = meta.presentedFrames;
      if (delta > 0) onFrames(now, delta);
      handle = video.requestVideoFrameCallback(tick);
    };
    handle = video.requestVideoFrameCallback(tick);
    return () => {
      stopped = true;
      video.cancelVideoFrameCallback(handle);
    };
  }

  // Fallback: poll on animation frames and count changes of currentTime.
  let lastTime = -1;
  let raf = 0;
  const poll = (now: number) => {
    if (stopped) return;
    if (video.currentTime !== lastTime) {
      lastTime = video.currentTime;
      onFrames(now, 1);
    }
    raf = requestAnimationFrame(poll);
  };
  raf = requestAnimationFrame(poll);
  return () => {
    stopped = true;
    cancelAnimationFrame(raf);
  };
}
