/** Where a floating card sits: its centre as a share of the stage, so it survives a window resize. */
export interface CardCenter {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

const clamp = (v: number, min: number, max: number) => (max < min ? (min + max) / 2 : Math.min(max, Math.max(min, v)));

/** The same centre, moved just enough to keep the whole card on the stage. */
export function keepOnStage(center: CardCenter, card: Size, stage: Size): CardCenter {
  return {
    x: clamp(center.x, card.width / 2 / stage.width, 1 - card.width / 2 / stage.width),
    y: clamp(center.y, card.height / 2 / stage.height, 1 - card.height / 2 / stage.height),
  };
}

/** Centre of a card whose top-left corner is at (left, top) in stage pixels. */
export function centerFromCorner(left: number, top: number, card: Size, stage: Size): CardCenter {
  return keepOnStage({ x: (left + card.width / 2) / stage.width, y: (top + card.height / 2) / stage.height }, card, stage);
}
