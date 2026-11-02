import { useEffect, useState } from 'react';
import { classifyCameraError, type CameraProblem } from '../camera/cameraErrors';
import { openCamera, stopStream } from '../camera/openCamera';

export type CameraStatus = 'starting' | 'live' | 'error';

export interface CameraState {
  stream: MediaStream | null;
  problem: CameraProblem | null;
  status: CameraStatus;
}

/** Opens the requested camera; re-opens when the id or the retry counter changes. */
export function useCamera(deviceId: string | null, attempt: number): CameraState {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [problem, setProblem] = useState<CameraProblem | null>(null);

  useEffect(() => {
    let cancelled = false;
    let opened: MediaStream | null = null;
    setProblem(null);
    setStream(null);

    openCamera(deviceId)
      .then((s) => {
        if (cancelled) {
          stopStream(s);
          return;
        }
        opened = s;
        s.getVideoTracks()[0]?.addEventListener('ended', () => {
          if (cancelled) return;
          setStream(null);
          setProblem({ kind: 'disconnected', detail: 'The camera stopped sending video.' });
        });
        setStream(s);
      })
      .catch((err: unknown) => {
        if (!cancelled) setProblem(classifyCameraError(err));
      });

    return () => {
      cancelled = true;
      stopStream(opened);
    };
  }, [deviceId, attempt]);

  return { stream, problem, status: problem ? 'error' : stream ? 'live' : 'starting' };
}
