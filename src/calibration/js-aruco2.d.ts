declare module 'js-aruco2' {
  export interface ArucoPoint {
    x: number;
    y: number;
  }

  export interface ArucoMarker {
    id: number;
    corners: ArucoPoint[];
    hammingDistance: number;
  }

  export interface ArucoImage {
    width: number;
    height: number;
    data: Uint8ClampedArray | Uint8Array;
  }

  export interface ArucoDictionaryDef {
    nBits: number;
    tau: number | null;
    codeList: number[][];
  }

  export interface ArucoNamespace {
    DICTIONARIES: Record<string, ArucoDictionaryDef>;
    Detector: new (config?: { dictionaryName?: string; maxHammingDistance?: number }) => {
      detect(image: ArucoImage): ArucoMarker[];
    };
  }

  export const AR: ArucoNamespace;
}
