import { useEffect, useRef } from 'react';
import { areaM2 } from '../../metrics/area';
import type { AreaPoint } from '../../metrics/areaTracker';

interface Props {
  points: readonly AreaPoint[];
  /** When set, values are shown in m²; otherwise in pixels. */
  metersPerPixel: number | null;
}

const RAW_COLOR = 'rgba(139, 149, 163, 0.55)';
const SMOOTH_COLOR = '#2563eb';

/** Live mini-chart: raw (thin, grey) and smoothed (green) area over the last minute. */
export function AreaChart({ points, metersPerPixel }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (points.length < 2) return;

    const value = (px: number) => (metersPerPixel ? areaM2(px, metersPerPixel) : px);
    // Y range from the smoothed line (raw spikes may run off the chart).
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of points) {
      const v = value(p.smoothPx);
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    const pad = Math.max((hi - lo) * 0.2, hi * 0.02, 1e-6);
    lo -= pad;
    hi += pad;
    const t0 = points[0]!.t;
    const span = Math.max(1, points[points.length - 1]!.t - t0);
    const x = (t: number) => ((t - t0) / span) * w;
    const y = (v: number) => h - ((v - lo) / (hi - lo)) * h;

    const line = (pick: (p: AreaPoint) => number, color: string, width: number) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      points.forEach((p, i) => {
        const yy = Math.min(h, Math.max(0, y(value(pick(p)))));
        if (i === 0) ctx.moveTo(x(p.t), yy);
        else ctx.lineTo(x(p.t), yy);
      });
      ctx.stroke();
    };
    line((p) => p.rawPx, RAW_COLOR, 1);
    // Follows the theme's accent.
    const accent = getComputedStyle(canvas).getPropertyValue('--accent').trim() || SMOOTH_COLOR;
    line((p) => p.smoothPx, accent, 2);
  }, [points, metersPerPixel]);

  return <canvas ref={ref} className="area-chart" aria-label="Area over the last minute: raw and smoothed" />;
}
