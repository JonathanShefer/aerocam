import { describe, expect, it } from 'vitest';
import { pickDefaultCamera, videoInputsFrom, type DeviceInfoLike } from '../src/camera/devices';

const devices: DeviceInfoLike[] = [
  { deviceId: 'mic1', kind: 'audioinput', label: 'MacBook Air Microphone' },
  { deviceId: 'iphone', kind: 'videoinput', label: 'iPhone Camera' },
  { deviceId: 'facetime', kind: 'videoinput', label: 'FaceTime HD Camera' },
  { deviceId: 'usb', kind: 'videoinput', label: '' },
];

describe('videoInputsFrom', () => {
  it('keeps only video inputs and labels unnamed ones', () => {
    expect(videoInputsFrom(devices)).toEqual([
      { deviceId: 'iphone', label: 'iPhone Camera' },
      { deviceId: 'facetime', label: 'FaceTime HD Camera' },
      { deviceId: 'usb', label: 'Camera 3' },
    ]);
  });

  it('drops entries with empty ids (before permission is granted)', () => {
    expect(videoInputsFrom([{ deviceId: '', kind: 'videoinput', label: '' }])).toEqual([]);
  });
});

describe('pickDefaultCamera', () => {
  const cams = videoInputsFrom(devices);
  it('keeps the saved camera when present', () => {
    expect(pickDefaultCamera(cams, 'usb')).toBe('usb');
  });
  it('prefers the built-in laptop camera when nothing saved', () => {
    expect(pickDefaultCamera(cams, null)).toBe('facetime');
  });
  it('prefers the built-in camera when the saved one is gone', () => {
    expect(pickDefaultCamera(cams, 'unplugged')).toBe('facetime');
  });
  it('recognizes the newer "MacBook Air Camera" name over an iPhone Continuity Camera', () => {
    const mac = [
      { deviceId: 'iphone', label: 'iShefer Camera' },
      { deviceId: 'air', label: 'MacBook Air Camera' },
    ];
    expect(pickDefaultCamera(mac, null)).toBe('air');
  });
  it('falls back to the first camera, or null when none', () => {
    expect(pickDefaultCamera([{ deviceId: 'a', label: 'Logitech' }], null)).toBe('a');
    expect(pickDefaultCamera([], null)).toBeNull();
  });
});
