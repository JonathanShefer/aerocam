import { describe, expect, it } from 'vitest';
import { clearOutsideRect, confidenceToMask, countForeground, unionInto } from '../src/vision/maskOps';
import { emptyMask, fillRect } from './helpers';

describe('mask ops', () => {
  it('counts a 100×100 square as 10,000 px', () => {
    expect(countForeground(fillRect(emptyMask(200, 150), 200, 10, 10, 110, 110))).toBe(10_000);
  });

  it('union of two overlapping squares', () => {
    const a = fillRect(emptyMask(50, 50), 50, 0, 0, 20, 20);
    const b = fillRect(emptyMask(50, 50), 50, 10, 10, 30, 30);
    const out = emptyMask(50, 50);
    unionInto(a, b, out);
    expect(countForeground(out)).toBe(400 + 400 - 100);
  });

  it('clears outside a rect', () => {
    const m = fillRect(emptyMask(50, 50), 50, 0, 0, 50, 50);
    clearOutsideRect(m, 50, 50, { x0: 10, y0: 5, x1: 20, y1: 15 });
    expect(countForeground(m)).toBe(100);
  });

  it('thresholds confidence at the same size', () => {
    const conf = new Float32Array([0.1, 0.6, 0.5, 0.9]);
    const out = new Uint8Array(4);
    confidenceToMask(conf, 2, 2, 0.5, out, 2, 2, { x0: 0, y0: 0, x1: 2, y1: 2 });
    expect([...out]).toEqual([0, 1, 0, 1]);
  });

  it('resamples a smaller confidence map to the frame size', () => {
    // 2×1 map: left half person → 8×4 output has left 4 columns set
    const out = new Uint8Array(32);
    confidenceToMask(new Float32Array([1, 0]), 2, 1, 0.5, out, 8, 4, { x0: 0, y0: 0, x1: 8, y1: 4 });
    expect(countForeground(out)).toBe(16);
    expect(out[3]).toBe(1);
    expect(out[4]).toBe(0);
  });
});
