import { AR, type ArucoImage, type ArucoPoint } from 'js-aruco2';
import { DICT_4X4_50_CODES, DICT_4X4_50_NAME } from './arucoDictionary';

/** The calibration marker id (DICT_4X4_50). */
export const CALIBRATION_MARKER_ID = 0;
/** Bit errors tolerated when reading a marker (codes differ by ≥ 4 bits). */
const MAX_BIT_ERRORS = 1;

export type Corners = readonly [ArucoPoint, ArucoPoint, ArucoPoint, ArucoPoint];

if (!AR.DICTIONARIES[DICT_4X4_50_NAME]) {
  AR.DICTIONARIES[DICT_4X4_50_NAME] = { nBits: 16, tau: null, codeList: DICT_4X4_50_CODES.map((c) => [...c]) };
}

/**
 * Finds the calibration marker in an RGBA image. Corners are the outer corners of the
 * black square, in image pixels. Returns null if the marker is not visible.
 */
export class MarkerDetector {
  // find() accepts distance < maxHammingDistance, so +1.
  private readonly detector = new AR.Detector({ dictionaryName: DICT_4X4_50_NAME, maxHammingDistance: MAX_BIT_ERRORS + 1 });

  find(image: ArucoImage, id = CALIBRATION_MARKER_ID): Corners | null {
    const marker = this.detector.detect(image).find((m) => m.id === id);
    if (!marker || marker.corners.length !== 4) return null;
    const [a, b, c, d] = marker.corners;
    return [a!, b!, c!, d!];
  }
}
