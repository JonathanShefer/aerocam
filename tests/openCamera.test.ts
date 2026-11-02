import { describe, expect, it } from 'vitest';
import { buildVideoConstraints } from '../src/camera/openCamera';

describe('buildVideoConstraints', () => {
  it('asks for 1280×720 @ 30 fps as ideal values', () => {
    expect(buildVideoConstraints(null)).toEqual({
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 30 },
    });
  });
  it('pins the chosen camera exactly', () => {
    expect(buildVideoConstraints('abc').deviceId).toEqual({ exact: 'abc' });
  });
});
