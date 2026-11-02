import { median } from '../calibration/scale';

/**
 * Median of the samples from the last `windowMs`. Legs move every pedal stroke, so raw area
 * oscillates; the median follows the position, not the stroke.
 */
export class RollingMedian {
  private samples: { t: number; value: number }[] = [];

  constructor(private windowMs: number) {}

  setWindow(windowMs: number): void {
    this.windowMs = windowMs;
  }

  reset(): void {
    this.samples = [];
  }

  /** Add a sample and return the current median. */
  add(t: number, value: number): number {
    this.samples.push({ t, value });
    const cutoff = t - this.windowMs;
    let drop = 0;
    while (drop < this.samples.length - 1 && this.samples[drop]!.t <= cutoff) drop++;
    if (drop > 0) this.samples.splice(0, drop);
    return median(this.samples.map((s) => s.value));
  }

  get count(): number {
    return this.samples.length;
  }
}
