import { MARKER_GRID, markerBits } from './arucoDictionary';
import { CALIBRATION_MARKER_ID } from './markerDetector';

/** Cells across the black square: 4 data cells + a 1-cell black border on each side. */
export const MARKER_CELLS = MARKER_GRID + 2;

/**
 * Marker as SVG in millimeters: the black square is exactly `sideMm` wide (that is the size
 * the app measures), surrounded by a white quiet zone of one cell.
 */
export function markerSvg(sideMm: number, id = CALIBRATION_MARKER_ID): string {
  const cell = sideMm / MARKER_CELLS;
  const total = sideMm + 2 * cell;
  const bits = markerBits(id);
  const rects: string[] = [];
  for (let r = 0; r < MARKER_GRID; r++) {
    for (let c = 0; c < MARKER_GRID; c++) {
      if (bits[r * MARKER_GRID + c]) rects.push(`<rect x="${c + 2}" y="${r + 2}" width="1" height="1" fill="#fff"/>`);
    }
  }
  const n = MARKER_CELLS + 2;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${total}mm" height="${total}mm" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges">` +
    `<rect width="${n}" height="${n}" fill="#fff"/><rect x="1" y="1" width="${MARKER_CELLS}" height="${MARKER_CELLS}" fill="#000"/>` +
    rects.join('') +
    '</svg>'
  );
}

/** A print-ready page with the marker at true size and short instructions. */
export function markerPrintPage(sideCm: number): string {
  const sideMm = sideCm * 10;
  return `<!doctype html><html><head><meta charset="utf-8"><title>AeroCam marker ${sideCm} cm</title>
<style>
  @page { margin: 15mm; }
  body { font-family: system-ui, sans-serif; color: #111; margin: 24px; }
  .marker { margin: 12mm 0; }
  li { margin: 4px 0; }
  @media print { .noprint { display: none; } }
</style></head><body>
<h1>AeroCam calibration marker</h1>
<ol>
  <li>Print at <b>100% / Actual size</b> (no "fit to page").</li>
  <li>Measure the <b>black square</b> with a ruler and enter it in Settings → Calibration (now ${sideCm.toFixed(1)} cm).</li>
  <li>Keep it flat (glue it on cardboard) and tape it to the front of the bike, facing the camera, close to the rider's plane.</li>
</ol>
<div class="marker">${markerSvg(sideMm)}</div>
<button class="noprint" onclick="print()">Print</button>
</body></html>`;
}
