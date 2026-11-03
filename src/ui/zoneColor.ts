import type { StripCell } from '../metrics/holdTracker';
import type { PositionKind } from '../metrics/positionKind';
import type { Zone } from '../metrics/zones';

export const ZONE_RGB: Record<Zone, readonly [number, number, number]> = {
  green: [34, 197, 94],
  yellow: [250, 204, 21],
  red: [239, 68, 68],
};
/** Base bar and climbing: cool colours, so they never read as a zone. */
export const KIND_RGB: Record<Exclude<PositionKind, 'aero'>, readonly [number, number, number]> = {
  basebar: [96, 165, 250],
  climb: [167, 139, 250],
};
/** Paused (rider out of frame): neutral grey. */
export const PAUSED_RGB: readonly [number, number, number] = [148, 163, 184];

export const ZONE_CSS: Record<Zone, string> = {
  green: `rgb(${ZONE_RGB.green.join(',')})`,
  yellow: `rgb(${ZONE_RGB.yellow.join(',')})`,
  red: `rgb(${ZONE_RGB.red.join(',')})`,
};

type Cell = NonNullable<StripCell>;
const cellRgb = (c: Cell) => (c === 'basebar' || c === 'climb' ? KIND_RGB[c] : ZONE_RGB[c]);
/** CSS colour of a strip cell / chart band. */
export const CELL_CSS: Record<Cell, string> = {
  ...ZONE_CSS,
  basebar: `rgb(${KIND_RGB.basebar.join(',')})`,
  climb: `rgb(${KIND_RGB.climb.join(',')})`,
};

/** What the live silhouette shows: the zone in aero (or base bar counted red), else the position. */
export function liveCell(r: { zone: Zone | null; kind: PositionKind | null }): StripCell {
  if (r.zone !== null) return r.zone;
  return r.kind === 'basebar' || r.kind === 'climb' ? r.kind : null;
}

/** Moves the fill color a step toward the zone color each frame: smooth transitions, no flicker. */
export class FillColor {
  private rgb: [number, number, number] = [...ZONE_RGB.green];

  constructor(private readonly rate = 0.15) {}

  step(cell: StripCell): readonly [number, number, number] {
    const goal = cell ? cellRgb(cell) : PAUSED_RGB;
    for (let i = 0; i < 3; i++) this.rgb[i]! += (goal[i]! - this.rgb[i]!) * this.rate;
    return this.rgb;
  }
}
