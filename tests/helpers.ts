import type { Mask } from '../src/vision/maskOps';

export function emptyMask(w: number, h: number): Mask {
  return new Uint8Array(w * h);
}

/** Set a filled rectangle [x0,x1)×[y0,y1) to `value`. */
export function fillRect(mask: Mask, w: number, x0: number, y0: number, x1: number, y1: number, value = 1): Mask {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) mask[y * w + x] = value;
  return mask;
}

/** RGBA frame filled with one color. */
export function solidFrame(w: number, h: number, r: number, g: number, b: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  return data;
}

export function paintRect(
  data: Uint8ClampedArray,
  w: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  g: number,
  b: number,
): void {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const p = (y * w + x) * 4;
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
    }
  }
}
