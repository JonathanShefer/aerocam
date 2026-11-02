/**
 * Byte parsers for the Bluetooth characteristics AeroCam reads. Pure functions over DataView,
 * so they are tested with recorded bytes; pairing (Web Bluetooth) is separate and needs the devices.
 */

/** FTMS Indoor Bike Data (0x2AD2): Tacx Flux S. */
export interface IndoorBikeData {
  speedKmh: number | null;
  cadenceRpm: number | null;
  powerW: number | null;
  heartRateBpm: number | null;
  distanceM: number | null;
}

/** Fields in flag order, with their size in bytes; only the ones we keep are read. */
export function parseIndoorBikeData(dv: DataView): IndoorBikeData {
  const flags = dv.getUint16(0, true);
  let o = 2;
  const out: IndoorBikeData = { speedKmh: null, cadenceRpm: null, powerW: null, heartRateBpm: null, distanceM: null };
  const has = (bit: number) => (flags & (1 << bit)) !== 0;
  // Bit 0 is "More Data": instantaneous speed is present when it is 0.
  if (!has(0)) {
    out.speedKmh = dv.getUint16(o, true) / 100;
    o += 2;
  }
  if (has(1)) o += 2; // average speed
  if (has(2)) {
    out.cadenceRpm = dv.getUint16(o, true) / 2;
    o += 2;
  }
  if (has(3)) o += 2; // average cadence
  if (has(4)) {
    out.distanceM = dv.getUint16(o, true) | (dv.getUint8(o + 2) << 16);
    o += 3;
  }
  if (has(5)) o += 2; // resistance level
  if (has(6)) {
    out.powerW = dv.getInt16(o, true);
    o += 2;
  }
  if (has(7)) o += 2; // average power
  if (has(8)) o += 5; // expended energy: total, per hour, per minute
  if (has(9)) {
    out.heartRateBpm = dv.getUint8(o);
    o += 1;
  }
  return out;
}

/** Cycling Power Measurement (0x2A63): Favero Assioma. */
export interface CyclingPower {
  powerW: number;
  /** Cumulative crank revolutions and the last crank event time (1/1024 s), when sent. */
  crank: { revs: number; time: number } | null;
}

export function parseCyclingPower(dv: DataView): CyclingPower {
  const flags = dv.getUint16(0, true);
  const powerW = dv.getInt16(2, true);
  let o = 4;
  const has = (bit: number) => (flags & (1 << bit)) !== 0;
  if (has(0)) o += 1; // pedal power balance
  if (has(2)) o += 2; // accumulated torque
  if (has(4)) o += 6; // wheel revolutions (uint32) + last wheel event time (uint16)
  let crank: CyclingPower['crank'] = null;
  if (has(5)) crank = { revs: dv.getUint16(o, true), time: dv.getUint16(o + 2, true) };
  return { powerW, crank };
}

/** Cadence from two crank readings; both counters wrap at 16 bits. null when no new revolution. */
export function crankCadence(prev: { revs: number; time: number }, next: { revs: number; time: number }): number | null {
  const revs = (next.revs - prev.revs + 0x10000) % 0x10000;
  const ticks = (next.time - prev.time + 0x10000) % 0x10000;
  if (revs === 0 || ticks === 0) return null;
  return (revs / (ticks / 1024)) * 60;
}

/** Heart Rate Measurement (0x2A37): 8- or 16-bit value by flag bit 0. */
export function parseHeartRate(dv: DataView): number {
  const flags = dv.getUint8(0);
  return flags & 1 ? dv.getUint16(1, true) : dv.getUint8(1);
}
