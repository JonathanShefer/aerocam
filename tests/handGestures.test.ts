import { describe, expect, it } from 'vitest';
import { countExtendedFingers, GestureTrigger, handCommand, isOpenHand, type DetectedHand, type Landmark } from '../src/vision/handGestures';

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

describe('handCommand', () => {
  const open = hand([true, true, true, true, true]);
  const fist = hand([false, false, false, false, false]);
  const sign = (gesture: string, score = 0.8): DetectedHand => ({ gesture, score, landmarks: fist });

  it('reads both open hands as record, thumbs as start / stop', () => {
    const palm: DetectedHand = { gesture: 'Open_Palm', score: 0.9, landmarks: open };
    expect(handCommand([palm, palm])).toBe('record');
    expect(handCommand([palm])).toBeNull();
    expect(handCommand([sign('Thumb_Up')])).toBe('start-session');
    expect(handCommand([sign('Thumb_Down')])).toBe('stop-session');
    expect(handCommand([sign('Thumb_Up', 0.4)])).toBeNull();
    expect(handCommand([])).toBeNull();
  });

  it('lets two open hands win over a thumb', () => {
    const palm: DetectedHand = { gesture: 'Open_Palm', score: 0.9, landmarks: open };
    expect(handCommand([palm, palm, sign('Thumb_Up')])).toBe('record');
  });
});

describe('GestureTrigger', () => {
  it('gives the command once, after the sign is held for 3 s', () => {
    const g = new GestureTrigger();
    expect(g.update(0, 'record')).toBeNull();
    expect(g.update(1500, 'record')).toBeNull();
    expect(g.state()).toEqual({ status: 'holding', command: 'record', progress: 0.5 });
    expect(g.update(3000, 'record')).toBe('record');
    expect(g.update(3200, 'record')).toBeNull();
    expect(g.update(9000, 'record')).toBeNull();
    expect(g.state().status).toBe('cooldown');
  });

  it('forgives a short dropout but restarts after a long one or a different sign', () => {
    const g = new GestureTrigger();
    g.update(0, 'start-session');
    g.update(300, 'start-session');
    g.update(600, null); // recognizer blinked for one check (300 ms since last seen)
    expect(g.state()).toMatchObject({ status: 'holding', command: 'start-session' });
    expect(g.update(3000, 'start-session')).toBe('start-session');

    const h = new GestureTrigger();
    h.update(0, 'start-session');
    h.update(400, 'start-session');
    h.update(1000, null); // 600 ms without the sign: dropped
    expect(h.state().status).toBe('idle');
    h.update(1100, 'stop-session'); // a new sign starts its own hold
    expect(h.update(3000, 'stop-session')).toBeNull();
    expect(h.update(4100, 'stop-session')).toBe('stop-session');
  });

  it('re-arms only after the hands were down for 1 s', () => {
    const g = new GestureTrigger();
    g.update(0, 'record');
    g.update(3000, 'record'); // given
    g.update(3200, null);
    g.update(3700, 'record'); // up again too soon: release restarts
    g.update(3800, null);
    g.update(4700, null);
    expect(g.state().status).toBe('cooldown');
    g.update(4800, null);
    expect(g.state().status).toBe('idle');
    g.update(5000, 'record');
    expect(g.update(8000, 'record')).toBe('record');
  });
});
