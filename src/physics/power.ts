/**
 * Flat road, no wind:  P = (½·ρ·CdA·v² + Crr·m·g)·v
 * A camera measures frontal area only; every CdA here is an estimate scaled from a reference.
 */

export const G = 9.81;

export interface RiderModel {
  /** Air density, kg/m³. */
  rho: number;
  /** Rider + bike mass, kg. */
  massKg: number;
  /** Rolling resistance coefficient. */
  crr: number;
}

export const kmhToMs = (kmh: number) => kmh / 3.6;
export const msToKmh = (ms: number) => ms * 3.6;

/** CdA of the current position, scaled from the target's reference CdA by frontal area. */
export function cdaEstimate(area: number, targetArea: number, cdaRef: number): number {
  return targetArea > 0 ? cdaRef * (area / targetArea) : cdaRef;
}

/** Power (W) needed to hold `v` (m/s). */
export function powerAt(v: number, cda: number, m: RiderModel): number {
  return (0.5 * m.rho * cda * v * v + m.crr * m.massKg * G) * v;
}

/** Speed (m/s) reached at `power` (W): the power curve rises monotonically, so bisection is exact enough. */
export function speedAt(power: number, cda: number, m: RiderModel): number {
  if (!(power > 0)) return 0;
  let lo = 0;
  let hi = 40;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (powerAt(mid, cda, m) < power) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Air density from temperature (°C) and altitude (m), standard atmosphere, dry air. */
export function airDensity(tempC: number, altitudeM: number): number {
  const pressure = 101325 * Math.pow(1 - 2.25577e-5 * altitudeM, 5.25588);
  return pressure / (287.05 * (tempC + 273.15));
}

/** Seconds saved over `distanceM` at `power` when CdA goes from `cdaFrom` to `cdaTo` (positive = faster). */
export function timeSavedS(distanceM: number, power: number, cdaFrom: number, cdaTo: number, m: RiderModel): number {
  const vFrom = speedAt(power, cdaFrom, m);
  const vTo = speedAt(power, cdaTo, m);
  return vFrom > 0 && vTo > 0 ? distanceM / vFrom - distanceM / vTo : 0;
}
