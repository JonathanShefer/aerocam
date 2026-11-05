/**
 * sRGB → CIE Lab (D65). Lab distances roughly match perceived color difference,
 * and L (lightness) is separate so shadows can be down-weighted.
 */

export interface LabImage {
  L: Float32Array;
  a: Float32Array;
  b: Float32Array;
}

export function createLabImage(pixelCount: number): LabImage {
  return {
    L: new Float32Array(pixelCount),
    a: new Float32Array(pixelCount),
    b: new Float32Array(pixelCount),
  };
}

/** 8-bit sRGB channel → linear light. */
const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

const WHITE_X = 0.95047;
const WHITE_Z = 1.08883;
const EPSILON = 216 / 24389;
const KAPPA = 24389 / 27;

/** Cube roots on a fine grid: runs three times per pixel, and interpolating is far faster than Math.cbrt. */
const CBRT_STEPS = 8192;
const CBRT = new Float64Array(CBRT_STEPS + 2);
for (let i = 0; i < CBRT.length; i++) CBRT[i] = Math.cbrt(i / CBRT_STEPS);

function labF(t: number): number {
  if (t <= EPSILON) return (KAPPA * t + 16) / 116;
  const p = t * CBRT_STEPS;
  const i = p | 0;
  if (i > CBRT_STEPS) return Math.cbrt(t);
  const low = CBRT[i]!;
  return low + (CBRT[i + 1]! - low) * (p - i);
}

function linearToLab(r: number, g: number, b: number, out: [number, number, number]): void {
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / WHITE_X;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / WHITE_Z;
  const fx = labF(x);
  const fy = labF(y);
  const fz = labF(z);
  out[0] = 116 * fy - 16;
  out[1] = 500 * (fx - fy);
  out[2] = 200 * (fy - fz);
}

export function srgbToLab(r: number, g: number, b: number): [number, number, number] {
  const out: [number, number, number] = [0, 0, 0];
  linearToLab(SRGB_TO_LINEAR[r] ?? 0, SRGB_TO_LINEAR[g] ?? 0, SRGB_TO_LINEAR[b] ?? 0, out);
  return out;
}

/** Convert an RGBA buffer (as from getImageData) into a preallocated Lab image. */
export function rgbaToLab(rgba: Uint8ClampedArray | Uint8Array, out: LabImage): void {
  const n = out.L.length;
  const lab: [number, number, number] = [0, 0, 0];
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    linearToLab(SRGB_TO_LINEAR[rgba[p]!]!, SRGB_TO_LINEAR[rgba[p + 1]!]!, SRGB_TO_LINEAR[rgba[p + 2]!]!, lab);
    out.L[i] = lab[0];
    out.a[i] = lab[1];
    out.b[i] = lab[2];
  }
}
