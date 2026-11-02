import { describe, expect, it } from 'vitest';
import { airDensity, cdaEstimate, kmhToMs, msToKmh, powerAt, speedAt, timeSavedS, type RiderModel } from '../src/physics/power';

const M: RiderModel = { rho: 1.2, massKg: 85, crr: 0.004 };

describe('power model', () => {
  it('matches a hand calculation at 35 km/h', () => {
    const v = kmhToMs(35); // 9.7222 m/s
    // aero 0.5·1.2·0.25·v³ = 137.85 W, rolling 0.004·85·9.81·v = 32.43 W
    expect(powerAt(v, 0.25, M)).toBeCloseTo(170.28, 1);
  });

  it('solves speed from power, inverse of powerAt', () => {
    const v = speedAt(250, 0.25, M);
    expect(powerAt(v, 0.25, M)).toBeCloseTo(250, 6);
    expect(speedAt(0, 0.25, M)).toBe(0);
  });

  it('−10% CdA gives about +3% speed at the same power', () => {
    const gain = speedAt(250, 0.225, M) / speedAt(250, 0.25, M) - 1;
    expect(gain).toBeGreaterThan(0.028);
    expect(gain).toBeLessThan(0.036);
  });

  it('scales CdA by frontal area', () => {
    expect(cdaEstimate(0.42, 0.4, 0.25)).toBeCloseTo(0.2625, 10);
    expect(cdaEstimate(0.42, 0, 0.25)).toBe(0.25);
  });

  it('air density: 1.225 at sea level 15 °C, lower when hot or high', () => {
    expect(airDensity(15, 0)).toBeCloseTo(1.225, 3);
    expect(airDensity(30, 0)).toBeLessThan(1.17);
    // Same 15 °C at 1500 m (the standard atmosphere's 1.058 assumes colder air up there).
    expect(airDensity(15, 1500)).toBeCloseTo(1.022, 2);
  });

  it('time saved over 40 km is positive for a smaller CdA', () => {
    const s = timeSavedS(40_000, 250, 0.26, 0.25, M);
    expect(s).toBeGreaterThan(20);
    expect(s).toBeLessThan(60); // −4% CdA ≈ +1.3% speed ≈ 44 s per hour
    expect(msToKmh(10)).toBe(36);
  });
});
