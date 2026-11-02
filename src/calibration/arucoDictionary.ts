/**
 * ArUco DICT_4X4_50: the first 50 codes of OpenCV's 4×4 dictionary (each code = 2 bytes =
 * 16 bits, row by row, 1 = white cell). Data from OpenCV's predefined_dictionaries.hpp
 * (3-clause BSD), as shipped in js-aruco2.
 */

export const DICT_4X4_50_NAME = 'ARUCO_4X4_50';
export const MARKER_GRID = 4;

export const DICT_4X4_50_CODES: readonly (readonly [number, number])[] = [
  [181, 50], [15, 154], [51, 45], [153, 70], [84, 158], [121, 205], [158, 46], [196, 242], [254, 218], [207, 86],
  [249, 145], [17, 167], [14, 183], [42, 15], [36, 177], [38, 62], [70, 101], [102, 0], [108, 94], [118, 175],
  [134, 139], [176, 43], [204, 213], [221, 130], [254, 71], [148, 113], [172, 228], [165, 84], [33, 35], [52, 111],
  [68, 21], [87, 178], [158, 207], [240, 203], [8, 174], [9, 41], [24, 117], [4, 255], [13, 246], [28, 90],
  [23, 24], [42, 40], [50, 140], [56, 178], [36, 232], [46, 235], [45, 63], [75, 100], [80, 46], [80, 19],
];

/** The 4×4 data cells of a marker, row by row (true = white). */
export function markerBits(id: number): boolean[] {
  const code = DICT_4X4_50_CODES[id];
  if (!code) throw new Error(`Marker id ${id} is not in DICT_4X4_50`);
  const bits: boolean[] = [];
  for (const byte of code) for (let b = 7; b >= 0; b--) bits.push(((byte >> b) & 1) === 1);
  return bits;
}
