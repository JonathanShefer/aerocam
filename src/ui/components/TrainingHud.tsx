import { useEffect, useRef } from 'react';
import { formatDuration, STRIP_MS, STRIP_STEP_MS, type StripCell } from '../../metrics/holdTracker';
import type { TrainingReading } from '../../metrics/training';
import { kmhToMs, msToKmh, powerAt, speedAt } from '../../physics/power';
import type { PhysicsSettings } from '../../settings/settings';
import { ZONE_CSS } from '../zoneColor';

interface Props {
  reading: TrainingReading;
  strip: readonly StripCell[];
  targetName: string;
  physics: PhysicsSettings;
  /** Scale, to show head and width changes in cm; px when not calibrated. */
  metersPerPixel: number | null;
}

/** "+1.5 cm" (or px when not calibrated), sign always shown. */
function lengthText(px: number, mpp: number | null): string {
  // Round first, so a tiny change never shows as "−0.0".
  const value = mpp === null ? Math.round(px) : Math.round(px * mpp * 1000) / 10;
  const sign = value > 0 ? '+' : value < 0 ? '−' : '±';
  return mpp === null ? `${sign}${Math.abs(value)} px` : `${sign}${Math.abs(value).toFixed(1)} cm`;
}

/** Estimated cost of the current position vs the target: speed at the reference power, watts at the reference speed. */
export function positionCost(delta: number, p: PhysicsSettings): { speedKmh: number; watts: number } {
  const model = { rho: p.rho, massKg: p.massKg, crr: p.crr };
  const cdaNow = p.cdaRef * (1 + delta);
  const v = kmhToMs(p.refSpeedKmh);
  return {
    speedKmh: msToKmh(speedAt(p.refPowerW, cdaNow, model) - speedAt(p.refPowerW, p.cdaRef, model)),
    watts: powerAt(v, cdaNow, model) - powerAt(v, p.cdaRef, model),
  };
}

const PAUSED_CSS = 'rgba(148, 163, 184, 0.35)';

/** Over the video while a target is active: stats bar on top, 5-minute zone strip at the bottom. */
export function TrainingHud({ reading, strip, targetName, physics, metersPerPixel }: Props) {
  const { delta, zone, hold } = reading;
  // Paused (out of frame) shows no delta: "-100%" would only confuse.
  const pct = delta && zone !== null ? delta.delta * 100 : null;
  // Round first so a tiny negative never shows as "-0.0%".
  const shown = pct === null ? null : Math.round(pct * 10) / 10 || 0;
  const deltaText = shown === null ? '–' : `${shown > 0 ? '+' : ''}${shown.toFixed(1)}%`;
  const zoneClass = zone ? `zone-${zone}` : 'zone-paused';
  const cost = shown === null ? null : positionCost(shown / 100, physics);
  const speedText = cost === null ? '–' : `${cost.speedKmh >= 0 ? '+' : '−'}${Math.abs(cost.speedKmh).toFixed(1)} km/h`;
  const wattsText =
    cost === null
      ? `at ${physics.refPowerW} W`
      : `${Math.abs(cost.watts) < 0.5 ? '±' : cost.watts > 0 ? '+' : '−'}${Math.abs(cost.watts).toFixed(0)} W at ${physics.refSpeedKmh} km/h`;

  return (
    <>
      <div className="hud-top">
        <div className="hud-bar">
          {/* Sensors arrive in phase 8. */}
          <HudStat label="Power" value="–" unit="W" />
          <HudStat label="Speed" value="–" unit="km/h" />
          <HudStat label="HR" value="–" unit="bpm" />
          <HudStat label="W/kg" value="–" />
          <HudStat label="Distance" value="–" unit="km" />
          <span className="hud-sep" />
          <HudStat label={`vs ${targetName}${reading.basis === 'upper' ? ' · upper body' : ''}`} value={deltaText} className={zoneClass} />
          {reading.shape && zone !== null && (
            <>
              <HudStat label="Head" value={lengthText(reading.shape.headPx, metersPerPixel)} />
              <HudStat label="Width" value={lengthText(reading.shape.widthPx, metersPerPixel)} />
            </>
          )}
          <HudStat
            label="Time in green"
            value={formatDuration(hold.greenMs)}
            unit={hold.activeMs > 0 ? `${Math.round(hold.greenShare * 100)}%` : undefined}
          />
          <HudStat label="Streak · best" value={formatDuration(hold.currentGreenStreakMs)} unit={formatDuration(hold.bestGreenStreakMs)} />
        </div>
        <div
          className={`hud-badge ${zoneClass}`}
          title={`Estimate vs ${targetName}: speed at ${physics.refPowerW} W, watts at ${physics.refSpeedKmh} km/h (CdA ${physics.cdaRef} m² assumed for the target)`}
        >
          <span className="hud-label">vs target · est.</span>
          <span className="hud-badge-value hud-value">{speedText}</span>
          <span className="hud-unit">{wattsText}</span>
        </div>
      </div>
      {zone === null && <div className="hud-paused">Paused — get back on the bike in view</div>}
      {delta?.basis === 'px' && (
        <div className="hud-note">Comparing pixels (not calibrated) — keep the camera exactly where it was</div>
      )}
      <ZoneStrip strip={strip} />
    </>
  );
}

function HudStat({ label, value, unit, className }: { label: string; value: string; unit?: string; className?: string }) {
  return (
    <div className={`hud-stat ${className ?? ''}`}>
      <span className="hud-label">{label}</span>
      <span className="hud-value">
        {value}
        {unit && <span className="hud-unit"> {unit}</span>}
      </span>
    </div>
  );
}

/** Scrolling strip of the last 5 minutes, one cell per second, colored by zone. */
function ZoneStrip({ strip }: { strip: readonly StripCell[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const cells = STRIP_MS / STRIP_STEP_MS;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.clearRect(0, 0, w, h);
    const cw = w / cells;
    // Newest on the right; older cells scroll left.
    const offset = cells - strip.length;
    strip.forEach((cell, i) => {
      ctx.fillStyle = cell ? ZONE_CSS[cell] : PAUSED_CSS;
      ctx.fillRect(Math.floor((offset + i) * cw), 0, Math.ceil(cw), h);
    });
  }, [strip]);
  return (
    <div className="hud-strip">
      <canvas ref={ref} aria-label="Zone over the last 5 minutes" />
      <span className="hud-strip-label">5 min</span>
    </div>
  );
}
