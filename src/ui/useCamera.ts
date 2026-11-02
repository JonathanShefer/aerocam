import { useEffect, useState } from 'react';
import { classifyCameraError, type CameraProblem } from '../camera/cameraErrors';
import { DEMO_CAMERA_ID, DemoCamera } from '../camera/demoCamera';
import { openCamera, stopStream } from '../camera/openCamera';

export type CameraStatus = 'starting' | 'live' | 'error';

export interface CameraState {
  stream: MediaStream | null;
  problem: CameraProblem | null;
  status: CameraStatus;
  /** The built-in demo scene when it is the chosen camera. */
  demo: DemoCamera | null;
}

/** Opens the requested camera; re-opens when the id or the retry counter changes. */
export function useCamera(deviceId: string | null, attempt: number): CameraState {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [problem, setProblem] = useState<CameraProblem | null>(null);
  const [demo, setDemo] = useState<DemoCamera | null>(null);

  useEffect(() => {
    if (deviceId !== DEMO_CAMERA_ID) return;
    setProblem(null);
    let scene: DemoCamera;
    try {
      scene = new DemoCamera();
    } catch (err) {
      setProblem(classifyCameraError(err));
      return;
    }
    setDemo(scene);
    setStream(scene.stream);
    return () => {
      scene.stop();
      setDemo(null);
      setStream(null);
    };
  }, [deviceId, attempt]);

  useEffect(() => {
    if (deviceId === DEMO_CAMERA_ID) return;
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

  return { stream, problem, status: problem ? 'error' : stream ? 'live' : 'starting', demo };
}
