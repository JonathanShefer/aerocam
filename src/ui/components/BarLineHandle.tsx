import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

/** Keep the line off the very edges, where it could not be grabbed again. */
const MIN_V = 0.05;
const MAX_V = 0.95;
/** Arrow keys move the line by this share of the frame height (Shift: ×5). */
const KEY_STEP = 0.002;

const clampV = (v: number) => Math.min(MAX_V, Math.max(MIN_V, v));

/**
 * The base bar line as something you can grab: follows the pointer 1:1 from where it was grabbed
 * (no jump to the cursor), keeps tracking outside the band through pointer capture, and moves with
 * the arrow keys. Lives in the unmirrored layer over the stage; a horizontal line reads the same
 * either way.
 */
export function BarLineHandle({ v, onChange }: { v: number; onChange: (v: number) => void }) {
  const band = useRef<HTMLDivElement>(null);
  const grab = useRef<{ offsetPx: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const vAt = (clientY: number, offsetPx: number): number | null => {
    const box = band.current?.parentElement?.getBoundingClientRect();
    return box && box.height > 0 ? clampV((clientY - offsetPx - box.top) / box.height) : null;
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const box = band.current?.parentElement?.getBoundingClientRect();
    if (!box) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = { offsetPx: e.clientY - (box.top + v * box.height) };
    setDragging(true);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!grab.current) return;
    const next = vAt(e.clientY, grab.current.offsetPx);
    if (next !== null) onChange(next);
  };
  const onPointerUp = () => {
    grab.current = null;
    setDragging(false);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = KEY_STEP * (e.shiftKey ? 5 : 1);
    if (e.key === 'ArrowUp') onChange(clampV(v - step));
    else if (e.key === 'ArrowDown') onChange(clampV(v + step));
    else return;
    e.preventDefault();
  };

  return (
    <div
      ref={band}
      className={`bar-handle${dragging ? ' dragging' : ''}`}
      style={{ top: `${v * 100}%` }}
      role="slider"
      tabIndex={0}
      aria-label="Base bar line"
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(v * 100)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
    >
      <span className="bar-handle-line" aria-hidden />
      <span className="bar-handle-grip">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4" />
        </svg>
        Base bar
      </span>
    </div>
  );
}
