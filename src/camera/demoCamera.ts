import { markerBits, MARKER_GRID } from '../calibration/arucoDictionary';

/** Device id used for the built-in demo scene (no camera needed). */
export const DEMO_CAMERA_ID = 'aerocam-demo';
export const DEMO_CAMERA_LABEL = 'Demo rider (no camera)';

export type DemoPose = 'away' | 'aero' | 'head-up' | 'lean' | 'upright' | 'basebar' | 'climb';
export const DEMO_POSES: readonly { id: DemoPose; label: string }[] = [
  { id: 'away', label: 'Off the bike' },
  { id: 'aero', label: 'Aero' },
  { id: 'head-up', label: 'Head up' },
  { id: 'lean', label: 'Lean left' },
  { id: 'upright', label: 'Sit up' },
  { id: 'basebar', label: 'Base bar' },
  { id: 'climb', label: 'Climb (standing)' },
];

const W = 960;
const H = 540;
const FPS = 30;
const CX = W / 2;
/** Black square of the drawn marker, px. With a 10 cm marker setting: 1 px = 1.39 mm. */
const MARKER_PX = 72;

interface Shape {
  /** Helmet center y. */
  headY: number;
  /** Shoulder line y. */
  shoulderY: number;
  /** Half shoulder width. */
  shoulderHalf: number;
  /** 0 = hands together on the extensions (aero), 1 = hands wide on the hoods. */
  handsWide: number;
  /** Upper body shifted sideways, image px (+ = image right = the rider's left). */
  shiftX: number;
  /** Side-to-side rocking amplitude, px (standing on the pedals). */
  rock: number;
}

const SHAPES: Record<Exclude<DemoPose, 'away'>, Shape> = {
  aero: { headY: 214, shoulderY: 246, shoulderHalf: 78, handsWide: 0, shiftX: 0, rock: 0 },
  'head-up': { headY: 192, shoulderY: 238, shoulderHalf: 80, handsWide: 0, shiftX: 0, rock: 0 },
  lean: { headY: 214, shoulderY: 246, shoulderHalf: 78, handsWide: 0, shiftX: 18, rock: 0 },
  // Sitting up with the forearms still on the pads: a slip, judged red.
  upright: { headY: 150, shoulderY: 200, shoulderHalf: 86, handsWide: 0, shiftX: 0, rock: 0 },
  basebar: { headY: 168, shoulderY: 212, shoulderHalf: 86, handsWide: 1, shiftX: 0, rock: 0 },
  climb: { headY: 104, shoulderY: 160, shoulderHalf: 90, handsWide: 1, shiftX: 0, rock: 16 },
};

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

/**
 * A synthetic camera: a rider on a trainer, filmed head-on, with an ArUco marker on the bike.
 * Drawn on a canvas and exposed as a MediaStream, so the whole pipeline runs without a camera.
 */
export class DemoCamera {
  readonly stream: MediaStream;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly noise: HTMLCanvasElement[];
  private readonly timer: number;
  private pose: DemoPose = 'away';
  private shape: Shape = { ...SHAPES.aero };
  private frame = 0;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = W;
    this.canvas.height = H;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas not available');
    this.ctx = ctx;
    this.noise = Array.from({ length: 4 }, () => makeNoise(128));
    this.draw();
    this.stream = this.canvas.captureStream(FPS);
    this.timer = window.setInterval(() => this.draw(), 1000 / FPS);
  }

  setPose(pose: DemoPose): void {
    this.pose = pose;
  }

  getPose(): DemoPose {
    return this.pose;
  }

  stop(): void {
    window.clearInterval(this.timer);
    for (const t of this.stream.getTracks()) t.stop();
  }

  private draw(): void {
    const ctx = this.ctx;
    const t = this.frame++ / FPS;
    const on = this.pose !== 'away';
    if (on) {
      const goal = SHAPES[this.pose as Exclude<DemoPose, 'away'>];
      const k = 0.12;
      this.shape = {
        headY: lerp(this.shape.headY, goal.headY, k),
        shoulderY: lerp(this.shape.shoulderY, goal.shoulderY, k),
        shoulderHalf: lerp(this.shape.shoulderHalf, goal.shoulderHalf, k),
        handsWide: lerp(this.shape.handsWide, goal.handsWide, k),
        shiftX: lerp(this.shape.shiftX, goal.shiftX, k),
        rock: lerp(this.shape.rock, goal.rock, k),
      };
    }

    // Room: plain wall, darker floor.
    const wall = ctx.createLinearGradient(0, 0, 0, 440);
    wall.addColorStop(0, '#cfccc5');
    wall.addColorStop(1, '#bdbab3');
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, W, 440);
    ctx.fillStyle = '#8f8b84';
    ctx.fillRect(0, 440, W, H - 440);

    // "Off the bike" removes rider and bike together: the background is captured with the bike
    // off the trainer, so the silhouette is always rider + bike.
    if (on) this.drawRiderAndBike(t);

    // Sensor noise, so the background model sees realistic per-pixel variation.
    const tile = this.noise[this.frame % this.noise.length]!;
    ctx.globalAlpha = 0.06;
    for (let y = 0; y < H; y += tile.height) for (let x = 0; x < W; x += tile.width) ctx.drawImage(tile, x, y);
    ctx.globalAlpha = 1;
  }

  private drawRiderAndBike(t: number): void {
    const ctx = this.ctx;
    const s = this.shape;
    const crank = Math.sin(t * 2 * Math.PI * 1.4) * 14;
    // Standing riders rock the bike-side upper body once per pedal stroke.
    const shift = s.shiftX + s.rock * Math.sin(t * 2 * Math.PI * 0.7);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Trainer and front wheel.
    ctx.fillStyle = '#2b2c30';
    roundRect(ctx, CX - 110, 500, 220, 14, 7);
    roundRect(ctx, CX - 34, 440, 68, 66, 10);
    ctx.fillStyle = '#141416';
    roundRect(ctx, CX - 7, 318, 14, 150, 7);

    // Legs: black shorts, skin calves, white shoes; knees move with the pedals.
    for (const side of [-1, 1] as const) {
      const knee = side * crank;
      const hip = { x: CX + side * 42, y: 330 };
      const kneeP = { x: CX + side * 74, y: 382 + knee };
      const foot = { x: CX + side * 52, y: 452 - knee * 0.6 };
      stroke(ctx, '#17181c', 36, hip, kneeP);
      stroke(ctx, '#c9977a', 24, kneeP, foot);
      ctx.fillStyle = '#f2f2f2';
      roundRect(ctx, foot.x - 16, foot.y - 6, 32, 16, 7);
    }

    // Torso, arms and head can shift sideways (leaning); bars and marker stay with the bike.
    ctx.save();
    ctx.translate(shift, 0);
    // Torso (navy jersey), foreshortened in aero.
    ctx.fillStyle = '#1f2f57';
    ctx.beginPath();
    ctx.moveTo(CX - s.shoulderHalf, s.shoulderY);
    ctx.quadraticCurveTo(CX, s.shoulderY - 22, CX + s.shoulderHalf, s.shoulderY);
    ctx.lineTo(CX + 58, 340);
    ctx.lineTo(CX - 58, 340);
    ctx.closePath();
    ctx.fill();

    // Arms: forearms on the extensions (aero) or hands wide on the hoods (sitting up).
    for (const side of [-1, 1] as const) {
      const shoulder = { x: CX + side * (s.shoulderHalf - 10), y: s.shoulderY + 8 };
      const elbow = { x: CX + side * lerp(46, 92, s.handsWide), y: lerp(286, s.shoulderY + 70, s.handsWide) };
      const hand = { x: CX + side * lerp(12, 84, s.handsWide), y: lerp(262, 300, s.handsWide) };
      stroke(ctx, '#1f2f57', 30, shoulder, elbow);
      stroke(ctx, '#c9977a', 22, elbow, hand);
    }

    // Bars and extension pads stay with the bike.
    ctx.translate(-shift, 0);
    ctx.fillStyle = '#0f1012';
    roundRect(ctx, CX - 96, 292, 192, 9, 4);
    roundRect(ctx, CX - 54, 280, 28, 10, 4);
    roundRect(ctx, CX + 26, 280, 28, 10, 4);

    ctx.translate(shift, 0);
    // Head: face under a white aero helmet with a dark visor.
    ctx.fillStyle = '#c9977a';
    ellipse(ctx, CX, s.headY + 16, 23, 24);
    ctx.fillStyle = '#ececec';
    ellipse(ctx, CX, s.headY - 4, 34, 28);
    ctx.fillStyle = '#23262d';
    roundRect(ctx, CX - 26, s.headY + 4, 52, 12, 6);

    ctx.restore();
    // ArUco marker (DICT_4X4_50, id 0) taped to the front of the bike.
    drawMarker(ctx, CX, 372, MARKER_PX);
  }
}

function stroke(ctx: CanvasRenderingContext2D, color: string, width: number, a: { x: number; y: number }, b: { x: number; y: number }): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

function ellipse(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number): void {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
}

/** Marker with its white quiet zone; `side` is the black square. */
function drawMarker(ctx: CanvasRenderingContext2D, cx: number, cy: number, side: number): void {
  const cells = MARKER_GRID + 2;
  const cell = side / cells;
  const x0 = Math.round(cx - side / 2);
  const y0 = Math.round(cy - side / 2);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x0 - cell, y0 - cell, side + 2 * cell, side + 2 * cell);
  ctx.fillStyle = '#000000';
  ctx.fillRect(x0, y0, side, side);
  ctx.fillStyle = '#ffffff';
  markerBits(0).forEach((white, i) => {
    if (!white) return;
    const r = Math.floor(i / MARKER_GRID);
    const c = i % MARKER_GRID;
    ctx.fillRect(x0 + (c + 1) * cell, y0 + (r + 1) * cell, cell, cell);
  });
}

function makeNoise(size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = Math.random() * 255;
    img.data[i * 4] = v;
    img.data[i * 4 + 1] = v;
    img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}
