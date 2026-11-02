import { useEffect, useRef } from 'react';
import { formatDuration, STRIP_MS, STRIP_STEP_MS, type HoldSummary, type StripCell } from '../../metrics/holdTracker';
import type { TrainingReading } from '../../metrics/training';
import { ZONE_CSS } from '../zoneColor';

interface Props {
  reading: TrainingReading;
  strip: readonly StripCell[];
  targetName: string;
  /** Scale, to show movement in cm; px when not calibrated. */
  metersPerPixel: number | null;
  /** Depth correction for the body behind the bars (1 = none). */
  depth: number;
}

const PAUSED_CSS = 'rgba(148, 163, 184, 0.35)';

/** "+3.4%"; rounded first so a tiny negative never shows as "-0.0%". */
function percentText(delta: number | null): string {
  if (delta === null) return '–';
  const v = Math.round(delta * 1000) / 10 || 0;
  return `${v > 0 ? '+' : ''}${v.toFixed(1)}%`;
}

/** A length in cm (or px when not calibrated), rounded before the sign is chosen. */
function cm(px: number, mpp: number | null): { value: number; text: string } {
  const value = mpp === null ? Math.round(px) : Math.round(px * mpp * 1000) / 10;
  const abs = Math.abs(value);
  return { value, text: mpp === null ? `${abs} px` : `${abs.toFixed(1)} cm` };
}

function signed(px: number, mpp: number | null): string {
  const { value, text } = cm(px, mpp);
  return `${value > 0 ? '+' : value < 0 ? '−' : '±'}${text}`;
}

/** Sideways: which way, in the rider's own left / right. */
function sideways(px: number | null, mpp: number | null): string {
  if (px === null) return '–';
  const { value, text } = cm(px, mpp);
  if (value === 0) return 'centred';
  return `${text} ${value > 0 ? 'right' : 'left'}`;
}

/**
 * Over the video while a target is active: how far you are from your most compact position,
 * and in which direction. Five-minute zone strip at the bottom.
 */
export function TrainingHud({ reading, strip, targetName, metersPerPixel: barsScale, depth }: Props) {
  const { delta, zone, hold, shape } = reading;
  // Head, shoulders and elbows sit behind the bars: farther away, so each pixel there is longer.
  const metersPerPixel = barsScale === null ? null : barsScale * depth;
  const live = zone !== null;
  const zoneClass = live ? `zone-${zone}` : 'zone-paused';

  return (
    <>
      <div className="hud-top">
        <div className="hud-bar">
          <HudStat
            label={`Position vs ${targetName}${reading.basis === 'upper' ? ' · upper body' : ''}`}
            value={live ? percentText(delta?.delta ?? null) : '–'}
            className={zoneClass}
            big
          />
          <HudStat
            label="Frontal area → CdA"
            value={live ? percentText(reading.wholeDelta) : '–'}
            title="Whole silhouette vs the target. CdA changes by about the same % (Cd assumed unchanged)."
          />
          <span className="hud-sep" />
          {shape && live ? (
            <>
              <HudStat label="Head" value={signed(shape.upPx, metersPerPixel)} title="Top of the head vs the bars line, compared with the target" />
              <HudStat
                label="Sideways"
                value={sideways(shape.sideRightPx, metersPerPixel)}
                title="Centre of the upper body, your own left / right; camera moves are cancelled by the marker"
              />
              <HudStat label="Width" value={signed(shape.widthPx, metersPerPixel)} title="Widest point above the bars: shoulders or elbows" />
            </>
          ) : (
            <HudStat label="Direction" value="–" title="Record a new target to see head, sideways and width" />
          )}
          <span className="hud-sep" />
          <HudStat
            label="Time in green"
            value={formatDuration(hold.greenMs)}
            unit={hold.activeMs > 0 ? `${Math.round(hold.greenShare * 100)}%` : undefined}
          />
          <HudStat label="Streak · best" value={formatDuration(hold.currentGreenStreakMs)} unit={formatDuration(hold.bestGreenStreakMs)} />
        </div>
        <InPosition hold={hold} />
      </div>
      {!live && <div className="hud-paused">Paused — get back on the bike in view</div>}
      {delta?.basis === 'px' && (
        <div className="hud-note">Comparing pixels (not calibrated) — keep the camera exactly where it was</div>
      )}
      <ZoneStrip strip={strip} />
    </>
  );
}

/** The headline: share of the riding time not in red (green + yellow), with the zone split under it. */
function InPosition({ hold }: { hold: HoldSummary }) {
  const counted = hold.activeMs > 0;
  const split = (ms: number) => `${counted ? (100 * ms) / hold.activeMs : 0}%`;
  return (
    <div className="hud-hold" title="Share of the riding time in green or yellow (not red). Paused time is not counted.">
      <span className="hud-label">In position</span>
      <span className="hud-hold-value">
        {counted ? Math.round(hold.inPositionShare * 100) : '–'}
        {counted && <span className="hud-hold-pct">%</span>}
      </span>
      <div className="hud-hold-split" aria-hidden>
        <span style={{ width: split(hold.greenMs), background: ZONE_CSS.green }} />
        <span style={{ width: split(hold.yellowMs), background: ZONE_CSS.yellow }} />
        <span style={{ width: split(hold.redMs), background: ZONE_CSS.red }} />
      </div>
      <span className="hud-unit">
        {formatDuration(hold.greenMs + hold.yellowMs)} of {formatDuration(hold.activeMs)}
      </span>
    </div>
  );
}

interface StatProps {
  label: string;
  value: string;
  unit?: string;
  className?: string;
  title?: string;
  big?: boolean;
}

function HudStat({ label, value, unit, className, title, big }: StatProps) {
  return (
    <div className={`hud-stat ${className ?? ''}${big ? ' hud-big' : ''}`} title={title}>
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
