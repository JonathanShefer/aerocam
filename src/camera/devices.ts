export interface CameraDevice {
  deviceId: string;
  label: string;
}

/** The subset of MediaDeviceInfo we use, so tests can pass plain objects. */
export type DeviceInfoLike = Pick<MediaDeviceInfo, 'deviceId' | 'kind' | 'label'>;

/** Keep video inputs only; give unnamed ones a readable label. */
export function videoInputsFrom(devices: readonly DeviceInfoLike[]): CameraDevice[] {
  return devices
    .filter((d) => d.kind === 'videoinput' && d.deviceId !== '')
    .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Camera ${i + 1}` }));
}

// Mac names: "FaceTime HD Camera" (older), "MacBook Air Camera" / "MacBook Pro Camera" (newer).
const BUILT_IN_CAMERA = /facetime|macbook|built-?in|integrated/i;

/** Saved camera if still present, else the laptop's built-in camera, else the first one. */
export function pickDefaultCamera(cameras: readonly CameraDevice[], savedId: string | null): string | null {
  if (savedId !== null && cameras.some((c) => c.deviceId === savedId)) return savedId;
  const builtIn = cameras.find((c) => BUILT_IN_CAMERA.test(c.label));
  return builtIn?.deviceId ?? cameras[0]?.deviceId ?? null;
}

export async function listCameras(): Promise<CameraDevice[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  return videoInputsFrom(await navigator.mediaDevices.enumerateDevices());
}
