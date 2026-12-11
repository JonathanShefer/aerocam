import { useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { centerFromCorner, keepOnStage, type CardCenter, type Size } from '../cardPlacement';
import { GUIDE_STEPS, type GuideAction, type GuideView } from '../guideFlow';
import { Icon } from './Icon';

const ACTION_LABELS: Record<GuideAction, string> = {
  capture: 'Capture empty room',
  'confirm-bar': "Yes, that's the base bar",
  'skip-calibration': 'Go on in pixels',
  'skip-tuning': 'Go on without tuning',
  record: 'Record target',
  'start-session': 'Start the ride',
  retune: 'Tune again',
  recalibrate: 'Calibrate again',
};

/** What a fallback costs, said under the buttons (Rouvy names a limited mode's cost up front). */
const ACTION_COST: Partial<Record<GuideAction, string>> = {
  'skip-calibration': 'Percent vs target stays valid; cm and m² are hidden.',
  'skip-tuning': 'Detection keeps its current settings; the outline may be rougher.',
};

/** Keyboard key shown on the button, where one exists. */
const ACTION_KEYS: Partial<Record<GuideAction, string>> = { capture: 'B', record: 'T' };

interface Props {
  view: GuideView;
  closing: boolean;
  onAction: (action: GuideAction) => void;
  /** A second, quieter choice (e.g. snap the line back to the marker). */
  secondary?: { label: string; onClick: () => void } | null;
  /** Back to the previous setup step; null on the first one. */
  onBack: (() => void) | null;
  /** Forward again after going back; null on the current step. */
  onNext: (() => void) | null;
  /** Where the rider moved the card; null = its usual place. */
  position: CardCenter | null;
  onMove: (position: CardCenter | null) => void;
}

/** One arrow key press on the handle, as a share of the stage. */
const NUDGE = 0.03;

const sizeOf = (el: Element): Size => ({ width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height });

/**
 * One instruction at a time, written on the camera: where you are in the setup, what to do now,
 * and the one button that does it. The text is keyed by step, so a new instruction arrives with a
 * short blur-fade instead of swapping in place.
 */
export function CoachCard({ view, closing, onAction, secondary, onBack, onNext, position, onMove }: Props) {
  const cardRef = useRef<HTMLElement>(null);
  const cost = (view.action && ACTION_COST[view.action]) ?? (view.secondary && ACTION_COST[view.secondary.action]) ?? null;
  const drag = useRef<{ grabX: number; grabY: number; center: CardCenter | null } | null>(null);

  const place = (center: CardCenter | null) => {
    const card = cardRef.current;
    const stage = card?.parentElement;
    if (!card || !stage) return null;
    if (!center) {
      card.style.left = '';
      card.style.top = '';
      return null;
    }
    const kept = keepOnStage(center, sizeOf(card), sizeOf(stage));
    card.style.left = `${kept.x * 100}%`;
    card.style.top = `${kept.y * 100}%`;
    return kept;
  };

  // Each step has its own height, and the window can change: the card stays whole on the stage.
  useLayoutEffect(() => {
    place(position);
    const onResize = () => place(position);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [position, view]);

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as Element).closest('button:not(.coach-grip)')) return;
    const box = e.currentTarget.getBoundingClientRect();
    drag.current = { grabX: e.clientX - box.left, grabY: e.clientY - box.top, center: null };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    const stage = e.currentTarget.parentElement;
    if (!d || !stage) return;
    const box = stage.getBoundingClientRect();
    e.currentTarget.dataset['moved'] = '';
    d.center = place(centerFromCorner(e.clientX - box.left - d.grabX, e.clientY - box.top - d.grabY, sizeOf(e.currentTarget), box));
  };
  const onPointerUp = () => {
    if (drag.current?.center) onMove(drag.current.center);
    drag.current = null;
  };
  const onGripKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const step = { ArrowLeft: [-NUDGE, 0], ArrowRight: [NUDGE, 0], ArrowUp: [0, -NUDGE], ArrowDown: [0, NUDGE] }[e.key];
    const card = cardRef.current;
    const stage = card?.parentElement;
    if (!step || !card || !stage) return;
    e.preventDefault();
    const c = card.getBoundingClientRect();
    const s = stage.getBoundingClientRect();
    const from = position ?? { x: (c.left + c.width / 2 - s.left) / s.width, y: (c.top + c.height / 2 - s.top) / s.height };
    onMove(keepOnStage({ x: from.x + step[0]!, y: from.y + step[1]! }, c, s));
  };

  return (
    <section
      ref={cardRef}
      className="coach"
      data-moved={position ? '' : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={(e) => {
        if (!(e.target as Element).closest('button:not(.coach-grip)')) onMove(null);
      }}
      // While checking the base bar the bike is what you look at: the card moves up out of the way.
      data-place={view.step === 'bar' ? 'top' : undefined}
      data-closing={closing || undefined}
      aria-live="polite"
      aria-label="Setup guide"
    >
      <button className="coach-grip" aria-label="Move this card with the arrow keys" title="Drag to move. Double-click to put it back." onKeyDown={onGripKey}>
        <span aria-hidden />
      </button>
      <div className="coach-nav">
        <button className="coach-nav-btn" onClick={onBack ?? undefined} disabled={!onBack} aria-label="Previous step" title="Previous step">
          <Icon name="chevronLeft" size={18} />
        </button>
        <ol className="coach-steps" aria-label={`Step ${view.index + 1} of ${GUIDE_STEPS.length}`}>
          {GUIDE_STEPS.map((s, i) => (
            <li key={s.id} className="coach-step" data-state={i < view.index ? 'done' : i === view.index ? 'now' : 'next'}>
              <span className="coach-step-bar" aria-hidden />
              <span className="coach-step-label">
                {i < view.index && <Icon name="check" size={11} />}
                {s.label}
              </span>
            </li>
          ))}
        </ol>
        <button className="coach-nav-btn" onClick={onNext ?? undefined} disabled={!onNext} aria-label="Next step" title="Next step">
          <Icon name="chevronRight" size={18} />
        </button>
      </div>
      <div className="coach-content" key={`${view.step}:${view.title}`}>
        <h2 className="coach-title">{view.title}</h2>
        <p className="coach-detail">{view.detail}</p>
      </div>
      {(view.action || secondary) && (
        <div className="coach-actions">
          {view.action && (
            <button
              className={`btn ${view.action === 'skip-calibration' ? '' : 'btn-primary'} coach-btn`}
              onClick={() => onAction(view.action!)}
            >
              {ACTION_LABELS[view.action]}
              {ACTION_KEYS[view.action] && <kbd>{ACTION_KEYS[view.action]}</kbd>}
            </button>
          )}
          {secondary && (
            <button className="btn coach-btn" onClick={secondary.onClick}>
              {secondary.label}
            </button>
          )}
        </div>
      )}
      {cost && <p className="coach-cost">{cost}</p>}
    </section>
  );
}
