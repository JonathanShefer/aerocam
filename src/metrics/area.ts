/**
 * Silhouette pixels are counted at processing resolution. Converting to full camera
 * resolution keeps the number independent of the processing size, and later lets
 * calibration (meters per full-res pixel) turn it into m².
 */
export function toCameraPixels(
  processingPx: number,
  processingWidth: number,
  processingHeight: number,
  cameraWidth: number,
  cameraHeight: number,
): number {
  if (processingWidth <= 0 || processingHeight <= 0) return 0;
  return processingPx * (cameraWidth / processingWidth) * (cameraHeight / processingHeight);
}

/** Share of the frame covered by the silhouette (0..1). */
export function frameCoverage(silhouettePx: number, width: number, height: number): number {
  const total = width * height;
  return total > 0 ? silhouettePx / total : 0;
}

/** Frontal area A (m²) from silhouette pixels at camera resolution and the calibrated scale. */
export function areaM2(cameraPx: number, metersPerPixel: number): number {
  return cameraPx * metersPerPixel * metersPerPixel;
}
