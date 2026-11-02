import { describe, expect, it } from 'vitest';
import { DICT_4X4_50_CODES, markerBits } from '../src/calibration/arucoDictionary';
import { MarkerDetector, type Corners } from '../src/calibration/markerDetector';
import { MARKER_CELLS, markerSvg } from '../src/calibration/markerPrint';
import { markerSideInCamera, searchViews, trackingView, viewToCamera } from '../src/calibration/markerViews';
import {
  MARKER_LOST_MS,
  MarkerScaleEstimator,
  markerSidePx,
  median,
  MIN_SCALE_SAMPLES,
  rulerMetersPerPixel,
  SCALE_WINDOW_MS,
} from '../src/calibration/scale';
import { solidFrame } from './helpers';

/** Gray RGBA image with a marker: white quiet zone, black square of 6 cells, data cells. */
function frameWithMarker(
  w: number,
  h: number,
  x0: number,
  y0: number,
  cellPx: number,
  id = 0,
  quarterTurns = 0,
): Uint8ClampedArray {
  const data = solidFrame(w, h, 128, 128, 128);
  const bits = markerBits(id);
  const n = MARKER_CELLS + 2; // with quiet zone
  const set = (x: number, y: number, v: number) => {
    const p = (y * w + x) * 4;
    data[p] = data[p + 1] = data[p + 2] = v;
  };
  for (let cy = 0; cy < n; cy++) {
    for (let cx = 0; cx < n; cx++) {
      let white = cx === 0 || cy === 0 || cx === n - 1 || cy === n - 1;
      if (cx >= 2 && cx < n - 2 && cy >= 2 && cy < n - 2) {
        // rotate the data grid by quarter turns
        let r = cy - 2;
        let c = cx - 2;
        for (let k = 0; k < quarterTurns; k++) [r, c] = [c, 3 - r];
        white = bits[r * 4 + c]!;
      }
      for (let y = 0; y < cellPx; y++) {
        for (let x = 0; x < cellPx; x++) set(x0 + (cx - 1) * cellPx + x, y0 + (cy - 1) * cellPx + y, white ? 255 : 0);
      }
    }
  }
  return data;
}

describe('DICT_4X4_50', () => {
  it('has 50 codes and id 0 reads 1011 0101 0011 0010', () => {
    expect(DICT_4X4_50_CODES).toHaveLength(50);
    expect(markerBits(0).map((b) => (b ? 1 : 0)).join('')).toBe('1011010100110010');
    expect(() => markerBits(50)).toThrow();
  });
});

describe('MarkerDetector', () => {
  const W = 320;
  const H = 240;
  const detector = new MarkerDetector();

  it('finds marker 0 and its black square (48 px side)', () => {
    // black square starts at (100, 60): 6 cells × 8 px = 48 px
    const corners = detector.find({ width: W, height: H, data: frameWithMarker(W, H, 100, 60, 8) });
    expect(corners).not.toBeNull();
    // corners sit on edge-pixel centers (47 px apart); the edge correction gives the true 48
    expect(markerSidePx(corners!)).toBeCloseTo(47, 1);
    expect(markerSideInCamera(corners!, { x0: 0, y0: 0, width: W, height: H, scale: 1 })).toBeCloseTo(48, 1);
    const xs = corners!.map((p) => p.x);
    const ys = corners!.map((p) => p.y);
    expect(Math.min(...xs)).toBeCloseTo(100, -0.5);
    expect(Math.max(...ys)).toBeCloseTo(108, -0.5);
  });

  it('finds it in any rotation', () => {
    for (let turns = 1; turns < 4; turns++) {
      expect(detector.find({ width: W, height: H, data: frameWithMarker(W, H, 100, 60, 8, 0, turns) })).not.toBeNull();
    }
  });

  it('ignores other markers and empty frames', () => {
    expect(detector.find({ width: W, height: H, data: frameWithMarker(W, H, 100, 60, 8, 7) })).toBeNull();
    expect(detector.find({ width: W, height: H, data: solidFrame(W, H, 128, 128, 128) })).toBeNull();
  });
});

describe('markerSvg', () => {
  it('draws the black square at the given size plus one cell of white margin', () => {
    const svg = markerSvg(100);
    const cellMm = 100 / MARKER_CELLS;
    expect(svg).toContain(`width="${100 + 2 * cellMm}mm"`);
    const whiteCells = (svg.match(/width="1" height="1" fill="#fff"/g) ?? []).length;
    expect(whiteCells).toBe(markerBits(0).filter(Boolean).length);
  });
});

const square = (side: number): Corners => [
  { x: 0, y: 0 },
  { x: side, y: 0 },
  { x: side, y: side },
  { x: 0, y: side },
];

describe('scale', () => {
  it('measures the mean side of a quad', () => {
    expect(markerSidePx(square(50))).toBe(50);
    // 3-4-5 rhombus-ish: sides 5, 5, 5, 5
    expect(markerSidePx([{ x: 0, y: 0 }, { x: 4, y: 3 }, { x: 8, y: 0 }, { x: 4, y: -3 }])).toBe(5);
  });

  it('median of odd, even and empty lists', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNaN();
  });

  it('10 cm marker at 50 px → 2 mm per pixel once enough samples arrive', () => {
    const est = new MarkerScaleEstimator(0.1);
    for (let i = 0; i < MIN_SCALE_SAMPLES - 1; i++) est.add(i * 100, 50);
    expect(est.state(400).status).toBe('searching');
    est.add(500, 50);
    const s = est.state(500);
    expect(s.status).toBe('locked');
    expect(s.metersPerPixel).toBeCloseTo(0.002, 9);
    expect(s.drift).toBe(0);
  });

  it('takes the median (one bad detection does not move it) and keeps the last scale when hidden', () => {
    const est = new MarkerScaleEstimator(0.1);
    [50, 50, 80, 50, 50, 50].forEach((side, i) => est.add(i * 100, side));
    expect(est.state(600).metersPerPixel).toBeCloseTo(0.002, 9);
    const hidden = est.state(500 + MARKER_LOST_MS + 1);
    expect(hidden.status).toBe('hidden');
    expect(hidden.metersPerPixel).toBeCloseTo(0.002, 9);
  });

  it('reports drift vs. the first lock (camera moved closer → marker 5% bigger)', () => {
    const est = new MarkerScaleEstimator(0.1);
    for (let i = 0; i < 10; i++) est.add(i * 100, 50);
    const later = 1000 + SCALE_WINDOW_MS;
    for (let i = 0; i < 10; i++) est.add(later + i * 100, 52.5);
    const s = est.state(later + 1000);
    expect(s.metersPerPixel).toBeCloseTo(0.1 / 52.5, 9);
    expect(s.drift).toBeCloseTo(50 / 52.5 - 1, 9);
  });

  it('follows a changed marker size; reset forgets everything', () => {
    const est = new MarkerScaleEstimator(0.1);
    for (let i = 0; i < 5; i++) est.add(i * 100, 50);
    est.setMarkerSize(0.12);
    expect(est.state(500).metersPerPixel).toBeCloseTo(0.0024, 9);
    est.reset();
    expect(est.state(500)).toEqual({ status: 'searching', metersPerPixel: null, sidePx: null, drift: 0 });
  });

  it('ruler: 30 cm across 300 camera px → 1 mm per pixel; too short or no length → null', () => {
    const W = 1280;
    const H = 720;
    expect(rulerMetersPerPixel({ u: 0.1, v: 0.5 }, { u: 0.1 + 300 / W, v: 0.5 }, W, H, 0.3)).toBeCloseTo(0.001, 9);
    // diagonal: 180 px across and 240 px down = 300 px
    expect(rulerMetersPerPixel({ u: 0, v: 0 }, { u: 180 / W, v: 240 / H }, W, H, 0.3)).toBeCloseTo(0.001, 9);
    expect(rulerMetersPerPixel({ u: 0.5, v: 0.5 }, { u: 0.5, v: 0.5 }, W, H, 0.3)).toBeNull();
    expect(rulerMetersPerPixel({ u: 0, v: 0 }, { u: 0.5, v: 0 }, W, H, 0)).toBeNull();
  });
});

describe('marker views', () => {
  it('searches the whole frame, then four overlapping quarters at 2×', () => {
    const views = searchViews(1280, 720);
    expect(views[0]).toEqual({ x0: 0, y0: 0, width: 1280, height: 720, scale: 1 });
    expect(views.slice(1)).toEqual([
      { x0: 0, y0: 0, width: 768, height: 432, scale: 2 },
      { x0: 512, y0: 0, width: 768, height: 432, scale: 2 },
      { x0: 0, y0: 288, width: 768, height: 432, scale: 2 },
      { x0: 512, y0: 288, width: 768, height: 432, scale: 2 },
    ]);
    // every point of the frame is in some quarter, at least 256 px from that quarter's inner edges
    for (const [x, y] of [[640, 360], [100, 700], [1279, 0]] as const) {
      expect(views.slice(1).some((v) => x >= v.x0 && x < v.x0 + v.width && y >= v.y0 && y < v.y0 + v.height)).toBe(true);
    }
  });

  it('tracks a small marker in an enlarged crop around it, clamped to the frame', () => {
    const corners: Corners = [
      { x: 100, y: 100 },
      { x: 140, y: 100 },
      { x: 140, y: 140 },
      { x: 100, y: 140 },
    ];
    const v = trackingView(corners, 1280, 720);
    expect(v.scale).toBe(2); // 40 px side → enlarged to 80
    expect(v.x0).toBe(20); // 100 − max(80, 1.5 × 40)
    expect(v.y0).toBe(20);
    expect(v.width).toBe(200);
    const edge = trackingView(corners.map((p) => ({ x: p.x - 90, y: p.y })) as unknown as Corners, 1280, 720);
    expect(edge.x0).toBe(0);
    const big = trackingView(corners.map((p) => ({ x: p.x * 3, y: p.y * 3 })) as unknown as Corners, 1280, 720);
    expect(big.scale).toBe(1);
  });

  it('maps view corners back to camera pixels and corrects the side for the zoom', () => {
    const view = { x0: 512, y0: 288, width: 768, height: 432, scale: 2 };
    const inView: Corners = [
      { x: 100, y: 50 },
      { x: 159, y: 50 },
      { x: 159, y: 109 },
      { x: 100, y: 109 },
    ];
    expect(viewToCamera(inView, view)[0]).toEqual({ x: 562, y: 313 });
    expect(markerSideInCamera(inView, view)).toBe(30); // (59 + 1) / 2
  });
});
