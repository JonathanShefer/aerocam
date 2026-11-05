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

describe('row runs match the plain definition', () => {
  /** Square window, clipped at the frame edge, straight from the definition. */
  function reference(src: Uint8Array, w: number, h: number, r: number, dilating: boolean): Uint8Array {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let any = false;
        let all = true;
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            if (src[ny * w + nx]) any = true;
            else all = false;
          }
        }
        out[y * w + x] = (dilating ? any : all) ? 1 : 0;
      }
    }
    return out;
  }

  it('on random masks, for several radii', () => {
    let seed = 7;
    const rand = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const w = 37;
    const h = 23;
    for (const density of [0.1, 0.5, 0.9]) {
      for (const r of [1, 2, 4]) {
        const src = new Uint8Array(w * h).map(() => (rand() < density ? 1 : 0));
        const dst = new Uint8Array(w * h);
        const tmp = new Uint8Array(w * h);
        dilate(src, dst, w, h, r, tmp);
        expect([...dst]).toEqual([...reference(src, w, h, r, true)]);
        erode(src, dst, w, h, r, tmp);
        expect([...dst]).toEqual([...reference(src, w, h, r, false)]);
      }
    }
  });
});
