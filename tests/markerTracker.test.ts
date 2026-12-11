import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Corners } from '../src/calibration/markerDetector';
import { alignByMarker, type Alignment } from '../src/vision/alignment';
import type { Point } from '../src/metrics/targetRecorder';

/** The marker in camera pixels: an 80 px square centred at (640, 500). */
const TRUE_CORNERS: Corners = [
  { x: 600, y: 460 },
  { x: 680, y: 460 },
  { x: 680, y: 540 },
  { x: 600, y: 540 },
];

/** What the fake canvas was last asked to draw: source rect → canvas size. */
let drawn = { sx: 0, sy: 0, sw: 1, sh: 1, cw: 1, ch: 1 };
/** Scripted detector: false = this run misses the marker. */
let seen = true;

vi.mock('../src/calibration/markerDetector', () => ({
  MarkerDetector: class {
    find(): Corners | null {
      if (!seen) return null;
      const map = (p: { x: number; y: number }) => ({
        x: ((p.x - drawn.sx) * drawn.cw) / drawn.sw,
        y: ((p.y - drawn.sy) * drawn.ch) / drawn.sh,
      });
      return [map(TRUE_CORNERS[0]), map(TRUE_CORNERS[1]), map(TRUE_CORNERS[2]), map(TRUE_CORNERS[3])];
    }
  },
}));

const { MarkerTracker } = await import('../src/calibration/markerTracker');

beforeAll(() => {
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      drawImage: (_v: unknown, sx: number, sy: number, sw: number, sh: number, _dx: number, _dy: number, cw: number, ch: number) => {
        drawn = { sx, sy, sw, sh, cw, ch };
      },
      getImageData: () => ({}),
    }),
  };
  vi.stubGlobal('document', { createElement: () => canvas });
});
afterAll(() => vi.unstubAllGlobals());

function center(c: Corners | null): Point | null {
  if (!c) return null;
  return { x: (c[0].x + c[1].x + c[2].x + c[3].x) / 4, y: (c[0].y + c[1].y + c[2].y + c[3].y) / 4 };
}

describe('MarkerTracker keeps the marker centre through missed detections', () => {
  it('a target from another session stays aligned while the scale is still known', () => {
    const video = { videoWidth: 1280, videoHeight: 720 } as HTMLVideoElement;
    const tracker = new MarkerTracker(0.1);
    // Target saved in another session: camera farther away (scale 1.25 mm/px vs today's), marker elsewhere.
    const savedCenter: Point = { x: 600, y: 480 };
    const savedMpp = 0.1 / 64;
    let t = 0;
    seen = true;
    for (let i = 0; i < 8; i++, t += 100) tracker.process(video, t);
    const locked = tracker.reading(t);
    expect(locked.status).toBe('locked');
    const liveCenter = center(locked.corners);
    expect(liveCenter).not.toBeNull();
    const aligned: Alignment = alignByMarker(savedCenter, liveCenter, savedMpp, locked.metersPerPixel, 0.5);
    expect(aligned.scale).not.toBe(1);

    // A few missed detections (blur, a hand passing): the scale is still locked or hidden.
    seen = false;
    for (let i = 0; i < 4; i++, t += 100) {
      tracker.process(video, t);
      const r = tracker.reading(t);
      expect(r.status).not.toBe('searching');
      const c = center(r.corners);
      expect(c).not.toBeNull();
      expect(c!.x).toBeCloseTo(liveCenter!.x, 6);
      expect(c!.y).toBeCloseTo(liveCenter!.y, 6);
      const a = alignByMarker(savedCenter, c, savedMpp, r.metersPerPixel, 0.5);
      expect(a.scale).toBeCloseTo(aligned.scale, 9);
      expect(a.dx).toBeCloseTo(aligned.dx, 6);
      expect(a.dy).toBeCloseTo(aligned.dy, 6);
    }
    // Long gone (hidden): the last centre is still the best guess.
    t += 2000;
    tracker.process(video, t);
    const hidden = tracker.reading(t);
    expect(hidden.status).toBe('hidden');
    expect(center(hidden.corners)).not.toBeNull();

    // Found again: tracking resumes from the search.
    seen = true;
    for (let i = 0; i < 12; i++, t += 500) tracker.process(video, t);
    expect(tracker.reading(t).status).toBe('locked');
  });

  it('after a reset there is no centre until the marker is found again', () => {
    const video = { videoWidth: 1280, videoHeight: 720 } as HTMLVideoElement;
    const tracker = new MarkerTracker(0.1);
    let t = 0;
    seen = true;
    for (let i = 0; i < 8; i++, t += 100) tracker.process(video, t);
    expect(tracker.reading(t).corners).not.toBeNull();
    tracker.reset();
    seen = false;
    tracker.process(video, t + 600);
    const r = tracker.reading(t + 600);
    expect(r.status).toBe('searching');
    expect(r.corners).toBeNull();
  });
});
