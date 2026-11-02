import { describe, expect, it } from 'vitest';
import { classifyCameraError } from '../src/camera/cameraErrors';

function err(name: string, message = 'x'): { name: string; message: string } {
  return { name, message };
}

describe('classifyCameraError', () => {
  it.each([
    ['NotAllowedError', 'permission-denied'],
    ['SecurityError', 'permission-denied'],
    ['NotReadableError', 'camera-busy'],
    ['AbortError', 'camera-busy'],
    ['NotFoundError', 'no-camera'],
    ['OverconstrainedError', 'no-camera'],
    ['TypeError', 'unsupported'],
    ['WeirdError', 'unknown'],
  ])('%s → %s', (name, kind) => {
    expect(classifyCameraError(err(name)).kind).toBe(kind);
  });

  it('keeps the browser message as detail', () => {
    expect(classifyCameraError(err('NotAllowedError', 'Permission denied')).detail).toBe(
      'NotAllowedError: Permission denied',
    );
  });

  it('handles non-error values', () => {
    expect(classifyCameraError('boom')).toEqual({ kind: 'unknown', detail: 'boom' });
  });
});
