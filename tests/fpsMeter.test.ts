import { describe, expect, it } from 'vitest';
import { FpsMeter } from '../src/camera/fpsMeter';

function feed(meter: FpsMeter, fps: number, seconds: number, startMs = 0): number {
  const dt = 1000 / fps;
  const n = Math.round(fps * seconds);
  let t = startMs;
  for (let i = 0; i <= n; i++) {
    t = startMs + i * dt;
    meter.addFrames(t);
  }
  return t;
}

describe('FpsMeter', () => {
  it('reads 0 with fewer than two frames', () => {
    const m = new FpsMeter();
    expect(m.fps()).toBe(0);
    m.addFrames(100);
    expect(m.fps()).toBe(0);
  });

  it('measures a steady 30 fps', () => {
    const m = new FpsMeter(1000);
    feed(m, 30, 3);
    expect(m.fps()).toBeCloseTo(30, 6);
  });

  it('measures a steady 15 fps', () => {
    const m = new FpsMeter(1000);
    feed(m, 15, 2);
    expect(m.fps()).toBeCloseTo(15, 6);
  });

  it('forgets old frames: drops from 30 to 10 fps within one window', () => {
    const m = new FpsMeter(1000);
    const end = feed(m, 30, 2);
    feed(m, 10, 2, end + 100);
    expect(m.fps()).toBeCloseTo(10, 1);
  });

  it('counts frames skipped by the display (batch of 2 per tick at 15 Hz = 30 fps)', () => {
    const m = new FpsMeter(1000);
    for (let i = 0; i <= 30; i++) m.addFrames(i * (1000 / 15), i === 0 ? 1 : 2);
    expect(m.fps()).toBeCloseTo(30, 6);
  });

  it('reset clears everything', () => {
    const m = new FpsMeter();
    feed(m, 30, 1);
    m.reset();
    expect(m.fps()).toBe(0);
  });
});
