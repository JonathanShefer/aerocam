import type { FramingGuide } from './framingGuide';

const GUIDE_COLOR = 'rgba(255, 255, 255, 0.75)';
// Sky blue, not green: green on the video means "on target".
const CENTER_COLOR = 'rgba(125, 175, 255, 0.9)';
const BAND_FILL = 'rgba(125, 175, 255, 0.10)';
const BAND_EDGE = 'rgba(125, 175, 255, 0.55)';

/**
 * Draw the guide onto a canvas whose size equals the video frame.
 * The canvas is mirrored with the video via CSS, so text is flipped back when mirrored.
 */
export function drawFramingGuide(ctx: CanvasRenderingContext2D, guide: FramingGuide, mirrored: boolean): void {
  const { width, height } = ctx.canvas;
  const lw = guide.lineWidth;
  ctx.clearRect(0, 0, width, height);
  ctx.save();

  // Shoulder band
  const band = guide.shoulderBand;
  ctx.fillStyle = BAND_FILL;
  ctx.fillRect(0, band.top, width, band.bottom - band.top);
  ctx.strokeStyle = BAND_EDGE;
  ctx.lineWidth = lw;
  ctx.setLineDash([lw * 6, lw * 4]);
  for (const y of [band.top, band.bottom]) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // Bike centerline
  ctx.strokeStyle = CENTER_COLOR;
  ctx.lineWidth = lw * 1.5;
  ctx.setLineDash([lw * 10, lw * 6]);
  ctx.beginPath();
  ctx.moveTo(guide.centerlineX, 0);
  ctx.lineTo(guide.centerlineX, height);
  ctx.stroke();

  // Safe-frame corner brackets
  ctx.setLineDash([]);
  ctx.strokeStyle = GUIDE_COLOR;
  ctx.lineWidth = lw * 2;
  const { x, y, width: w, height: h } = guide.safeFrame;
  const a = guide.cornerArm;
  const corners: Array<[number, number, number, number]> = [
    [x, y, 1, 1],
    [x + w, y, -1, 1],
    [x, y + h, 1, -1],
    [x + w, y + h, -1, -1],
  ];
  for (const [cx, cy, dx, dy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx + dx * a, cy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx, cy + dy * a);
    ctx.stroke();
  }

  // Labels
  const fontPx = Math.round(lw * 11);
  ctx.font = `600 ${fontPx}px system-ui, sans-serif`;
  ctx.textBaseline = 'bottom';
  drawLabel(ctx, 'SHOULDERS', x + lw * 6, band.top - lw * 3, BAND_EDGE, mirrored);
  drawLabel(ctx, 'BIKE CENTERLINE', guide.centerlineX + lw * 6, y + a, CENTER_COLOR, mirrored);

  ctx.restore();
}

/** Text that reads correctly after the stage's CSS mirror flip, at the same visual side. */
export function drawLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  mirrored: boolean,
): void {
  ctx.save();
  ctx.fillStyle = color;
  if (mirrored) {
    // After the CSS flip this text reads correctly and stays on the same visual side.
    const textWidth = ctx.measureText(text).width;
    ctx.translate(x + textWidth, y);
    ctx.scale(-1, 1);
    ctx.fillText(text, 0, 0);
  } else {
    ctx.fillText(text, x, y);
  }
  ctx.restore();
}
