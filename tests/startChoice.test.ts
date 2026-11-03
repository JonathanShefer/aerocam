import { describe, expect, it } from 'vitest';
import { cameraForStart, shouldShowIntro, startChoiceFrom } from '../src/ui/startChoice';

describe('startChoiceFrom', () => {
  it('reads camera and demo', () => {
    expect(startChoiceFrom('?start=camera')).toBe('camera');
    expect(startChoiceFrom('?x=1&start=demo')).toBe('demo');
  });
  it('ignores anything else', () => {
    expect(startChoiceFrom('')).toBeNull();
    expect(startChoiceFrom('?start=other')).toBeNull();
  });
});

describe('shouldShowIntro', () => {
  it('shows the intro on a fresh session without a choice', () => {
    expect(shouldShowIntro('', false)).toBe(true);
  });
  it('skips it once entered, or when the URL already chose', () => {
    expect(shouldShowIntro('', true)).toBe(false);
    expect(shouldShowIntro('?start=demo', false)).toBe(false);
  });
});

describe('cameraForStart', () => {
  it('demo always picks the demo rider', () => {
    expect(cameraForStart('demo', 'cam-1', 'aerocam-demo')).toBe('aerocam-demo');
  });
  it('camera keeps a saved real camera and drops the demo rider', () => {
    expect(cameraForStart('camera', 'cam-1', 'aerocam-demo')).toBe('cam-1');
    expect(cameraForStart('camera', 'aerocam-demo', 'aerocam-demo')).toBeNull();
    expect(cameraForStart('camera', null, 'aerocam-demo')).toBeNull();
  });
});
