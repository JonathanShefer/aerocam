import type { Mask } from './maskOps';

/**
 * Connected-component helpers (4-connectivity, iterative flood fill).
 * `visited` and `queue` are caller-owned scratch buffers of length width*height.
 */

/**
 * Flood from `start` over pixels whose mask value equals `value`, writing them to the queue from
 * `from` on. Returns the pixel count.
 */
function flood(
  mask: Mask,
  width: number,
  height: number,
  start: number,
  value: number,
  visited: Uint8Array,
  queue: Int32Array,
  from = 0,
): number {
  let tail = from;
  queue[tail++] = start;
  visited[start] = 1;
  for (let head = from; head < tail; head++) {
    const i = queue[head]!;
    const x = i % width;
    const y = (i - x) / width;
    if (x > 0 && !visited[i - 1] && mask[i - 1] === value) {
      visited[i - 1] = 1;
      queue[tail++] = i - 1;
    }
    if (x < width - 1 && !visited[i + 1] && mask[i + 1] === value) {
      visited[i + 1] = 1;
      queue[tail++] = i + 1;
    }
    if (y > 0 && !visited[i - width] && mask[i - width] === value) {
      visited[i - width] = 1;
      queue[tail++] = i - width;
    }
    if (y < height - 1 && !visited[i + width] && mask[i + width] === value) {
      visited[i + width] = 1;
      queue[tail++] = i + width;
    }
  }
  return tail - from;
}

/** Keep only the largest foreground blob. Returns its area in pixels. */
export function keepLargestComponent(
  mask: Mask,
  width: number,
  height: number,
  visited: Uint8Array,
  queue: Int32Array,
): number {
  visited.fill(0);
  // Blobs share no pixels, so each keeps its own stretch of the queue.
  let used = 0;
  let bestFrom = 0;
  let bestArea = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] !== 1 || visited[i]) continue;
    const area = flood(mask, width, height, i, 1, visited, queue, used);
    if (area > bestArea) {
      bestArea = area;
      bestFrom = used;
    }
    used += area;
  }
  if (bestArea === 0) return 0;
  mask.fill(0);
  for (let k = bestFrom; k < bestFrom + bestArea; k++) mask[queue[k]!] = 1;
  return bestArea;
}

/**
 * Fill background regions fully enclosed by foreground (not touching the frame edge)
 * whose area is at most maxHoleArea. Returns how many pixels were filled.
 */
export function fillSmallHoles(
  mask: Mask,
  width: number,
  height: number,
  maxHoleArea: number,
  visited: Uint8Array,
  queue: Int32Array,
): number {
  if (maxHoleArea <= 0) return 0;
  visited.fill(0);
  let filled = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] !== 0 || visited[i]) continue;
    const area = flood(mask, width, height, i, 0, visited, queue);
    if (area > maxHoleArea) continue;
    let touchesEdge = false;
    for (let k = 0; k < area; k++) {
      const p = queue[k]!;
      const x = p % width;
      const y = (p - x) / width;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
        touchesEdge = true;
        break;
      }
    }
    if (touchesEdge) continue;
    for (let k = 0; k < area; k++) mask[queue[k]!] = 1;
    filled += area;
  }
  return filled;
}
