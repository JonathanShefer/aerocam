import { describe, expect, it } from 'vitest';
import { centerFromCorner, keepOnStage } from '../src/ui/cardPlacement';

const stage = { width: 1000, height: 500 };
const card = { width: 200, height: 100 };

describe('card placement', () => {
  it('finds the centre from the top-left corner', () => {
    expect(centerFromCorner(400, 200, card, stage)).toEqual({ x: 0.5, y: 0.5 });
  });

  it('keeps the whole card on the stage', () => {
    expect(centerFromCorner(-300, 900, card, stage)).toEqual({ x: 0.1, y: 0.9 });
  });

  it('pulls a card back after the window shrinks', () => {
    expect(keepOnStage({ x: 0.95, y: 0.5 }, card, { width: 400, height: 500 }).x).toBe(0.75);
  });

  it('centres a card larger than the stage', () => {
    expect(keepOnStage({ x: 0, y: 0 }, { width: 600, height: 100 }, { width: 400, height: 500 }).x).toBe(0.5);
  });
});
