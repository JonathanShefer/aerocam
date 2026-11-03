import { describe, expect, it } from 'vitest';
import {
  AutoTuner,
  CANDIDATE_FLOOR_FACTORS,
  candidateScore,
  DistanceHistogram,
  EmptySceneCalibrator,
  FLOOR_MARGIN,
  HALO_PENALTY,
  haloArea,
  MAX_FLOOR,
  MIN_FLOOR,
  pickBestCandidate,
  riderZone,
  scoreBackgroundMask,
} from '../src/vision/autoTune';
import { BackgroundPlateBuilder, type BackgroundPlate } from '../src/vision/backgroundModel';
import { createLabImage, type LabImage } from '../src/vision/colorSpace';
import { fullFrame } from '../src/vision/roi';
import { SegmentationBuffers } from '../src/vision/segmentFrame';
import { emptyMask, fillRect } from './helpers';

const W = 40;
const H = 30;
const N = W * H;

function uniformLab(L: number, a = 0, b = 0): LabImage {
  const lab = createLabImage(N);
  lab.L.fill(L);
  lab.a.fill(a);
  lab.b.fill(b);
  return lab;
}

function flatPlate(L = 50): BackgroundPlate {
  const builder = new BackgroundPlateBuilder(W, H);
  builder.addFrame(uniformLab(L));
  return builder.build();
}

/** Lab frame with a rectangle shifted in L (rider or shadow). */
function paintL(lab: LabImage, x0: number, y0: number, x1: number, y1: number, L: number): LabImage {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) lab.L[y * W + x] = L;
  return lab;
}

describe('DistanceHistogram', () => {
  it('returns the upper edge of the bin where the share is reached', () => {
    const h = new DistanceHistogram(200, 0.1);
    for (let i = 0; i < 1000; i++) h.add((i + 0.5) * 0.1); // one value per bin, 0..100
    expect(h.count).toBe(1000);
    expect(h.percentile(0.5)).toBeCloseTo(50, 6);
    expect(h.percentile(1)).toBeCloseTo(100, 6);
  });

  it('is 0 when empty and clamps huge distances into the last bin', () => {
    const h = new DistanceHistogram(10, 1);
    expect(h.percentile(0.5)).toBe(0);
    h.add(500);
    expect(h.percentile(1)).toBe(10);
  });
});

describe('EmptySceneCalibrator', () => {
  it('sets the floor just above the empty-scene noise (known chroma noise → known floor)', () => {
    const plate = flatPlate();
    const cal = new EmptySceneCalibrator([0.25, 0.8]);
    const frame = uniformLab(50);
    frame.a[0] = 8; // one noisy pixel, distance 8 for every weight
    cal.addFrame(frame, plate, fullFrame(W, H));
    expect(cal.frameCount).toBe(1);
    const expected = 8.1 * FLOOR_MARGIN; // upper edge of the 8.0–8.1 bin
    for (const f of cal.floors()) expect(f).toBeCloseTo(expected, 3);
  });

  it('lightness noise raises the floor more for heavier lightness weights', () => {
    const plate = flatPlate();
    const cal = new EmptySceneCalibrator([0.25, 0.4, 0.6, 0.8]);
    cal.addFrame(paintL(uniformLab(50), 0, 0, W, 3, 70), plate, fullFrame(W, H)); // top rows +20 L
    const floors = cal.floors();
    for (let k = 1; k < floors.length; k++) expect(floors[k]!).toBeGreaterThan(floors[k - 1]!);
    // dL ≈ 20 → distance ≈ 20·w, then × margin (one 0.1 bin of rounding)
    expect(floors[3]!).toBeCloseTo(20 * 0.8 * FLOOR_MARGIN, 0);
  });

  it('clamps the floor to its allowed range', () => {
    const plate = flatPlate();
    const quiet = new EmptySceneCalibrator([0.4]);
    quiet.addFrame(uniformLab(50), plate, fullFrame(W, H));
    expect(quiet.floors()).toEqual([MIN_FLOOR]);
    const loud = new EmptySceneCalibrator([0.4]);
    loud.addFrame(uniformLab(50, 100), plate, fullFrame(W, H));
    expect(loud.floors()).toEqual([MAX_FLOOR]);
  });

  it('adds raised-floor candidates after the measured ones', () => {
    const cal = new EmptySceneCalibrator([0.4]);
    cal.addFrame(uniformLab(50), flatPlate(), fullFrame(W, H));
    expect(cal.candidates([1, 2])).toEqual([
      { lightnessWeight: 0.4, minColorDistance: MIN_FLOOR },
      { lightnessWeight: 0.4, minColorDistance: 2 * MIN_FLOOR },
    ]);
  });

  it('pairs each weight with its floor', () => {
    const cal = new EmptySceneCalibrator([0.25, 0.6]);
    cal.addFrame(uniformLab(50), flatPlate(), fullFrame(W, H));
    expect(cal.candidates()).toEqual([
      { lightnessWeight: 0.25, minColorDistance: MIN_FLOOR },
      { lightnessWeight: 0.6, minColorDistance: MIN_FLOOR },
    ]);
  });
});

describe('riderZone', () => {
  it('widens the person box 0.6× sideways, 15% up, down to the frame bottom', () => {
    const w = 100;
    const h = 80;
    const person = fillRect(emptyMask(w, h), w, 40, 20, 60, 60); // 20 × 40 box
    expect(riderZone(person, w, h)).toEqual({ x0: 28, y0: 14, x1: 72, y1: 80 });
  });

  it('clamps to the frame and is null without a person', () => {
    const w = 100;
    const h = 80;
    expect(riderZone(emptyMask(w, h), w, h)).toBeNull();
    const edge = fillRect(emptyMask(w, h), w, 0, 0, 20, 40);
    expect(riderZone(edge, w, h)).toEqual({ x0: 0, y0: 0, x1: 32, y1: 80 });
  });
});

describe('scoreBackgroundMask', () => {
  it('measures recall on the person and false positives outside the zone', () => {
    const person = fillRect(emptyMask(W, H), W, 10, 5, 30, 25); // 400 px
    const background = fillRect(emptyMask(W, H), W, 10, 5, 20, 25); // left half of the person: 200 px
    fillRect(background, W, 32, 0, 36, 10); // 40 px outside the zone (x ≥ 30, y < 2)
    fillRect(background, W, 10, 26, 14, 30); // inside the zone (below the person): not counted
    const zone = { x0: 5, y0: 2, x1: 35, y1: H };
    const s = scoreBackgroundMask(background, person, zone, W, H);
    expect(s.recall).toBeCloseTo(0.5, 9);
    // outside the zone: x 35..36 for y 0..10 (10 px) + x 32..36 for y 0..2 minus overlap (6 px) = 16 px
    expect(s.falsePositive).toBeCloseTo(16 / 400, 9);
  });

  it('counts a halo beside the head and shoulders, not along the body edge or lower down', () => {
    const w = 100;
    const h = 80;
    const person = fillRect(emptyMask(w, h), w, 40, 10, 60, 70); // rows 10..69: head band ends at row 31
    const background = fillRect(emptyMask(w, h), w, 40, 10, 60, 70);
    fillRect(background, w, 65, 12, 70, 22); // 50 px beside the head, 5+ px from the person
    fillRect(background, w, 60, 40, 63, 50); // edge at body height: neither halo nor outside
    const near = emptyMask(w, h);
    const halo = haloArea(person, w, h, near, emptyMask(w, h))!;
    expect(halo.maxRow).toBeCloseTo(10 + 0.35 * 60, 9);
    const zone = riderZone(person, w, h)!;
    const s = scoreBackgroundMask(background, person, zone, w, h, halo);
    expect(s.halo).toBeCloseTo(50 / 1200, 9);
    expect(s.falsePositive).toBe(0);
    expect(candidateScore(s)).toBeCloseTo(1 - HALO_PENALTY * (50 / 1200), 9);
  });

  it('scores zero with no person', () => {
    expect(scoreBackgroundMask(emptyMask(W, H), emptyMask(W, H), fullFrame(W, H), W, H)).toEqual({
      recall: 0,
      falsePositive: 0,
      halo: 0,
    });
  });
});

describe('pickBestCandidate', () => {
  const a = { lightnessWeight: 0.25, minColorDistance: 5 };
  const b = { lightnessWeight: 0.6, minColorDistance: 9 };

  it('picks recall − 4 × false positive, ties to the earlier candidate', () => {
    expect(
      pickBestCandidate([
        { candidate: a, score: { recall: 0.8, falsePositive: 0 } },
        { candidate: b, score: { recall: 1, falsePositive: 0.1 } }, // 0.6
      ]),
    ).toBe(a);
    expect(
      pickBestCandidate([
        { candidate: a, score: { recall: 0.9, falsePositive: 0 } },
        { candidate: b, score: { recall: 0.9, falsePositive: 0 } },
      ]),
    ).toBe(a);
    expect(
      pickBestCandidate([
        { candidate: a, score: { recall: 0.5, falsePositive: 0 } },
        { candidate: b, score: { recall: 0.95, falsePositive: 0.01 } },
      ]),
    ).toBe(b);
  });

  it('returns null for no candidates', () => {
    expect(pickBestCandidate([])).toBeNull();
  });
});

describe('AutoTuner', () => {
  const params = { sensitivity: 3, minColorDistance: 10, lightnessWeight: 0.4, cleanupRadius: 0, maxHoleFraction: 0 };
  const roi = fullFrame(W, H);

  // Empty scene: one pixel with chroma noise 8 → floor ≈ 9.3 for every weight.
  function emptyFrame(): LabImage {
    const f = uniformLab(50);
    f.a[0] = 8;
    return f;
  }

  // Gray rider, 30 L darker than the wall, with a floor shadow (−20 L) along the bottom
  // that runs past the rider zone. Only weight 0.4 catches the rider but not the shadow:
  //   0.25: rider 7.4 < floor → recall 0;  0.4: rider 11.9, shadow 8.1 → perfect;
  //   0.6/0.8: shadow caught (connected to the rider, outside the zone) → penalty.
  const riderBox = { x0: 16, y0: 8, x1: 24, y1: H };
  function riderFrame(): LabImage {
    const f = uniformLab(50);
    paintL(f, 0, 26, W, H, 30); // shadow
    paintL(f, riderBox.x0, riderBox.y0, riderBox.x1, riderBox.y1, 80); // rider
    return f;
  }
  const riderMask = fillRect(emptyMask(W, H), W, riderBox.x0, riderBox.y0, riderBox.x1, riderBox.y1);

  function tunedThroughStage1(): { tuner: AutoTuner; plate: BackgroundPlate; buf: SegmentationBuffers } {
    const tuner = new AutoTuner();
    const plate = flatPlate();
    const buf = new SegmentationBuffers(W, H);
    tuner.start();
    for (let i = 0; i < 15; i++) tuner.addEmptyFrame(emptyFrame(), plate, roi);
    return { tuner, plate, buf };
  }

  it('walks idle → checking-empty → waiting-for-rider and offers the stage 1 result', () => {
    const tuner = new AutoTuner();
    expect(tuner.state().phase).toBe('idle');
    tuner.start();
    expect(tuner.checkingEmptyScene).toBe(true);
    const plate = flatPlate();
    for (let i = 0; i < 14; i++) tuner.addEmptyFrame(emptyFrame(), plate, roi);
    expect(tuner.state()).toMatchObject({ phase: 'checking-empty' });
    expect(tuner.state().progress).toBeCloseTo(14 / 15, 9);
    tuner.addEmptyFrame(emptyFrame(), plate, roi);
    expect(tuner.state().phase).toBe('waiting-for-rider');
    const first = tuner.takeResult();
    expect(first?.lightnessWeight).toBe(0.4);
    expect(first?.minColorDistance).toBeCloseTo(8.1 * FLOOR_MARGIN, 3);
    expect(tuner.takeResult()).toBeNull(); // only once
  });

  it('picks the weight that catches the rider but not the shadow', () => {
    const { tuner, plate, buf } = tunedThroughStage1();
    tuner.takeResult();
    for (let i = 0; i < 15; i++) tuner.addRiderFrame(riderFrame(), plate, riderMask, params, roi, buf);
    expect(tuner.state().phase).toBe('tuning');
    for (let i = 0; i < 8 * 4 * CANDIDATE_FLOOR_FACTORS.length; i++) tuner.addRiderFrame(riderFrame(), plate, riderMask, params, roi, buf);
    expect(tuner.state().phase).toBe('tuned');
    const best = tuner.takeResult();
    expect(best?.lightnessWeight).toBe(0.4);
    expect(best?.minColorDistance).toBeCloseTo(8.1 * FLOOR_MARGIN, 3);
  });

  it('keeps waiting while the person is too small, and restarts the count when they leave', () => {
    const { tuner, plate, buf } = tunedThroughStage1();
    const tiny = fillRect(emptyMask(W, H), W, 0, 0, 4, 5); // 20 px < 2% of 1200
    for (let i = 0; i < 30; i++) tuner.addRiderFrame(riderFrame(), plate, tiny, params, roi, buf);
    expect(tuner.state().phase).toBe('waiting-for-rider');
    for (let i = 0; i < 14; i++) tuner.addRiderFrame(riderFrame(), plate, riderMask, params, roi, buf);
    tuner.addRiderFrame(riderFrame(), plate, tiny, params, roi, buf);
    expect(tuner.state()).toMatchObject({ phase: 'waiting-for-rider', progress: 0 });
  });

  it('stops after stage 1 without a person mask', () => {
    const { tuner, plate, buf } = tunedThroughStage1();
    tuner.addRiderFrame(riderFrame(), plate, null, params, roi, buf);
    expect(tuner.state().phase).toBe('tuned');
    expect(tuner.state().result?.lightnessWeight).toBe(0.4);
  });

  it('retune waits for the rider again and re-offers the last result; reset forgets all', () => {
    const { tuner, plate, buf } = tunedThroughStage1();
    tuner.takeResult();
    tuner.addRiderFrame(riderFrame(), plate, null, params, roi, buf);
    tuner.retune();
    expect(tuner.state().phase).toBe('waiting-for-rider');
    expect(tuner.takeResult()?.lightnessWeight).toBe(0.4);
    tuner.reset();
    expect(tuner.state()).toEqual({ phase: 'idle', progress: 0, result: null });
    tuner.retune(); // nothing to retune without stage 1
    expect(tuner.state().phase).toBe('idle');
  });
});
