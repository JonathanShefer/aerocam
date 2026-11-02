interface FrameSample {
  timeMs: number;
  /** Cumulative frame count at timeMs. */
  totalFrames: number;
}

/**
 * Frames per second over a sliding time window.
 * Feed it how many new frames arrived at each tick (usually 1; more if the
 * display skipped some), so it measures what the camera delivers, not what we paint.
 */
export class FpsMeter {
  private samples: FrameSample[] = [];
  private total = 0;

  constructor(private readonly windowMs = 1000) {}

  addFrames(timeMs: number, frames = 1): void {
    this.total += frames;
    this.samples.push({ timeMs, totalFrames: this.total });
    const oldest = timeMs - this.windowMs;
    // Keep one sample at or before the window start so the span covers the full window.
    while (this.samples.length > 2 && (this.samples[1]?.timeMs ?? Infinity) <= oldest) {
      this.samples.shift();
    }
  }

  fps(): number {
    const first = this.samples[0];
    const last = this.samples[this.samples.length - 1];
    if (!first || !last || last.timeMs <= first.timeMs) return 0;
    return ((last.totalFrames - first.totalFrames) * 1000) / (last.timeMs - first.timeMs);
  }

  reset(): void {
    this.samples = [];
    this.total = 0;
  }
}
