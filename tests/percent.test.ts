import { describe, expect, it } from 'vitest';
import { signedPercent } from '../src/metrics/percent';

describe('signedPercent', () => {
  it('signs both directions to one decimal', () => {
    expect(signedPercent(0.012)).toBe('+1.2%');
    expect(signedPercent(-0.004)).toBe('-0.4%');
  });

  it('shows no sign on a value that rounds to zero', () => {
    expect(signedPercent(-0.0002)).toBe('0.0%');
    expect(signedPercent(0.0002)).toBe('0.0%');
    expect(signedPercent(0)).toBe('0.0%');
  });
});
