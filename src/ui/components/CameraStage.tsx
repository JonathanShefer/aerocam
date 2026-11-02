import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { FpsMeter } from '../../camera/fpsMeter';
import { watchVideoFrames } from '../../camera/videoFrames';
import { computeFramingGuide } from '../guides/framingGuide';
import { drawFramingGuide } from '../guides/drawFramingGuide';

export interface StageStats {
  fps: number;
  width: number;
  height: number;
}

interface Props {
  stream: MediaStream;
  mirror: boolean;
  showGuides: boolean;
  onStats: (stats: StageStats) => void;
}

const STATS_INTERVAL_MS = 250;

export function CameraStage({ stream, mirror, showGuides, onStats }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const onStatsRef = useRef(onStats);
  onStatsRef.current = onStats;

  // Attach stream and track the true frame size (it can change mid-stream).
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.srcObject = stream;
    void video.play().catch(() => undefined);
    const readSize = () => setSize({ width: video.videoWidth, height: video.videoHeight });
    video.addEventListener('loadedmetadata', readSize);
    video.addEventListener('resize', readSize);
    return () => {
      video.removeEventListener('loadedmetadata', readSize);
      video.removeEventListener('resize', readSize);
      video.srcObject = null;
    };
  }, [stream]);

  // Count frames the camera delivers.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const meter = new FpsMeter(1000);
    const stopWatching = watchVideoFrames(video, (now, n) => meter.addFrames(now, n));
    const timer = window.setInterval(() => {
      onStatsRef.current({ fps: meter.fps(), ...sizeRef.current });
    }, STATS_INTERVAL_MS);
    return () => {
      stopWatching();
      window.clearInterval(timer);
    };
  }, [stream]);

  // Guides are static: redraw only when size or toggles change.
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || size.width === 0) return;
    canvas.width = size.width;
    canvas.height = size.height;
    if (showGuides) drawFramingGuide(ctx, computeFramingGuide(size.width, size.height), mirror);
    else ctx.clearRect(0, 0, canvas.width, canvas.height);
  }, [size, showGuides, mirror]);

  const aspect = size.width > 0 ? size.width / size.height : 16 / 9;
  const stageStyle = { '--aspect': aspect } as CSSProperties;

  return (
    <div className="stage-fit">
      <div className={`stage${mirror ? ' mirrored' : ''}`} style={stageStyle}>
        <video ref={videoRef} className="stage-layer" autoPlay playsInline muted />
        <canvas ref={canvasRef} className="stage-layer" />
      </div>
    </div>
  );
}
