import { describe, expect, it } from 'vitest';
import { countExtendedFingers, GestureTrigger, isOpenHand, type Landmark } from '../src/vision/handGestures';

/** A hand pointing up from the wrist at (0.5, 0.9); `straight` fingers reach far, the rest curl back. */
function hand(straight: readonly boolean[]): Landmark[] {
  const lm: Landmark[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.9 }));
  const fingers = [
    [1, 2, 3, 4],
    [5, 6, 7, 8],
    [9, 10, 11, 12],
    [13, 14, 15, 16],
    [17, 18, 19, 20],
  ];
  fingers.forEach((joints, f) => {
    const x = 0.4 + f * 0.05;
    joints.forEach((j, k) => {
      // Joint k is (k+1)·0.05 above the wrist; a curled finger's tip folds back to the first joint.
      const up = straight[f] || k < 2 ? (k + 1) * 0.05 : 0.05;
      lm[j] = { x, y: 0.9 - up };
    });
  });
  return lm;
}

describe('fingers', () => {
  it('counts straight fingers', () => {
    expect(countExtendedFingers(hand([true, true, true, true, true]))).toBe(5);
    expect(countExtendedFingers(hand([false, true, true, false, false]))).toBe(2);
    expect(countExtendedFingers(hand([false, false, false, false, false]))).toBe(0);
    expect(countExtendedFingers([])).toBe(0);
  });

  it('accepts Open_Palm from the recognizer or five straight fingers', () => {
    const fist = hand([false, false, false, false, false]);
    expect(isOpenHand({ gesture: 'Open_Palm', score: 0.8, landmarks: fist })).toBe(true);
    expect(isOpenHand({ gesture: 'Open_Palm', score: 0.3, landmarks: fist })).toBe(false);
    expect(isOpenHand({ gesture: 'None', score: 0.9, landmarks: hand([true, true, true, true, true]) })).toBe(true);
    expect(isOpenHand({ gesture: 'Closed_Fist', score: 0.9, landmarks: fist })).toBe(false);
  });
});

describe('GestureTrigger', () => {
  it('fires once after both hands are held open for 0.8 s', () => {
    const g = new GestureTrigger();
    expect(g.update(0, 2)).toBe(false);
    expect(g.update(400, 2)).toBe(false);
    expect(g.state()).toEqual({ status: 'holding', progress: 0.5 });
    expect(g.update(800, 2)).toBe(true);
    expect(g.update(1200, 2)).toBe(false);
    expect(g.update(5000, 2)).toBe(false);
    expect(g.state().status).toBe('cooldown');
  });

  it('needs both hands: one hand or a dropped hand restarts the hold', () => {
    const g = new GestureTrigger();
    g.update(0, 2);
    g.update(500, 1);
    expect(g.state().status).toBe('idle');
    g.update(600, 2);
    expect(g.update(1300, 2)).toBe(false);
    expect(g.update(1400, 2)).toBe(true);
  });

  it('re-arms only after the hands were down for 1 s', () => {
    const g = new GestureTrigger();
    g.update(0, 2);
    g.update(800, 2); // fired
    g.update(1000, 0);
    g.update(1500, 2); // up again too soon: release restarts
    g.update(1600, 0);
    g.update(2500, 0);
    expect(g.state().status).toBe('cooldown');
    g.update(2600, 0);
    expect(g.state().status).toBe('idle');
    g.update(3000, 2);
    expect(g.update(3800, 2)).toBe(true);
  });
});
