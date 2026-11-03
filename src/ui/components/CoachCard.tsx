import { GUIDE_STEPS, type GuideAction, type GuideView } from '../guideFlow';
import { Icon } from './Icon';

const ACTION_LABELS: Record<GuideAction, string> = {
  capture: 'Capture empty room',
  'confirm-bar': "Yes, that's the base bar",
  'skip-calibration': 'Go on in pixels',
  record: 'Record target',
  'start-session': 'Start session',
};

/** Keyboard key shown on the button, where one exists. */
const ACTION_KEYS: Partial<Record<GuideAction, string>> = { capture: 'B', record: 'T' };

interface Props {
  view: GuideView;
  closing: boolean;
  onAction: (action: GuideAction) => void;
  /** A second, quieter choice (e.g. snap the line back to the marker). */
  secondary?: { label: string; onClick: () => void } | null;
}

/**
 * One instruction at a time, written on the camera: where you are in the setup, what to do now,
 * and the one button that does it. The text is keyed by step, so a new instruction arrives with a
 * short blur-fade instead of swapping in place.
 */
export function CoachCard({ view, closing, onAction, secondary }: Props) {
  return (
    <section
      className="coach"
      // While checking the base bar the bike is what you look at: the card moves up out of the way.
      data-place={view.step === 'bar' ? 'top' : undefined}
      data-closing={closing || undefined}
      aria-live="polite"
      aria-label="Setup guide"
    >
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
    </section>
  );
}
