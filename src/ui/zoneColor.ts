import type { Zone } from '../metrics/zones';

export const ZONE_RGB: Record<Zone, readonly [number, number, number]> = {
  green: [34, 197, 94],
  yellow: [250, 204, 21],
  red: [239, 68, 68],
};
/** Paused (rider out of frame): neutral grey. */
export const PAUSED_RGB: readonly [number, number, number] = [148, 163, 184];

export const ZONE_CSS: Record<Zone, string> = {
  green: `rgb(${ZONE_RGB.green.join(',')})`,
  yellow: `rgb(${ZONE_RGB.yellow.join(',')})`,
  red: `rgb(${ZONE_RGB.red.join(',')})`,
};

/** Moves the fill color a step toward the zone color each frame: smooth transitions, no flicker. */
export class FillColor {
  private rgb: [number, number, number] = [...ZONE_RGB.green];

  constructor(private readonly rate = 0.15) {}

  step(zone: Zone | null): readonly [number, number, number] {
    const goal = zone ? ZONE_RGB[zone] : PAUSED_RGB;
    for (let i = 0; i < 3; i++) this.rgb[i]! += (goal[i]! - this.rgb[i]!) * this.rate;
    return this.rgb;
  }
}
