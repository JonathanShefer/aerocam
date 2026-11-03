import { describe, expect, it } from 'vitest';
import { guideStep, GUIDE_STEPS, type GuideInput } from '../src/ui/guideFlow';

const start: GuideInput = {
  background: 'none',
  barConfirmed: false,
  mounted: false,
  tuningProgress: null,
  calibrated: false,
  calibrationSkipped: false,
  mmPerPixel: null,
  markerSeen: false,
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
