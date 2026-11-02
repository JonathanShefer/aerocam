import { describe, expect, it } from 'vitest';
import { fillSmallHoles, keepLargestComponent } from '../src/vision/connectedComponents';
import { countForeground } from '../src/vision/maskOps';
import { emptyMask, fillRect } from './helpers';

const W = 100;
const H = 80;
const scratch = () => ({ visited: new Uint8Array(W * H), queue: new Int32Array(W * H) });

describe('keepLargestComponent', () => {
  it('keeps only the biggest blob and returns its area', () => {
    const m = emptyMask(W, H);
    fillRect(m, W, 10, 10, 40, 40); // 900
    fillRect(m, W, 60, 10, 70, 20); // 100
    fillRect(m, W, 80, 60, 82, 62); // 4
    const { visited, queue } = scratch();
    expect(keepLargestComponent(m, W, H, visited, queue)).toBe(900);
    expect(countForeground(m)).toBe(900);
    expect(m[65 + 15 * W]).toBe(0);
  });

  it('treats diagonal-only contact as separate (4-connectivity)', () => {
    const m = emptyMask(W, H);
    fillRect(m, W, 0, 0, 5, 5); // 25
    fillRect(m, W, 5, 5, 11, 11); // 36, touches only at a corner
    const { visited, queue } = scratch();
    expect(keepLargestComponent(m, W, H, visited, queue)).toBe(36);
  });

  it('returns 0 on an empty mask', () => {
    const { visited, queue } = scratch();
    expect(keepLargestComponent(emptyMask(W, H), W, H, visited, queue)).toBe(0);
  });
});

describe('fillSmallHoles', () => {
  it('fills an enclosed hole up to the size limit', () => {
    const m = fillRect(emptyMask(W, H), W, 10, 10, 50, 50); // 1600
    fillRect(m, W, 20, 20, 30, 30, 0); // 100-px hole
    const { visited, queue } = scratch();
    expect(fillSmallHoles(m, W, H, 100, visited, queue)).toBe(100);
    expect(countForeground(m)).toBe(1600);
  });

  it('leaves holes larger than the limit (real gaps, e.g. between arms)', () => {
    const m = fillRect(emptyMask(W, H), W, 10, 10, 50, 50);
    fillRect(m, W, 20, 20, 30, 30, 0);
    const { visited, queue } = scratch();
    expect(fillSmallHoles(m, W, H, 99, visited, queue)).toBe(0);
    expect(countForeground(m)).toBe(1500);
  });

  it('never fills background that touches the frame edge', () => {
    const m = fillRect(emptyMask(W, H), W, 10, 0, 50, 50);
    fillRect(m, W, 20, 0, 30, 10, 0); // notch open to the top edge
    const { visited, queue } = scratch();
    expect(fillSmallHoles(m, W, H, 1000, visited, queue)).toBe(0);
  });
});
