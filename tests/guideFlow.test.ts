import { describe, expect, it } from 'vitest';
import { guideStep, GUIDE_STEPS, MARKER_GIVE_UP_S, NO_MARKER_TITLE, WAITING_HINT_S, revisitStep, shownStep, stepBack, stepForward, type GuideInput } from '../src/ui/guideFlow';

const start: GuideInput = {
  background: 'none',
  barConfirmed: false,
  mounted: false,
  tuningProgress: null,
  calibrated: false,
  calibrationSkipped: false,
  mmPerPixel: null,
  markerSeen: false,
  useMarker: true,
  hasBikeRuler: false,
  waitingSeconds: 0,
  markerSearchSeconds: 0,
  targetName: null,
  recording: false,
  sessionRunning: false,
  handSigns: true,
};

describe('guideStep', () => {
  it('walks the steps in order as each one is done', () => {
    const steps = [
      start,
      { ...start, background: 'ready' as const },
      { ...start, background: 'ready' as const, barConfirmed: true },
      { ...start, background: 'ready' as const, barConfirmed: true, mounted: true },
      { ...start, background: 'ready' as const, barConfirmed: true, mounted: true, calibrated: true },
      { ...start, background: 'ready' as const, barConfirmed: true, mounted: true, calibrated: true, targetName: 'Aero 1' },
    ].map((s) => guideStep(s)?.step);
    expect(steps).toEqual(GUIDE_STEPS.map((s) => s.id));
  });

  it('offers the matching button on each step', () => {
    expect(guideStep(start)?.action).toBe('capture');
    expect(guideStep({ ...start, background: 'ready' })?.action).toBe('confirm-bar');
    expect(guideStep({ ...start, background: 'countdown' })?.action).toBeNull();
  });

  it('shows tuning progress once the rider is on', () => {
    const v = guideStep({ ...start, background: 'ready', barConfirmed: true, tuningProgress: 0.42 });
    expect(v?.detail).toBe('Tuning to you… 42%');
  });

  it('lets the rider go on in pixels', () => {
    const v = guideStep({ ...start, background: 'ready', barConfirmed: true, mounted: true, calibrationSkipped: true });
    expect(v?.step).toBe('target');
  });

  it('names the hand signs only when they are armed', () => {
    const ready = { ...start, background: 'ready' as const, barConfirmed: true, mounted: true, calibrated: true };
    expect(guideStep(ready)?.detail).toContain('open hands');
    expect(guideStep({ ...ready, handSigns: false })?.detail).not.toContain('hands');
    const ride = guideStep({ ...ready, targetName: 'Aero 1', mmPerPixel: 1.1696 });
    expect(ride?.title).toBe('Thumb up for 3 s to start');
    expect(ride?.detail).toContain('1 px = 1.17 mm');
  });

  it('leaves the camera clear while a session runs', () => {
    expect(guideStep({ ...start, background: 'ready', barConfirmed: true, mounted: true, calibrated: true, targetName: 'Aero 1', sessionRunning: true })).toBeNull();
  });
});

describe('going back and forward', () => {
  const atTarget: GuideInput = { ...start, background: 'ready', barConfirmed: true, mounted: true, calibrated: true };

  it('goes back one step at a time, with a button that redoes it', () => {
    const current = guideStep(atTarget)!;
    expect(current.step).toBe('target');
    expect(stepBack(current)).toBe('calibrate');
    const back = shownStep(current, 'bar', atTarget)!;
    expect(back).toMatchObject({ step: 'bar', action: 'confirm-bar', revisit: true });
    expect(stepBack(back)).toBe('clear');
    expect(revisitStep('clear', atTarget).action).toBe('capture');
    expect(revisitStep('mount', atTarget).action).toBe('retune');
    expect(revisitStep('calibrate', atTarget).action).toBe('recalibrate');
    expect(stepBack(guideStep(start)!)).toBeNull();
  });

  it('forward walks back to the current step', () => {
    const current = guideStep(atTarget)!;
    expect(stepForward('bar', current)).toBe('mount');
    expect(stepForward('calibrate', current)).toBeNull();
  });

  it('back from Ride offers a new target', () => {
    const current = guideStep({ ...atTarget, targetName: 'Aero 1' })!;
    expect(current.step).toBe('ride');
    expect(shownStep(current, stepBack(current), atTarget)?.action).toBe('record');
  });

  it('a step not behind the current one shows the current step', () => {
    const current = guideStep({ ...start, background: 'ready' })!;
    expect(shownStep(current, 'target', start)).toBe(current);
    expect(shownStep(null, 'clear', start)).toBeNull();
  });
});

describe('calibrate step only offers what exists', () => {
  const atCal: GuideInput = { ...start, background: 'ready', barConfirmed: true, mounted: true };

  it('never names the bike-ruler place without a bike length', () => {
    const v = guideStep(atCal)!;
    expect(v.step).toBe('calibrate');
    expect(v.detail).not.toContain('Positions');
    expect(v.detail).not.toContain('Calibrate');
  });

  it('names the real place when a bike length is set', () => {
    const v = guideStep({ ...atCal, hasBikeRuler: true })!;
    expect(v.detail).toContain('Positions → Setup → Marker (optional)');
  });

  it('skips the step with the marker off and no bike length', () => {
    expect(guideStep({ ...atCal, useMarker: false })?.step).toBe('target');
  });

  it('with the marker off but a bike length, asks for the click', () => {
    const v = guideStep({ ...atCal, useMarker: false, hasBikeRuler: true })!;
    expect(v.step).toBe('calibrate');
    expect(v.title).toBe('Click a bike length to calibrate');
  });

  it('goes on after the marker search gives up, and says so', () => {
    expect(guideStep({ ...atCal, markerSearchSeconds: MARKER_GIVE_UP_S - 1 })?.step).toBe('calibrate');
    const v = guideStep({ ...atCal, markerSearchSeconds: MARKER_GIVE_UP_S })!;
    expect(v.step).toBe('target');
    expect(v.detail).toContain(NO_MARKER_TITLE);
  });

  it('with a bike length, keeps the step open after the search gives up', () => {
    const v = guideStep({ ...atCal, hasBikeRuler: true, markerSearchSeconds: 30 })!;
    expect(v).toMatchObject({ step: 'calibrate', title: NO_MARKER_TITLE, action: 'skip-calibration' });
  });

  it('a seen marker is never given up on', () => {
    expect(guideStep({ ...atCal, markerSeen: true, markerSearchSeconds: 99 })?.title).toBe('Hold still — reading the marker');
  });
});

describe('waiting for the rider', () => {
  const atMount: GuideInput = { ...start, background: 'ready', barConfirmed: true };

  it('is calm at first', () => {
    const v = guideStep({ ...atMount, waitingSeconds: WAITING_HINT_S - 1 })!;
    expect(v.detail).toBe('The app tunes itself to you and the room.');
    expect(v.secondary).toBeUndefined();
  });

  it('names a likely cause and offers to go on without tuning', () => {
    const v = guideStep({ ...atMount, waitingSeconds: WAITING_HINT_S })!;
    expect(v.step).toBe('mount');
    expect(v.detail).toBe("Can't see you clearly — is the whole bike in frame? Bright window behind?");
    expect(v.secondary).toEqual({ label: 'Go on without tuning', action: 'skip-tuning' });
  });

  it('shows progress, not the hint, once tuning runs', () => {
    const v = guideStep({ ...atMount, waitingSeconds: 60, tuningProgress: 0.5 })!;
    expect(v.detail).toBe('Tuning to you… 50%');
    expect(v.secondary).toBeUndefined();
  });
});
