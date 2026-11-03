import type { Corners } from '../calibration/markerDetector';
import type { UV } from '../vision/roi';
import { drawLabel } from './guides/drawFramingGuide';

const MARKER_COLOR = '#34d399';
const RULER_COLOR = '#fbbf24';
const BAR_LINE_COLOR = 'rgba(255, 255, 255, 0.95)';
/** Dark backing under the white dashes: the line reads on light and dark walls alike. */
const BAR_LINE_BACKING = 'rgba(15, 23, 42, 0.55)';

/**
 * Marker outline, ruler points and the base bar line (camera px row; the overlay below it is cut),
 * drawn in camera pixel coordinates.
 */
export function drawCalibrationOverlay(
  ctx: CanvasRenderingContext2D,
  marker: Corners | null,
  ruler: readonly UV[],
  barLineY: number | null = null,
  mirrored = false,
): void {
  const { width, height } = ctx.canvas;
  ctx.clearRect(0, 0, width, height);
  const line = Math.max(2, width / 400);

  if (barLineY !== null && barLineY >= 0 && barLineY < height) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, barLineY);
    ctx.lineTo(width, barLineY);
    ctx.strokeStyle = BAR_LINE_BACKING;
    ctx.lineWidth = line * 2.5;
    ctx.stroke();
    ctx.strokeStyle = BAR_LINE_COLOR;
    ctx.lineWidth = line;
    ctx.setLineDash([line * 6, line * 4]);
    ctx.stroke();
    ctx.font = `650 ${Math.round(line * 7)}px system-ui, sans-serif`;
    ctx.textBaseline = 'bottom';
    ctx.shadowColor = BAR_LINE_BACKING;
    ctx.shadowBlur = line * 3;
    drawLabel(ctx, 'BASE BAR', line * 6, barLineY - line * 3, BAR_LINE_COLOR, mirrored);
    ctx.restore();
  }

  if (marker) {
    ctx.strokeStyle = MARKER_COLOR;
    ctx.lineWidth = line;
    ctx.beginPath();
    marker.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();
  }

  if (ruler.length > 0) {
    ctx.strokeStyle = RULER_COLOR;
    ctx.fillStyle = RULER_COLOR;
    ctx.lineWidth = line;
    const pts = ruler.map((p) => ({ x: p.u * width, y: p.v * height }));
    if (pts.length === 2) {
      ctx.beginPath();
      ctx.moveTo(pts[0]!.x, pts[0]!.y);
      ctx.lineTo(pts[1]!.x, pts[1]!.y);
      ctx.stroke();
    }
    for (const p of pts) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, line * 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
