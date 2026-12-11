import { describe, expect, it } from 'vitest';
import { handsFreeOutcome, HANDS_FREE_RETRY_TEXT, targetLockReason } from '../src/ui/targetGuards';

describe('targetLockReason', () => {
  it('locks picking and recording targets while a session runs', () => {
    expect(targetLockReason(true)).toBe('Stop the session to change the target.');
  });
  it('leaves targets free when no session runs', () => {
    expect(targetLockReason(false)).toBeNull();
  });
});

describe('handsFreeOutcome', () => {
  // Yellow limit 4 %: steady enough up to ±2 % (half the limit), as the manual Save form judges it.
  it('saves a steady hands-free recording', () => {
    expect(handsFreeOutcome(0.02, 0.04)).toBe('save');
    expect(handsFreeOutcome(0.005, 0.04)).toBe('save');
  });
  it('asks for a retry when the recording moved too much', () => {
    expect(handsFreeOutcome(0.021, 0.04)).toBe('retry');
    expect(handsFreeOutcome(0.08, 0.04)).toBe('retry');
  });
  it('saves when steadiness is unknown, like the manual form', () => {
    expect(handsFreeOutcome(null, 0.04)).toBe('save');
  });
  it('tells the rider how to try again from the bike', () => {
    expect(HANDS_FREE_RETRY_TEXT).toBe('Too much movement — show both hands to try again');
  });
});
