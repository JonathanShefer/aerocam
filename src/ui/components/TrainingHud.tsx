import { useEffect, useRef } from 'react';
import { formatDuration, STRIP_MS, STRIP_STEP_MS, type StripCell } from '../../metrics/holdTracker';
import type { TrainingReading } from '../../metrics/training';
import { ZONE_CSS } from '../zoneColor';

interface Props {
  reading: TrainingReading;
  strip: readonly StripCell[];
  targetName: string;
}

const PAUSED_CSS = 'rgba(148, 163, 184, 0.35)';

/** Over the video while a target is active: stats bar on top, 5-minute zone strip at the bottom. */
export function TrainingHud({ reading, strip, targetName }: Props) {
  const { delta, zone, hold } = reading;
  // Paused (out of frame) shows no delta: "-100%" would only confuse.
  const pct = delta && zone !== null ? delta.delta * 100 : null;
  // Round first so a tiny negative never shows as "-0.0%".
  const shown = pct === null ? null : Math.round(pct * 10) / 10 || 0;
  const deltaText = shown === null ? '–' : `${shown > 0 ? '+' : ''}${shown.toFixed(1)}%`;
  const zoneClass = zone ? `zone-${zone}` : 'zone-paused';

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
          <HudStat label={`vs ${targetName}`} value={deltaText} className={zoneClass} />
          <HudStat
            label="Time in green"
            value={formatDuration(hold.greenMs)}
            unit={hold.activeMs > 0 ? `${Math.round(hold.greenShare * 100)}%` : undefined}
          />
          <HudStat label="Streak · best" value={formatDuration(hold.currentGreenStreakMs)} unit={formatDuration(hold.bestGreenStreakMs)} />
        </div>
        {/* Speed gain vs upright comes with the watts model in phase 7. */}
        <div className="hud-badge" title="Speed gained vs upright — coming with the watts model">
          <span className="hud-badge-value">+–.– km/h</span>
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
