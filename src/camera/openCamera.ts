export const IDEAL_WIDTH = 1280;
export const IDEAL_HEIGHT = 720;
export const IDEAL_FPS = 30;

export function buildVideoConstraints(deviceId: string | null): MediaTrackConstraints {
  const constraints: MediaTrackConstraints = {
    width: { ideal: IDEAL_WIDTH },
    height: { ideal: IDEAL_HEIGHT },
    frameRate: { ideal: IDEAL_FPS },
  };
  if (deviceId !== null) constraints.deviceId = { exact: deviceId };
  return constraints;
}

function isMissingDeviceError(err: unknown): boolean {
  return err instanceof DOMException && (err.name === 'OverconstrainedError' || err.name === 'NotFoundError');
}

/** Open the camera. If the saved camera is gone, fall back to the browser default. */
export async function openCamera(deviceId: string | null): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new TypeError('This browser has no camera API (use Chrome on http://localhost).');
  }
  try {
    return await navigator.mediaDevices.getUserMedia({ video: buildVideoConstraints(deviceId), audio: false });
  } catch (err) {
    if (deviceId === null || !isMissingDeviceError(err)) throw err;
    return navigator.mediaDevices.getUserMedia({ video: buildVideoConstraints(null), audio: false });
  }
}

export function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((t) => t.stop());
}
