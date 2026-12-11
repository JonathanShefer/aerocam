import { describe, expect, it } from 'vitest';
import { cueDue, dominantZone, formatDuration, HoldTracker, MAX_STEP_MS, STRIP_MS, STRIP_STEP_MS } from '../src/metrics/holdTracker';
import { ABSENT_DELTA, grownBy, NEW_BEST_MS, TrainingController, type TrainingFrame, type TrainingTarget } from '../src/metrics/training';
import { steadiness, TargetRecorder, TARGET_RECORD_MS, type FrameSample } from '../src/metrics/targetRecorder';
import { classifyDelta, targetDelta, ZoneClassifier, type TargetArea } from '../src/metrics/zones';
import { countForeground } from '../src/vision/maskOps';
import { excessOverTarget, maskOutline, warpMask } from '../src/vision/targetMask';
import { alignByMarker, IDENTITY, translation } from '../src/vision/alignment';
import { bestTimeMs, emptyMask, fillRect, machineBusy } from './helpers';

const T = { yellowAbove: 0.02, redAbove: 0.05 };

describe('zones', () => {
  it('classifies the delta vs target, smaller is always green', () => {
    expect(classifyDelta(-0.3, T)).toBe('green');
    expect(classifyDelta(0, T)).toBe('green');
    expect(classifyDelta(0.02, T)).toBe('green');
    expect(classifyDelta(0.021, T)).toBe('yellow');
    expect(classifyDelta(0.05, T)).toBe('yellow');
    expect(classifyDelta(0.051, T)).toBe('red');
  });

  const target: TargetArea = { areaPx: 100_000, areaM2: 0.4, cameraWidth: 1280, cameraHeight: 720 };

  it('uses m² when both sides are calibrated', () => {
    // 0.002 m/px → 1 px = 4e-6 m²; 105,000 px = 0.42 m² = +5% vs 0.40
    const d = targetDelta(105_000, 0.002, 1280, 720, target);
    expect(d?.basis).toBe('m2');
    expect(d?.delta).toBeCloseTo(0.05, 10);
  });

  it('falls back to pixels at the same resolution, none otherwise', () => {
    const d = targetDelta(103_000, null, 1280, 720, target);
    expect(d).toEqual({ basis: 'px', delta: expect.closeTo(0.03, 10) as number });
    expect(targetDelta(103_000, null, 640, 480, target)).toBeNull();
    expect(targetDelta(103_000, 0.002, 1280, 720, { ...target, areaM2: null })?.basis).toBe('px');
  });
});

describe('HoldTracker', () => {
  /** Feed `seconds` of one zone at 10 Hz. */
  function feed(h: HoldTracker, start: number, seconds: number, zone: 'green' | 'yellow' | 'red' | null): number {
    let t = start;
    for (let i = 0; i < seconds * 10; i++) {
      t += 100;
      h.add(t, zone);
    }
    return t;
  }

  it('counts time per zone and the green share', () => {
    const h = new HoldTracker();
    h.add(0, 'green');
    let t = feed(h, 0, 30, 'green');
    t = feed(h, t, 6, 'yellow');
    feed(h, t, 4, 'red');
    const s = h.summary();
    expect(s.greenMs).toBe(30_000);
    expect(s.yellowMs).toBe(6_000);
    expect(s.redMs).toBe(4_000);
    expect(s.activeMs).toBe(40_000);
    expect(s.greenShare).toBeCloseTo(0.75, 10);
    expect(s.inPositionShare).toBeCloseTo(0.9, 10);
  });

  it('splits time by position and colours base bar cells apart', () => {
    const h = new HoldTracker();
    h.add(0, 'green');
    let t = 0;
    for (let i = 0; i < 20; i++) h.add((t += 100), 'green');
    for (let i = 0; i < 30; i++) h.add((t += 100), null, 'basebar');
    for (let i = 0; i < 10; i++) h.add((t += 100), null, 'climb');
    const s = h.summary();
    expect(s.kindMs).toEqual({ aero: 2000, basebar: 3000, climb: 1000 });
    expect(s.activeMs).toBe(2000);
    expect(h.stripCells()).toEqual(['green', 'green', 'basebar', 'basebar', 'basebar', 'climb']);
  });

  it('reports no in-position share before anything is counted', () => {
    const h = new HoldTracker();
    h.add(0, null);
    feed(h, 0, 5, null);
    expect(h.summary().inPositionShare).toBe(0);
  });

  it('tracks current and best green streaks and time out of green', () => {
    const h = new HoldTracker();
    h.add(0, 'green');
    let t = feed(h, 0, 20, 'green');
    t = feed(h, t, 3, 'yellow');
    expect(h.summary().outOfGreenMs).toBe(3_000);
    expect(h.summary().currentGreenStreakMs).toBe(0);
    t = feed(h, t, 10, 'green');
    const s = h.summary();
    expect(s.currentGreenStreakMs).toBe(10_000);
    expect(s.bestGreenStreakMs).toBe(20_000);
    expect(s.outOfGreenMs).toBe(0);
  });

  it('stops the clocks while paused and caps long gaps', () => {
    const h = new HoldTracker();
    h.add(0, 'green');
    let t = feed(h, 0, 5, 'green');
    t = feed(h, t, 60, null);
    expect(h.summary().paused).toBe(true);
    expect(h.summary().activeMs).toBe(5_000);
    h.add(t + 10_000, 'green'); // tab was hidden for 10 s
    expect(h.summary().greenMs).toBe(5_000 + MAX_STEP_MS);
  });

  it('keeps a per-second strip of the last 5 minutes', () => {
    const h = new HoldTracker();
    h.add(0, 'green');
    let t = feed(h, 0, 3, 'green');
    t = feed(h, t, 2, 'red');
    feed(h, t, 2, null);
    expect(h.stripCells()).toEqual(['green', 'green', 'green', 'red', 'red', null, null]);
    const long = new HoldTracker();
    long.add(0, 'green');
    feed(long, 0, 400, 'green');
    expect(long.stripCells().length).toBe(STRIP_MS / STRIP_STEP_MS);
  });

  it('picks the dominant zone per cell, ties to the worse one', () => {
    expect(dominantZone({ green: 0, yellow: 0, red: 0 })).toBeNull();
    expect(dominantZone({ green: 600, yellow: 400, red: 0 })).toBe('green');
    expect(dominantZone({ green: 500, yellow: 500, red: 0 })).toBe('yellow');
    expect(dominantZone({ green: 300, yellow: 300, red: 400 })).toBe('red');
  });

  it('cues after N s out of green, then every N s', () => {
    expect(cueDue(4_900, Infinity, 5_000)).toBe(false);
    expect(cueDue(5_000, Infinity, 5_000)).toBe(true);
    expect(cueDue(7_000, 2_000, 5_000)).toBe(false);
    expect(cueDue(10_000, 5_000, 5_000)).toBe(true);
  });

  describe('green streak ends on breaks, other positions and long pauses', () => {
    function run(h: HoldTracker, t: number, seconds: number, zone: 'green' | null, kind: 'aero' | 'basebar' | 'climb' | null = zone === null ? null : 'aero', onBreak = false): number {
      for (let i = 0; i < seconds * 10; i++) h.add((t += 100), zone, kind, onBreak);
      return t;
    }

    it('a break ends the streak', () => {
      const h = new HoldTracker();
      h.add(0, 'green');
      let t = run(h, 0, 10, 'green');
      t = run(h, t, 1, null, null, true);
      run(h, t, 5, 'green');
      expect(h.summary().currentGreenStreakMs).toBe(5_000);
      expect(h.summary().bestGreenStreakMs).toBe(10_000);
    });

    it('climbing or the base bar ends the streak', () => {
      for (const kind of ['climb', 'basebar'] as const) {
        const h = new HoldTracker();
        h.add(0, 'green');
        let t = run(h, 0, 10, 'green');
        t = run(h, t, 1, null, kind);
        run(h, t, 5, 'green');
        expect(h.summary().currentGreenStreakMs).toBe(5_000);
      }
    });

    it('out of frame longer than 3 s ends it; a shorter dropout is forgiven', () => {
      const long = new HoldTracker();
      long.add(0, 'green');
      let t = run(long, 0, 10, 'green');
      t = run(long, t, 5, null);
      run(long, t, 5, 'green');
      expect(long.summary().currentGreenStreakMs).toBe(5_000);
      const short = new HoldTracker();
      short.add(0, 'green');
      t = run(short, 0, 10, 'green');
      t = run(short, t, 2, null);
      run(short, t, 5, 'green');
      expect(short.summary().currentGreenStreakMs).toBe(15_000);
    });
  });

  it('formats durations', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(65_900)).toBe('1:05');
    expect(formatDuration(3_725_000)).toBe('1:02:05');
  });
});

describe('target masks', () => {
  const w = 100;
  const h = 100;

  it('counts live pixels outside the target, with a shift', () => {
    const target = fillRect(emptyMask(w, h), w, 20, 20, 60, 60); // 40×40
    const live = fillRect(emptyMask(w, h), w, 20, 10, 60, 60); // 10 rows higher: head up
    const out = emptyMask(w, h);
    expect(excessOverTarget(live, target, w, h, IDENTITY, out)).toBe(400);
    expect(countForeground(out)).toBe(400);
    // Same live shape shifted right by 5: the target moved with the marker → nothing extra.
    const moved = fillRect(emptyMask(w, h), w, 25, 20, 65, 60);
    expect(excessOverTarget(moved, target, w, h, translation(5, 0), out)).toBe(0);
    expect(excessOverTarget(moved, target, w, h, IDENTITY, out)).toBe(200);
  });

  it('finds the outline of a rectangle', () => {
    const m = fillRect(emptyMask(w, h), w, 10, 10, 20, 20); // 10×10 → 36 edge px
    const out = emptyMask(w, h);
    expect(maskOutline(m, w, h, out)).toBe(36);
  });

  it('shifts a mask and clips at the frame', () => {
    const m = fillRect(emptyMask(w, h), w, 90, 0, 100, 10); // 100 px
    const out = emptyMask(w, h);
    warpMask(m, w, h, translation(5, 2), out);
    expect(countForeground(out)).toBe(5 * 10); // 5 columns fall off the right edge
    expect(alignByMarker({ x: 100, y: 100 }, { x: 120, y: 90 }, null, null, 0.5)).toEqual({ scale: 1, dx: 10, dy: -5 });
    expect(alignByMarker(null, { x: 1, y: 1 }, 0.001, 0.001, 0.5)).toEqual(IDENTITY);
  });

  it('scales a saved mask about the marker when the camera stands closer', () => {
    // Saved at 1.5 mm/px, now 1.0 mm/px: everything looks 1.5× bigger, anchored at the marker.
    const a = alignByMarker({ x: 100, y: 100 }, { x: 120, y: 90 }, 0.0015, 0.001, 0.5);
    expect(a.scale).toBeCloseTo(1.5, 10);
    expect(a.dx).toBeCloseTo((120 - 150) * 0.5, 10);
    expect(a.dy).toBeCloseTo((90 - 150) * 0.5, 10);
    // A 10×10 square becomes 15×15 = 225 px.
    const m = fillRect(emptyMask(w, h), w, 20, 20, 30, 30);
    const out = emptyMask(w, h);
    warpMask(m, w, h, { scale: 1.5, dx: 0, dy: 0 }, out);
    expect(countForeground(out)).toBe(225);
    // A silly scale ratio (wrong reading) is ignored: translation only.
    expect(alignByMarker({ x: 0, y: 0 }, { x: 0, y: 0 }, 0.004, 0.001, 1).scale).toBe(1);
  });
});

function sample(t: number, areaPx: number, silhouette: Uint8Array, extra: Partial<FrameSample> = {}): FrameSample {
  return {
    t,
    areaPx,
    metersPerPixel: 0.002,
    cameraWidth: 1280,
    cameraHeight: 720,
    silhouette,
    maskWidth: 100,
    maskHeight: 100,
    markerCenter: { x: 640, y: 500 },
    splitRow: null,
    ...extra,
  };
}

describe('TargetRecorder', () => {
  it('stores median area, m², scale and the majority mask after 15 s', () => {
    const r = new TargetRecorder();
    r.start();
    const steady = fillRect(emptyMask(100, 100), 100, 20, 20, 70, 70); // 2,500 px
    const flicker = fillRect(emptyMask(100, 100), 100, 20, 10, 70, 70); // +500 px sometimes
    let t = 0;
    for (let i = 0; t < TARGET_RECORD_MS; i++) {
      t = i * 100;
      // Legs move: area alternates 100,000 / 104,000 but the median follows 100,000 (2 of 3 frames).
      const odd = i % 3 === 2;
      r.add(sample(t, odd ? 104_000 : 100_000, odd ? flicker : steady));
    }
    const res = r.takeResult();
    expect(res).not.toBeNull();
    expect(res!.areaPx).toBe(100_000);
    expect(res!.areaM2).toBeCloseTo(0.4, 10);
    expect(res!.metersPerPixel).toBe(0.002);
    expect(countForeground(res!.mask)).toBe(2_500); // flicker in < half the frames
    expect(res!.markerCenter).toEqual({ x: 640, y: 500 });
    expect(r.takeResult()).toBeNull();
  });

  it('leaves m² out when not calibrated, and fails when nothing was seen', () => {
    const r = new TargetRecorder(1_000);
    r.start();
    const m = fillRect(emptyMask(100, 100), 100, 0, 0, 10, 10);
    for (let t = 0; t <= 1_000; t += 100) r.add(sample(t, 5_000, m, { metersPerPixel: null, markerCenter: null }));
    const res = r.takeResult()!;
    expect(res.areaM2).toBeNull();
    expect(res.markerCenter).toBeNull();

    r.start();
    for (let t = 0; t <= 1_000; t += 100) r.add(sample(t, 0, emptyMask(100, 100)));
    expect(r.state().status).toBe('failed');
  });

  it('fails when the resolution changes mid-recording', () => {
    const r = new TargetRecorder(1_000);
    r.start();
    const m = emptyMask(100, 100);
    r.add(sample(0, 10, m));
    r.add(sample(100, 10, m, { cameraWidth: 640 }));
    expect(r.state().status).toBe('failed');
  });
});

describe('TrainingController', () => {
  const mask = fillRect(emptyMask(100, 100), 100, 20, 20, 70, 70);
  const target: TrainingTarget = {
    areaPx: 100_000,
    areaM2: 0.4,
    cameraWidth: 1280,
    cameraHeight: 720,
    mask,
    maskWidth: 100,
    maskHeight: 100,
    metersPerPixel: null,
    markerCenter: { x: 640, y: 500 },
    upper: null,
  };
  const frame = (t: number, smoothedPx: number): TrainingFrame => ({ ...sample(t, smoothedPx, mask), smoothedPx });

  it('is paused without a target', () => {
    const c = new TrainingController(T);
    expect(c.update(frame(0, 100_000)).zone).toBeNull();
  });

  it('judges the smoothed area: green, yellow, red, paused when out of frame', () => {
    const c = new TrainingController(T);
    c.setTarget(target);
    expect(c.update(frame(0, 101_000)).zone).toBe('green');
    expect(c.update(frame(100, 103_000)).zone).toBe('yellow');
    expect(c.update(frame(200, 110_000)).zone).toBe('red');
    expect(c.update(frame(300, 20_000)).zone).toBeNull();
    const r = c.update(frame(400, 100_000));
    expect(r.delta?.basis).toBe('m2');
    expect(r.excessPx).toBe(0);
    expect(c.outlineMask()).not.toBeNull();
  });

  it('does not count the hold while recording a new target', () => {
    const c = new TrainingController(T);
    c.setTarget(target);
    c.startRecording();
    expect(c.update(frame(0, 100_000)).zone).toBeNull();
    expect(c.reading().recorder.status).toBe('recording');
  });

  it('pauses the clocks on a break and ends it after 2 s back in green', () => {
    const c = new TrainingController(T);
    c.setTarget(target);
    c.update(frame(0, 100_000));
    c.update(frame(100, 100_000));
    c.setBreak(true);
    // Sitting up on a break: red, but not counted.
    let t = 100;
    for (let i = 0; i < 50; i++) {
      t += 100;
      const r = c.update(frame(t, 120_000));
      expect(r.zone).toBeNull();
      expect(r.onBreak).toBe(true);
    }
    expect(c.reading().hold.redMs).toBe(0);
    // Back in green: still on break for 2 s, then counting again.
    for (let i = 0; i < 19; i++) c.update(frame((t += 100), 100_000));
    expect(c.reading().onBreak).toBe(true);
    const r = c.update(frame((t += 100), 100_000));
    expect(r.onBreak).toBe(false);
    expect(r.zone).toBe('green');
    expect(c.isOnBreak).toBe(false);
  });

  it('restarts the 2 s count when the position slips during a break', () => {
    const c = new TrainingController(T);
    c.setTarget(target);
    c.update(frame(0, 100_000));
    c.setBreak(true);
    let t = 0;
    for (let i = 0; i < 15; i++) c.update(frame((t += 100), 100_000));
    c.update(frame((t += 100), 120_000));
    for (let i = 0; i < 15; i++) c.update(frame((t += 100), 100_000));
    expect(c.reading().onBreak).toBe(true);
    c.setBreak(false);
    expect(c.update(frame((t += 100), 120_000)).zone).toBe('red');
  });
});

describe('position kinds', () => {
  const aeroMask = fillRect(emptyMask(100, 100), 100, 30, 30, 70, 90);
  // Base bar: hands wide, torso higher.
  const baseMask = fillRect(fillRect(emptyMask(100, 100), 100, 35, 15, 65, 90), 100, 10, 40, 90, 50);
  const target: TrainingTarget = {
    areaPx: 100_000,
    areaM2: 0.4,
    cameraWidth: 1280,
    cameraHeight: 720,
    mask: aeroMask,
    maskWidth: 100,
    maskHeight: 100,
    metersPerPixel: null,
    markerCenter: { x: 640, y: 500 },
    upper: null,
  };
  const ref = { kind: 'basebar' as const, mask: baseMask, maskWidth: 100, maskHeight: 100, markerCenter: { x: 640, y: 500 }, metersPerPixel: null };
  const frame = (t: number, mask: Uint8Array, px = 104_000): TrainingFrame => ({ ...sample(t, px, mask), smoothedPx: px });
  /** Feed `ms` of one silhouette at 10 Hz from `t`; returns the last time. */
  const ride = (c: TrainingController, t: number, ms: number, mask: Uint8Array, px?: number) => {
    for (let end = t + ms; t < end; ) c.update(frame((t += 100), mask, px));
    return t;
  };

  it('stays aero with no saved base bar or climbing position', () => {
    const c = new TrainingController(T);
    c.setTarget(target);
    ride(c, 0, 3000, baseMask);
    expect(c.reading().kind).toBe('aero');
    expect(c.reading().kindScores).toEqual({});
  });

  it('recognises the base bar after about 2.5 s and counts it apart from the zones', () => {
    const c = new TrainingController(T);
    c.setTarget(target);
    c.setReferences([ref]);
    let t = ride(c, 0, 2000, aeroMask, 100_000);
    expect(c.reading()).toMatchObject({ kind: 'aero', zone: 'green' });
    t = ride(c, t, 1000, baseMask);
    expect(c.reading().kind).toBe('aero');
    t = ride(c, t, 3000, baseMask);
    const r = c.reading();
    expect(r.kind).toBe('basebar');
    expect(r.zone).toBeNull();
    expect(r.kindScores.basebar).toBe(1);
    expect(r.hold.redMs).toBe(0);
    expect(r.hold.kindMs.basebar).toBeGreaterThan(1000);
    expect(r.hold.kindMs.basebar).toBeLessThan(2000);
    expect(r.hold.kindMs.aero).toBeGreaterThan(3000);
  });

  it('can count the base bar as red', () => {
    const c = new TrainingController(T);
    c.setTarget(target);
    c.setReferences([ref]);
    c.setKindOptions({ detect: true, baseBarRed: true, minMatch: 0.85 });
    ride(c, 0, 4000, baseMask);
    expect(c.reading()).toMatchObject({ kind: 'basebar', zone: 'red' });
  });

  it('ignores the saved positions when detection is off', () => {
    const c = new TrainingController(T);
    c.setTarget(target);
    c.setReferences([ref]);
    c.setKindOptions({ detect: false, baseBarRed: false, minMatch: 0.85 });
    ride(c, 0, 4000, baseMask);
    expect(c.reading().kind).toBe('aero');
  });
});

describe.skipIf(machineBusy)('training performance', () => {
  it('compares a 640×360 frame with the target well under a frame budget', () => {
    const w = 640;
    const h = 360;
    const mask = fillRect(emptyMask(w, h), w, 200, 60, 440, 360);
    const live = fillRect(emptyMask(w, h), w, 195, 50, 445, 360);
    const c = new TrainingController(T);
    c.setTarget({ areaPx: 100_000, areaM2: null, cameraWidth: 1280, cameraHeight: 720, mask, maskWidth: w, maskHeight: h, markerCenter: { x: 640, y: 500 }, metersPerPixel: null, upper: null });
    const f = (t: number): TrainingFrame => ({
      t,
      areaPx: 104_000,
      smoothedPx: 104_000,
      metersPerPixel: null,
      cameraWidth: 1280,
      cameraHeight: 720,
      silhouette: live,
      maskWidth: w,
      maskHeight: h,
      markerCenter: { x: 650, y: 500 },
      splitRow: null,
    });
    for (let i = 0; i < 5; i++) c.update(f(i * 33));
    let t = 1000;
    const ms = bestTimeMs(() => c.update(f((t += 33))));
    expect(c.reading().zone).toBe('yellow');
    expect(ms).toBeLessThan(6);
  });
});

describe('upper-body basis', () => {
  // 100×100 processing frame = 1000×1000 camera px (10× each way), split at row 50.
  const w = 100;
  const rider = (headTop: number) => {
    const m = emptyMask(w, w);
    fillRect(m, w, 45, headTop, 55, 20); // head
    fillRect(m, w, 30, 20, 70, 50); // torso + arms: 1,200 px
    fillRect(m, w, 40, 50, 60, 90); // legs: 800 px
    return m;
  };
  const target: TrainingTarget = {
    areaPx: (100 + 1200 + 800) * 100,
    areaM2: null,
    cameraWidth: 1000,
    cameraHeight: 1000,
    mask: rider(10),
    maskWidth: w,
    maskHeight: w,
    metersPerPixel: null,
    markerCenter: null,
    upper: { splitRow: 50, areaPx: 1300 * 100, areaM2: null, headHeightPx: 400, widthPx: 400, centerXPx: 495 },
  };
  const frame = (t: number, m: Uint8Array, px: number): TrainingFrame => ({
    t,
    areaPx: px,
    smoothedPx: px,
    metersPerPixel: null,
    cameraWidth: 1000,
    cameraHeight: 1000,
    silhouette: m,
    maskWidth: w,
    maskHeight: w,
    markerCenter: null,
    splitRow: 50,
  });

  it('judges zones on the upper body and reports the head rise', () => {
    const c = new TrainingController(T);
    c.setTarget(target);
    // Head 5 rows higher: +50 px of 1,300 upper (+3.8%) but only +2.4% of the whole silhouette.
    const raised = rider(5);
    const r = c.update(frame(0, raised, 2150 * 100));
    expect(r.basis).toBe('upper');
    expect(r.delta?.delta).toBeCloseTo(50 / 1300, 6);
    expect(r.zone).toBe('yellow');
    expect(r.shape?.upPx).toBe(50);
    expect(r.shape?.widthPx).toBe(0);
    expect(r.shape?.sideRightPx).toBeCloseTo(0, 6);
    expect(r.wholeDelta).toBeCloseTo((2150 - 2100) / 2100, 6);
  });

  it('head dropped low with the legs lost from the mask: still there, and green', () => {
    const c = new TrainingController(T);
    c.setTarget(target);
    const tucked = emptyMask(w, w);
    fillRect(tucked, w, 30, 22, 70, 50); // head down into the arms, no legs: whole −47 %
    const r = c.update(frame(0, tucked, 1120 * 100));
    expect(r.wholeDelta!).toBeLessThan(ABSENT_DELTA);
    expect(r.zone).toBe('green');
  });

  it('off the bike: only the bars stay above the line, so paused', () => {
    const c = new TrainingController(T);
    c.setTarget(target);
    const bike = emptyMask(w, w);
    fillRect(bike, w, 30, 46, 70, 50); // bars and stem: 160 px above the line
    fillRect(bike, w, 45, 50, 55, 90);
    expect(c.update(frame(0, bike, 560 * 100)).zone).toBeNull();
  });

  it('getting off stops the clocks on this frame, not after the upper-body median catches up', () => {
    const c = new TrainingController(T);
    c.setTarget(target);
    let t = 0;
    for (let i = 0; i < 30; i++) c.update(frame((t += 100), rider(10), 2100 * 100)); // 3 s on the bike
    const bike = emptyMask(w, w);
    fillRect(bike, w, 30, 46, 70, 50); // only the bars above the line
    fillRect(bike, w, 45, 50, 55, 90);
    // The 3 s smoothed whole area still remembers the rider; the raw frame does not.
    const r = c.update({ ...frame((t += 100), bike, 560 * 100), smoothedPx: 2100 * 100 });
    expect(r.zone).toBeNull();
  });

  it('a sideways shift towards the image right is the rider moving to their left', () => {
    const c = new TrainingController(T);
    c.setTarget(target);
    const m = emptyMask(w, w);
    fillRect(m, w, 48, 10, 58, 20);
    fillRect(m, w, 33, 20, 73, 50); // everything 3 columns right = 30 camera px
    expect(c.update(frame(0, m, 2100 * 100)).shape?.sideRightPx).toBeCloseTo(-30, 6);
  });

  it('a camera bump that moves the bike too is not counted as rider movement', () => {
    const c = new TrainingController(T);
    c.setTarget({ ...target, markerCenter: { x: 500, y: 600 } });
    const m = emptyMask(w, w);
    fillRect(m, w, 48, 10, 58, 20);
    fillRect(m, w, 33, 20, 73, 50);
    const f = { ...frame(0, m, 2100 * 100), markerCenter: { x: 530, y: 600 } };
    expect(c.update(f).shape?.sideRightPx).toBeCloseTo(0, 6);
  });

  it('falls back to the whole silhouette when set to whole or the target has no upper data', () => {
    const c = new TrainingController(T);
    c.setZoneBasis('whole');
    c.setTarget(target);
    expect(c.update(frame(0, rider(10), 2100 * 100)).basis).toBe('whole');
    const old = new TrainingController(T);
    old.setTarget({ ...target, upper: null });
    const r = old.update(frame(0, rider(10), 2100 * 100));
    expect(r.basis).toBe('whole');
    expect(r.shape).toBeNull();
  });
});

describe('ZoneClassifier (hysteresis)', () => {
  it('enters worse zones at once and better ones only clearly below the limit', () => {
    const z = new ZoneClassifier();
    // T: yellow above 2 %, red above 5 %; band = 15 % of 2 % = 0.3 points.
    expect(z.classify(0.025, T)).toBe('yellow');
    expect(z.classify(0.019, T)).toBe('yellow'); // just under the line: held
    expect(z.classify(0.016, T)).toBe('green');
    expect(z.classify(0.06, T)).toBe('red');
    expect(z.classify(0.048, T)).toBe('red');
    expect(z.classify(0.045, T)).toBe('yellow');
    expect(z.classify(0.0, T)).toBe('green');
  });
});

describe('steadiness', () => {
  it('is half the 10–90 % range over the median', () => {
    expect(steadiness([100, 100, 100, 100, 100])).toBe(0);
    expect(steadiness([90, 95, 100, 105, 110])).toBeCloseTo(0.1, 10);
    expect(steadiness([100, 101])).toBeNull();
  });

  it('is measured by the recorder on the smoothed area', () => {
    const r = new TargetRecorder(6_000);
    r.start();
    const m = fillRect(emptyMask(100, 100), 100, 20, 20, 70, 70);
    for (let t = 0; t <= 6_000; t += 100) r.add(sample(t, 100_000, m));
    expect(r.takeResult()!.steadiness).toBe(0);
  });
});

describe('TrainingController matching', () => {
  const mask = fillRect(emptyMask(100, 100), 100, 20, 20, 70, 70);
  const target: TrainingTarget = {
    areaPx: 100_000,
    areaM2: 0.4,
    cameraWidth: 1280,
    cameraHeight: 720,
    mask,
    maskWidth: 100,
    maskHeight: 100,
    metersPerPixel: 0.002,
    markerCenter: { x: 640, y: 500 },
    upper: null,
  };

  it('pauses at once when the raw frame shows the rider gone, before the median catches up', () => {
    const c = new TrainingController(T);
    c.setTarget(target);
    expect(c.update({ ...sample(0, 100_000, mask), smoothedPx: 100_000 }).zone).toBe('green');
    expect(c.update({ ...sample(100, 10_000, mask), smoothedPx: 100_000 }).zone).toBeNull();
  });

  it('judges afresh after a pause: no hysteresis carried over from before', () => {
    const c = new TrainingController(T);
    c.setTarget(target);
    expect(c.update({ ...sample(0, 110_000, mask), smoothedPx: 110_000 }).zone).toBe('red');
    expect(c.update({ ...sample(100, 10_000, mask), smoothedPx: 10_000 }).zone).toBeNull();
    // Back at +1.9 % (just under the 2 % limit): green, not held in yellow by the old red.
    expect(c.update({ ...sample(200, 101_900, mask), smoothedPx: 101_900 }).zone).toBe('green');
  });

  it('does not suggest a new target for a drop that looks like a lost body part', () => {
    const c = new TrainingController(T);
    c.setTarget(target);
    let r = c.update({ ...sample(0, 80_000, mask), smoothedPx: 80_000 });
    for (let t = 100; t <= NEW_BEST_MS + 500; t += 100) r = c.update({ ...sample(t, 80_000, mask), smoothedPx: 80_000 });
    expect(r.newBest).toBe(false);
  });

  it('suggests a new target after 30 s clearly more compact than the old one', () => {
    const c = new TrainingController(T);
    c.setTarget(target);
    let r = c.update({ ...sample(0, 95_000, mask), smoothedPx: 95_000 });
    for (let t = 100; t < NEW_BEST_MS; t += 100) r = c.update({ ...sample(t, 95_000, mask), smoothedPx: 95_000 });
    expect(r.newBest).toBe(false);
    r = c.update({ ...sample(NEW_BEST_MS + 100, 95_000, mask), smoothedPx: 95_000 });
    expect(r.newBest).toBe(true);
    expect(r.zone).toBe('green');
  });

  it("judges against the target's own bars line, not a line dragged later", () => {
    const c = new TrainingController(T);
    const pose = fillRect(fillRect(emptyMask(100, 100), 100, 40, 40, 60, 50), 100, 45, 50, 55, 90);
    c.setTarget({
      ...target,
      metersPerPixel: 0.002,
      upper: { splitRow: 50, areaPx: 200 * 92.16, areaM2: null, headHeightPx: 72, widthPx: 256, centerXPx: 49.5 * 12.8 },
    });
    // Same pose, but the rider has since dragged the live line 10 rows higher.
    const r = c.update({ ...sample(0, 600 * 92.16, pose, { splitRow: 40 }), smoothedPx: 600 * 92.16 });
    expect(r.shape!.upPx).toBeCloseTo(0, 6);
    expect(r.shape!.widthPx).toBeCloseTo(0, 6);
  });

  describe('bars line with and without the marker', () => {
    const pose = fillRect(fillRect(emptyMask(100, 100), 100, 40, 40, 60, 50), 100, 45, 50, 55, 90);
    const saved = { splitRow: 50, areaPx: 200 * 92.16, areaM2: null, headHeightPx: 72, widthPx: 256, centerXPx: 49.5 * 12.8 };
    const run = (targetMarker: { x: number; y: number } | null, liveMarker: { x: number; y: number } | null, liveLine: number | null) => {
      const c = new TrainingController(T);
      c.setTarget({ ...target, metersPerPixel: 0.002, markerCenter: targetMarker, upper: saved });
      c.update({ ...sample(0, 600 * 92.16, pose, { markerCenter: liveMarker, splitRow: liveLine }), smoothedPx: 600 * 92.16 });
      return c.splitRow();
    };
    const marker = { x: 640, y: 500 };

    it('marker on both sides: the saved line, moved with the marker', () => {
      // The marker sits 72 camera px lower now: 10 mask rows.
      expect(run(marker, { x: 640, y: 572 }, 40)).toBeCloseTo(60, 6);
    });

    it('no marker: the line the rider set stays, the saved one cannot be placed', () => {
      expect(run(null, null, 62)).toBe(62);
    });

    it('marker only when the target was saved: the line the rider set stays', () => {
      expect(run(marker, null, 62)).toBe(62);
    });

    it('marker only now: its live line stays', () => {
      expect(run(null, marker, 62)).toBe(62);
    });

    it('no marker and no line set: falls back to the saved line', () => {
      expect(run(null, null, null)).toBe(50);
    });
  });

  it('keeps the bars line in place for a target saved at another mask size', () => {
    const c = new TrainingController(T);
    const pose = fillRect(fillRect(emptyMask(100, 100), 100, 40, 40, 60, 50), 100, 45, 50, 55, 90);
    // Saved on a mask half as tall: row 25 there is row 50 here.
    c.setTarget({
      ...target,
      mask: emptyMask(50, 50),
      maskWidth: 50,
      maskHeight: 50,
      metersPerPixel: 0.002,
      markerCenter: { x: 640, y: 500 },
      upper: { splitRow: 25, areaPx: 200 * 92.16, areaM2: null, headHeightPx: 72, widthPx: 256, centerXPx: 49.5 * 12.8 },
    });
    const r = c.update({ ...sample(0, 600 * 92.16, pose), smoothedPx: 600 * 92.16 });
    expect(c.splitRow()).toBeCloseTo(50, 6);
    expect(r.shape!.upPx).toBeCloseTo(0, 6);
  });

  it('scales a target from another session: camera 1.5× closer reads no head or width change', () => {
    // Saved: head 10 rows (72 camera px) above the bars, 20 columns wide (256 px), at 2 mm/px.
    const c = new TrainingController(T);
    c.setTarget({
      ...target,
      // Saved at 3 mm/px, live at 2 mm/px (camera closer): everything looks 1.5× bigger.
      metersPerPixel: 0.003,
      // Marker taped at the bars: row 50 of the mask = camera y 360, in both sessions.
      markerCenter: { x: 640, y: 360 },
      upper: { splitRow: 50, areaPx: 40_000, areaM2: null, headHeightPx: 72, widthPx: 256, centerXPx: (49.5 * 12.8 + 320) / 1.5 },
    });
    // The same pose 1.5× bigger: 15 rows above the bars, 30 columns wide, centred on column 49.5.
    const live = fillRect(fillRect(emptyMask(100, 100), 100, 35, 35, 65, 50), 100, 40, 50, 60, 90);
    const r = c.update({ ...sample(0, 150_000, live, { metersPerPixel: 0.002, splitRow: 50, markerCenter: { x: 640, y: 360 } }), smoothedPx: 150_000 });
    expect(r.shape!.upPx).toBeCloseTo(0, 6);
    expect(r.shape!.widthPx).toBeCloseTo(0, 6);
    expect(r.shape!.sideRightPx!).toBeCloseTo(0, 6);
  });
});

describe('limit lines', () => {
  const lineMask = fillRect(emptyMask(100, 100), 100, 30, 30, 70, 70);
  const lineTarget: TrainingTarget = {
    areaPx: 1_600 * 164,
    areaM2: null,
    metersPerPixel: null,
    cameraWidth: 1280,
    cameraHeight: 720,
    mask: lineMask,
    maskWidth: 100,
    maskHeight: 100,
    markerCenter: { x: 640, y: 360 },
    upper: null,
  } as TrainingTarget;
  const liveFrame = (t: number, marker: { x: number; y: number } | null): TrainingFrame => ({
    t,
    silhouette: lineMask,
    maskWidth: 100,
    maskHeight: 100,
    cameraWidth: 1280,
    cameraHeight: 720,
    markerCenter: marker,
    metersPerPixel: null,
    smoothedPx: 1_600 * 164,
    rawPx: 1_600 * 164,
  } as unknown as TrainingFrame);
  const linesController = () => {
    const c = new TrainingController({ yellowAbove: 0.04, redAbove: 0.1 });
    c.setTarget(lineTarget);
    c.setShowLimits(true);
    return c;
  };
  const copy = (c: TrainingController) => {
    const l = c.limitMasks()!;
    return { yellow: l.yellow.slice(), red: l.red.slice() };
  };

  it('stay where they were placed when the marker moves with the bike', () => {
    const c = linesController();
    c.update(liveFrame(0, { x: 640, y: 360 }));
    const placed = copy(c);
    c.update(liveFrame(100, { x: 760, y: 420 }));
    expect(copy(c)).toEqual(placed);
  });

  it('place themselves by the marker once it is first seen, then stay', () => {
    const c = linesController();
    c.update(liveFrame(0, null));
    const blind = copy(c);
    c.update(liveFrame(100, { x: 700, y: 360 }));
    const placed = copy(c);
    expect(placed).not.toEqual(blind);
    c.update(liveFrame(200, null));
    expect(copy(c)).toEqual(placed);
  });

  it('move only when a limit changes, and start over with a new target', () => {
    const c = linesController();
    c.update(liveFrame(0, { x: 640, y: 360 }));
    const placed = copy(c);
    c.setThresholds({ yellowAbove: 0.2, redAbove: 0.4 });
    c.update(liveFrame(100, { x: 640, y: 360 }));
    expect(copy(c).yellow).not.toEqual(placed.yellow);
    c.setTarget(lineTarget);
    expect(c.limitMasks()).toBeNull();
  });

  it('grows the target by exactly the zone share of its area', () => {
    const w = 400;
    const m = fillRect(emptyMask(w, w), w, 100, 100, 300, 300); // 40,000 px
    const out = emptyMask(w, w);
    warpMask(m, w, w, grownBy(IDENTITY, { x: 200, y: 200 }, 0.1), out);
    expect(countForeground(out) / 40_000).toBeCloseTo(1.1, 1);
  });

  it('grows from the bars line: nothing crosses below it', () => {
    const w = 200;
    const m = fillRect(emptyMask(w, w), w, 50, 40, 150, 100); // upper body ends at row 100
    const out = emptyMask(w, w);
    warpMask(m, w, w, grownBy(IDENTITY, { x: 100, y: 100 }, 0.2), out);
    let below = 0;
    for (let i = 101 * w; i < w * w; i++) below += out[i]!;
    expect(below).toBe(0);
    expect(countForeground(out)).toBeGreaterThan(countForeground(m));
  });
});
