import type { Corners } from '../calibration/markerDetector';
import type { UV } from '../vision/roi';

const MARKER_COLOR = '#34d399';
const RULER_COLOR = '#fbbf24';

/** Marker outline and ruler points, drawn in camera pixel coordinates. */
export function drawCalibrationOverlay(ctx: CanvasRenderingContext2D, marker: Corners | null, ruler: readonly UV[]): void {
  const { width, height } = ctx.canvas;
  ctx.clearRect(0, 0, width, height);
  const line = Math.max(2, width / 400);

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
