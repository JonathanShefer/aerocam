import { useEffect, useRef, useState, type ReactNode } from 'react';
import { formatDuration, STRIP_MS, STRIP_STEP_MS, type HoldSummary, type StripCell } from '../../metrics/holdTracker';
import type { TrainingReading } from '../../metrics/training';
import { KIND_LABELS } from '../../metrics/positionKind';
import { coachCue, cueText, type CueKind } from '../../metrics/coachCue';
import { Icon, type IconName } from './Icon';
import { CELL_CSS, ZONE_CSS } from '../zoneColor';
import { BREAK_SUB_TEXT, deviationLayout, NEW_BEST_TEXT, RideAverage, ridingShapeStat, stripFill, zoneBadge } from '../hudRiding';
import type { ZoneThresholds } from '../../metrics/zones';

interface Props {
  reading: TrainingReading;
  strip: readonly StripCell[];
  targetName: string;
  /** Scale, to show movement in cm; px when not calibrated. */
  metersPerPixel: number | null;
  /** Depth correction for the body behind the bars (1 = none). */
  depth: number;
  /** The target was recorded with other mask settings: its edges differ a little from today's. */
  detectionChanged: boolean;
  /** The setup guide or a countdown is talking: hide cues and notes so only one voice speaks. */
  quiet?: boolean;
  /** A session is running: only position, in position and the cue, large and readable from the saddle. */
  riding?: boolean;
  /** Zone limits, drawn as the bands of the deviation bar (never printed as digits). */
  limits: ZoneThresholds;
  /** Seconds since the ride started: the strip's only text while riding. */
  elapsedS?: number;
  /** Riding, minimal view (key H): only the fill, Position % and the cue. */
  minimal?: boolean;
}

const PAUSED_CSS = 'rgba(148, 163, 184, 0.35)';
const CUE_ICON: Record<CueKind, IconName> = { 'head-up': 'arrowDown', wider: 'narrow', left: 'arrowRight', right: 'arrowLeft' };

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
export function TrainingHud({
  reading,
  strip,
  targetName,
  metersPerPixel: barsScale,
  depth,
  detectionChanged,
  quiet = false,
  riding = false,
  limits,
  elapsedS = 0,
  minimal = false,
}: Props) {
  const { delta, zone, hold, shape } = reading;
  // Head, shoulders and elbows sit behind the bars: farther away, so each pixel there is longer.
  const metersPerPixel = barsScale === null ? null : barsScale * depth;
  const live = zone !== null;
  // On the base bar or climbing the position is still measured, just not judged.
  const measured = live || reading.kind !== null;
  const zoneClass = live ? `zone-${zone}` : 'zone-paused';
  const apart = reading.kind === 'basebar' || reading.kind === 'climb' ? reading.kind : null;
  // Out of green on the extensions: say what moved, with an arrow pointing the way back.
  const cue = live && zone !== 'green' && reading.kind !== 'basebar' ? coachCue(shape, metersPerPixel) : null;

  const badge = zoneBadge(live ? zone : null);
  const bare = riding && minimal;
  // Riding: one direction stat, the one the cue is about; none in the minimal view.
  const only = riding && !bare ? ridingShapeStat(cue?.kind ?? null) : null;

  // Ride average for the white dot: starts again with each ride, counts only judged aero time.
  const [average] = useState(() => new RideAverage());
  useEffect(() => {
    if (riding) average.reset();
  }, [riding, average]);
  if (riding && live && reading.kind === 'aero') average.add(delta?.delta ?? null);
  const bar = deviationLayout(measured ? (delta?.delta ?? null) : null, riding ? average.value : null, limits);

  return (
    <>
      <div className="hud-top" data-riding={riding || undefined} data-minimal={bare || undefined}>
        <div className="hud-bar">
          <HudStat
            label={`Position vs ${targetName}${reading.basis === 'upper' ? ' · upper body' : ''}`}
            value={measured ? percentText(delta?.delta ?? null) : '–'}
            className={zoneClass}
            big
            badge={badge}
          >
            <DeviationBar layout={bar} zoneClass={zoneClass} />
          </HudStat>
          {!riding && (
            <>
              <HudStat
                label="Frontal area → CdA"
                value={measured ? percentText(reading.wholeDelta) : '–'}
                title="Whole silhouette vs the target. CdA changes by about the same % (Cd assumed unchanged)."
              />
              <span className="hud-sep" />
            </>
          )}
          {shape && measured ? (
            <>
              {(!riding || only === 'head') && (
                <HudStat label="Head" value={signed(shape.upPx, metersPerPixel)} title="Top of the head vs the bars line, compared with the target" />
              )}
              {(!riding || only === 'sideways') && (
                <HudStat
                  label="Sideways"
                  value={sideways(shape.sideRightPx, metersPerPixel)}
                  title="Centre of the upper body, your own left / right; camera moves are cancelled by the marker"
                />
              )}
              {(!riding || only === 'width') && (
                <HudStat label="Width" value={signed(shape.widthPx, metersPerPixel)} title="Widest point above the bars: shoulders or elbows" />
              )}
            </>
          ) : (
            !riding && <HudStat label="Direction" value="–" title="Record a new target to see head, sideways and width" />
          )}
          {!riding && (
            <>
              <span className="hud-sep" />
              <HudStat
                label="Time in green"
                value={formatDuration(hold.greenMs)}
                unit={hold.activeMs > 0 ? `${Math.round(hold.greenShare * 100)}%` : undefined}
              />
            </>
          )}
        </div>
        {!bare && <InPosition hold={hold} kind={reading.kind} perfect={zone === 'green'} riding={riding} />}
      </div>
      {!quiet && (
        <>
          {cue && (
            <div className={`hud-cue zone-${zone}`} role="status">
              <Icon name={CUE_ICON[cue.kind]} size={riding ? 44 : 28} />
              {cueText(cue)}
            </div>
          )}
          {!cue && reading.newBest && (
            <div className="hud-cue hud-cue-best" role="status">
              <Icon name="star" size={24} />
              {NEW_BEST_TEXT}
            </div>
          )}
          {apart && !live && !reading.onBreak && (
            <div className="hud-paused hud-kind" style={{ borderColor: CELL_CSS[apart] }}>
              {KIND_LABELS[apart]} — {apart === 'climb' ? 'not counted' : 'counted apart'}
              <span className="hud-paused-sub">Back on the extensions and it counts again</span>
            </div>
          )}
          {reading.onBreak ? (
            <div className="hud-paused">
              Break — not counted
              <span className="hud-paused-sub">{BREAK_SUB_TEXT}</span>
            </div>
          ) : (
            !measured && <div className="hud-paused">Paused — get back on the bike in view</div>
          )}
          {bare ? null : delta?.basis === 'px' ? (
            <div className="hud-note">Comparing pixels (not calibrated) — keep the camera exactly where it was</div>
          ) : (
            detectionChanged && (
              <div className="hud-note">
                Detection settings changed since {targetName} was recorded — it may read a few % off. Record it again for a fair match.
              </div>
            )
          )}
        </>
      )}
      {!bare && <ZoneStrip strip={strip} riding={riding} elapsedS={elapsedS} />}
    </>
  );
}

/** The headline: share of the riding time not in red (green + yellow), with the zone split under it. */
function InPosition({ hold, kind, perfect, riding }: { hold: HoldSummary; kind: TrainingReading['kind']; perfect: boolean; riding: boolean }) {
  const counted = hold.activeMs > 0;
  const split = (ms: number) => `${counted ? (100 * ms) / hold.activeMs : 0}%`;
  return (
    <div className="hud-hold" title="Share of the riding time in green or yellow (not red). Paused time is not counted.">
      <span className="hud-label">
        In position
        {kind && (
          <span className="hud-kind-tag" style={{ color: kind === 'aero' ? undefined : CELL_CSS[kind] }}>
            {' · '}
            {kind === 'aero' ? (perfect ? 'Aero · perfect' : 'Aero') : KIND_LABELS[kind]}
          </span>
        )}
      </span>
      <span className="hud-hold-value">
        {counted ? Math.round(hold.inPositionShare * 100) : '–'}
        {counted && <span className="hud-hold-pct">%</span>}
      </span>
      <div className="hud-hold-split" aria-hidden>
        <span style={{ width: split(hold.greenMs), background: ZONE_CSS.green }} />
        <span style={{ width: split(hold.yellowMs), background: ZONE_CSS.yellow }} />
        <span style={{ width: split(hold.redMs), background: ZONE_CSS.red }} />
      </div>
      {!riding && (
        <>
          <span className="hud-unit">
            {formatDuration(hold.greenMs + hold.yellowMs)} of {formatDuration(hold.activeMs)}
          </span>
          <span className="hud-unit" title="Time in green without a break, and the longest so far">
            Green streak {formatDuration(hold.currentGreenStreakMs)} · best {formatDuration(hold.bestGreenStreakMs)}
          </span>
        </>
      )}
      {!riding && hold.kindMs.basebar + hold.kindMs.climb > 0 && (
        <span className="hud-unit hud-kinds">
          Aero {formatDuration(hold.kindMs.aero)}
          {hold.kindMs.basebar > 0 && ` · Base bar ${formatDuration(hold.kindMs.basebar)}`}
          {hold.kindMs.climb > 0 && ` · Climb ${formatDuration(hold.kindMs.climb)}`}
        </span>
      )}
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
  badge?: { glyph: string; word: string } | null;
  children?: ReactNode;
}

function HudStat({ label, value, unit, className, title, big, badge, children }: StatProps) {
  return (
    <div className={`hud-stat ${className ?? ''}${big ? ' hud-big' : ''}`} title={title}>
      <span className="hud-label">{label}</span>
      <span className="hud-value">
        {value}
        {unit && <span className="hud-unit"> {unit}</span>}
      </span>
      {badge && (
        <span className="hud-badge-word">
          <span aria-hidden>{badge.glyph}</span> {badge.word}
        </span>
      )}
      {children}
    </div>
  );
}

/** Scrolling strip of the last 5 minutes, one cell per second, colored by zone. */
function ZoneStrip({ strip, riding, elapsedS }: { strip: readonly StripCell[]; riding: boolean; elapsedS: number }) {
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
    // Newest on the right; older cells scroll left. While riding the first five minutes fill
    // from the left, so the strip reads as the ride so far.
    const offset = riding ? 0 : cells - strip.length;
    strip.forEach((cell, i) => {
      ctx.fillStyle = cell ? CELL_CSS[cell] : PAUSED_CSS;
      ctx.fillRect(Math.floor((offset + i) * cw), 0, Math.ceil(cw), h);
    });
  }, [strip, riding]);
  return (
    <div className="hud-strip" data-riding={riding || undefined}>
      <canvas ref={ref} aria-label="Zone over the last 5 minutes" />
      {riding ? (
        <>
          <span className="hud-strip-now" style={{ left: `${stripFill(strip.length, STRIP_MS / STRIP_STEP_MS) * 100}%` }} aria-hidden />
          <span className="hud-strip-label">{formatDuration(elapsedS * 1000)}</span>
        </>
      ) : (
        <span className="hud-strip-label">5 min</span>
      )}
    </div>
  );
}

/**
 * Which way and how far (TrainerRoad's target bar): green band up to the yellow limit, yellow up to
 * the red limit, then red. The live marker is the smoothed value; the white dot is the ride average.
 */
function DeviationBar({ layout, zoneClass }: { layout: ReturnType<typeof deviationLayout>; zoneClass: string }) {
  const at = (x: number) => `${x * 100}%`;
  return (
    <div className={`hud-dev ${zoneClass}`} aria-hidden>
      <span className="hud-dev-band hud-dev-green" style={{ left: 0, width: at(layout.yellowAt) }} />
      <span className="hud-dev-band hud-dev-yellow" style={{ left: at(layout.yellowAt), width: at(layout.redAt - layout.yellowAt) }} />
      <span className="hud-dev-band hud-dev-red" style={{ left: at(layout.redAt), right: 0 }} />
      <span className="hud-dev-zero" style={{ left: at(layout.zero) }} />
      {layout.average !== null && <span className="hud-dev-avg" style={{ left: at(layout.average) }} />}
      {layout.live !== null && <span className="hud-dev-live" style={{ left: at(layout.live) }} />}
    </div>
  );
}
