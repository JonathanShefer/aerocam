import { describe, expect, it } from 'vitest';
import { crankCadence, parseCyclingPower, parseHeartRate, parseIndoorBikeData } from '../src/sensors/parsers';

const dv = (...bytes: number[]) => new DataView(new Uint8Array(bytes).buffer);

describe('FTMS Indoor Bike Data', () => {
  it('reads speed, cadence and power (flags 0x0044)', () => {
    // flags: cadence (bit 2) + power (bit 6); speed present because bit 0 is 0.
    // speed 3250 → 32.50 km/h, cadence 180 → 90 rpm, power 250 W
    const d = parseIndoorBikeData(dv(0x44, 0x00, 0xb2, 0x0c, 0xb4, 0x00, 0xfa, 0x00));
    expect(d).toEqual({ speedKmh: 32.5, cadenceRpm: 90, powerW: 250, heartRateBpm: null, distanceM: null });
  });

  it('skips fields it does not keep and reads distance and heart rate', () => {
    // flags: avg speed (1) + cadence (2) + distance (4) + resistance (5) + power (6) + energy (8) + HR (9) = 0x0376
    const d = parseIndoorBikeData(
      dv(0x76, 0x03, 0xe8, 0x03, 0xd0, 0x07, 0xa0, 0x00, 0x10, 0x27, 0x00, 0x05, 0x00, 0xc8, 0x00, 1, 2, 3, 4, 5, 145),
    );
    expect(d).toEqual({ speedKmh: 10, cadenceRpm: 80, powerW: 200, heartRateBpm: 145, distanceM: 10_000 });
  });

  it('no speed when More Data is set', () => {
    expect(parseIndoorBikeData(dv(0x01, 0x00)).speedKmh).toBeNull();
  });
});

describe('Cycling Power', () => {
  it('reads power and crank data after the optional fields', () => {
    // flags: balance (0) + crank (5) = 0x0021; power 300; balance byte; crank revs 1000, time 2048
    const p = parseCyclingPower(dv(0x21, 0x00, 0x2c, 0x01, 0x64, 0xe8, 0x03, 0x00, 0x08));
    expect(p).toEqual({ powerW: 300, crank: { revs: 1000, time: 2048 } });
  });

  it('cadence from crank revolutions, across the 16-bit wrap', () => {
    expect(crankCadence({ revs: 10, time: 0 }, { revs: 11, time: 683 })).toBeCloseTo(89.96, 1); // 1 rev in 0.667 s
    expect(crankCadence({ revs: 0xffff, time: 0xff00 }, { revs: 1, time: 0x0300 })).toBeCloseTo(120, 0); // 2 revs, 1 s
    expect(crankCadence({ revs: 5, time: 100 }, { revs: 5, time: 900 })).toBeNull();
  });
});

describe('Heart rate', () => {
  it('reads 8- and 16-bit values', () => {
    expect(parseHeartRate(dv(0x00, 142))).toBe(142);
    expect(parseHeartRate(dv(0x01, 0x2c, 0x01))).toBe(300);
  });
});
