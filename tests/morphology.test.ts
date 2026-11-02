import { describe, expect, it } from 'vitest';
import { countForeground } from '../src/vision/maskOps';
import { closeMask, dilate, erode, openMask } from '../src/vision/morphology';
import { emptyMask, fillRect } from './helpers';

const W = 64;
const H = 48;
const tmp = () => emptyMask(W, H);

describe('morphology', () => {
  it('dilate grows a 10×10 square by r on every side (14×14 for r=2)', () => {
    const m = fillRect(emptyMask(W, H), W, 20, 20, 30, 30);
    const out = emptyMask(W, H);
    dilate(m, out, W, H, 2, tmp());
    expect(countForeground(out)).toBe(14 * 14);
  });

  it('erode shrinks a 10×10 square to 6×6 for r=2', () => {
    const m = fillRect(emptyMask(W, H), W, 20, 20, 30, 30);
    const out = emptyMask(W, H);
    erode(m, out, W, H, 2, tmp());
    expect(countForeground(out)).toBe(6 * 6);
  });

  it('does not erode objects touching the frame edge', () => {
    const m = fillRect(emptyMask(W, H), W, 0, 0, W, 10);
    const out = emptyMask(W, H);
    erode(m, out, W, H, 2, tmp());
    expect(countForeground(out)).toBe(W * 8);
  });

  it('open removes isolated specks but keeps a square exactly', () => {
    const m = fillRect(emptyMask(W, H), W, 20, 20, 40, 40);
    m[5 * W + 5] = 1;
    m[40 * W + 60] = 1;
    openMask(m, W, H, 2, tmp(), tmp());
    expect(countForeground(m)).toBe(400);
  });

  it('close fills a 3×3 hole and keeps the outline exactly', () => {
    const m = fillRect(emptyMask(W, H), W, 20, 20, 40, 40);
    fillRect(m, W, 28, 28, 31, 31, 0);
    expect(countForeground(m)).toBe(400 - 9);
    closeMask(m, W, H, 2, tmp(), tmp());
    expect(countForeground(m)).toBe(400);
  });

  it('radius 0 is a no-op', () => {
    const m = fillRect(emptyMask(W, H), W, 1, 1, 2, 2);
    openMask(m, W, H, 0, tmp(), tmp());
    expect(countForeground(m)).toBe(1);
  });
});
