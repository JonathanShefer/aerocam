import { useEffect, useState } from 'react';
import { Icon } from './Icon';
import type { RecordedTarget, RecorderState } from '../../metrics/targetRecorder';
import { TARGET_RECORD_MS } from '../../metrics/targetRecorder';
import { KIND_LABELS, POSITION_KINDS, type PositionKind } from '../../metrics/positionKind';
import { POSITION_NAME_MAX, type DetectionSnapshot, type SavedPosition } from '../../storage/positions';
import { CELL_CSS } from '../zoneColor';

const pxFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

export function formatArea(p: { areaM2: number | null; areaPx: number }): string {
  return p.areaM2 !== null ? `${p.areaM2.toFixed(3)} m²` : `${pxFormat.format(p.areaPx)} px`;
}

/** "Today 14:02", "Yesterday 09:10", "3 Nov". */
export function formatWhen(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const day = (t: number) => new Date(t).toDateString();
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (day(ms) === day(now)) return `Today ${time}`;
  if (day(ms) === day(now - 86_400_000)) return `Yesterday ${time}`;
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

import { steadyEnough } from '../targetGuards';
export { steadyEnough };

const steadyText = (s: number) => `±${(s * 100).toFixed(1)}%`;

/** Object URL for a blob, revoked when it changes or the component goes away. */
export function useObjectUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return;
    }
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}

export interface PendingTarget {
  rec: RecordedTarget;
  snapshot: Blob | null;
  /** Mask settings while it was recorded (auto-tune may change them before Save). */
  detection: DetectionSnapshot;
}

interface Props {
  positions: readonly SavedPosition[];
  activeId: string | null;
  recorder: RecorderState;
  countdown: number | null;
  pending: PendingTarget | null;
  mirror: boolean;
  /** Hands-free start (10 fingers) is on. */
  handsFree: boolean;
  /** Next default name per kind, e.g. "Aero 3", "Base bar". */
  defaultNames: Record<PositionKind, string>;
  /** Yellow zone limit (0.04 = 4 %), to judge how steady a recording was. */
  yellowLimit: number;
  /** Why targets cannot be recorded or picked right now (a session runs), or null. */
  lockedReason: string | null;
  onRecord: () => void;
  onCancelRecord: () => void;
  onSave: (name: string, kind: PositionKind) => void;
  onDiscard: () => void;
  onSelect: (id: string | null) => void;
  onDelete: (id: string) => void;
  onCompare: () => void;
  onResetHold: () => void;
  onBreak: boolean;
  onToggleBreak: () => void;
}

/** Main panel: record the best aero position, pick the active target. */
export function TargetSection(props: Props) {
  const { positions, activeId, recorder, countdown, pending } = props;

  let body;
  if (pending) {
    body = (
      <SaveForm
        pending={pending}
        defaultNames={props.defaultNames}
        yellowLimit={props.yellowLimit}
        onSave={props.onSave}
        onDiscard={props.onDiscard}
        onRetry={props.onRecord}
      />
    );
  } else if (countdown !== null || recorder.status === 'recording') {
    const seconds = recorder.status === 'recording' ? Math.floor((recorder.progress * TARGET_RECORD_MS) / 1000) : 0;
    body = (
      <>
        <p className="hint tone-warn">
          {countdown !== null
            ? `Get into the position you want to record… ${countdown}`
            : `Recording — hold it, keep pedaling… ${seconds}/${TARGET_RECORD_MS / 1000} s`}
        </p>
        {recorder.status === 'recording' && (
          <div className="progress">
            <div className="progress-fill" style={{ width: `${recorder.progress * 100}%` }} />
          </div>
        )}
        <button className="btn" onClick={props.onCancelRecord}>
          Cancel
        </button>
      </>
    );
  } else {
    body = (
      <>
        {recorder.status === 'failed' && <p className="hint tone-bad">{recorder.reason}</p>}
        <button className="btn btn-primary btn-block" onClick={props.onRecord} disabled={props.lockedReason !== null}>
          Record target (15 s) <kbd>T</kbd>
        </button>
        {props.lockedReason !== null ? (
          <p className="hint">{props.lockedReason}</p>
        ) : (
          props.handsFree && <p className="hint">From the bike: both open hands for 3 s records a target.</p>
        )}
      </>
    );
  }

  return (
    <section className="mp-section">
      <h3 className="panel-title">Target positions</h3>
      {body}
      {positions.length > 0 && (
        <ul className="positions">
          {positions.map((p) => (
            <PositionRow
              key={p.id}
              position={p}
              active={p.id === activeId}
              mirror={props.mirror}
              yellowLimit={props.yellowLimit}
              lockedReason={props.lockedReason}
              onSelect={() => p.kind === 'aero' && props.onSelect(p.id === activeId ? null : p.id)}
              onDelete={() => props.onDelete(p.id)}
            />
          ))}
        </ul>
      )}
      {positions.length === 0 && !pending && (
        <p className="hint">Get on the bike, get into your best aero position, then record it. The silhouette turns green while you hold it.</p>
      )}
      {activeId !== null && !pending && !positions.some((p) => p.kind !== 'aero') && (
        <p className="hint">Tip: also record a base bar and a climbing position, so they never count against your aero time.</p>
      )}
      <div className="seg-row">
        {positions.filter((p) => p.kind === 'aero').length >= 2 && (
          <button className="btn" onClick={props.onCompare}>
            Compare positions
          </button>
        )}
        {activeId !== null && (
          <button
            className={`btn btn-toggle${props.onBreak ? ' on' : ''}`}
            aria-pressed={props.onBreak}
            onClick={props.onToggleBreak}
            title="Out of position on purpose (drink, stand, base bar): the clocks pause. Ends by itself after 2 s back in green."
          >
            {props.onBreak ? 'End break' : 'Break'} <kbd>P</kbd>
          </button>
        )}
        {activeId !== null && (
          <button className="btn" onClick={props.onResetHold} title="Start the time-in-green clocks over">
            Reset clocks
          </button>
        )}
      </div>
    </section>
  );
}

function SaveForm({
  pending,
  defaultNames,
  yellowLimit,
  onSave,
  onDiscard,
  onRetry,
}: {
  pending: PendingTarget;
  defaultNames: Record<PositionKind, string>;
  yellowLimit: number;
  onSave: (name: string, kind: PositionKind) => void;
  onDiscard: () => void;
  onRetry: () => void;
}) {
  const steadiness = pending.rec.steadiness;
  const shaky = steadiness !== null && !steadyEnough(steadiness, yellowLimit);
  const [kind, setKind] = useState<PositionKind>('aero');
  const [name, setName] = useState(defaultNames.aero);
  // Follow the kind with the default name until the rider types their own.
  const [typed, setTyped] = useState(false);
  const pickKind = (k: PositionKind) => {
    setKind(k);
    if (!typed) setName(defaultNames[k]);
  };
  return (
    <form
      className="save-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(name, kind);
      }}
    >
      <p className="hint tone-good with-icon">
        <Icon name="check" /> Recorded {formatArea(pending.rec)}
        {pending.rec.areaM2 === null && ' (not calibrated — compared in pixels)'}
        {steadiness !== null && !shaky && ` · held steady ${steadyText(steadiness)}`}
      </p>
      {shaky && (
        <div className="notice-inline tone-warn">
          <p className="hint with-icon">
            <Icon name="warning" /> Not steady: the area moved {steadyText(steadiness)} while recording, and yellow starts at{' '}
            {Math.round(yellowLimit * 100)}%. The colour would flicker on its own. Hold still and record again, or save it anyway.
          </p>
          <button className="btn" type="button" onClick={onRetry}>
            Record again
          </button>
        </div>
      )}
      <div className="seg-row" role="radiogroup" aria-label="Kind of position">
        {POSITION_KINDS.map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={kind === k}
            className={`btn btn-toggle${kind === k ? ' on' : ''}`}
            onClick={() => pickKind(k)}
          >
            {KIND_LABELS[k]}
          </button>
        ))}
      </div>
      <p className="hint">
        {kind === 'aero'
          ? 'Aero: becomes your target; the silhouette is judged against it.'
          : kind === 'basebar'
            ? 'Base bar: hands wide on the bars. Recognised while riding and counted apart.'
            : 'Climbing: sitting up or standing. Recognised while riding and not counted.'}
      </p>
      <div className="seg-row">
        <input
          className="field"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setTyped(true);
          }}
          aria-label="Position name"
          maxLength={POSITION_NAME_MAX}
          autoFocus
        />
        <button className="btn btn-primary" type="submit">
          Save
        </button>
        <button className="btn" type="button" onClick={onDiscard}>
          Discard
        </button>
      </div>
    </form>
  );
}

interface RowProps {
  position: SavedPosition;
  active: boolean;
  mirror: boolean;
  yellowLimit: number;
  lockedReason: string | null;
  onSelect: () => void;
  onDelete: () => void;
}

function PositionRow({ position, active, mirror, yellowLimit, lockedReason, onSelect, onDelete }: RowProps) {
  const url = useObjectUrl(position.snapshot);
  // Confirm inside the row: browser confirm() dialogs are not shown everywhere (e.g. embedded pages).
  const [confirming, setConfirming] = useState(false);
  if (confirming) {
    return (
      <li className="position confirm">
        <span className="position-text">
          <span className="position-name">Delete {position.name}?</span>
        </span>
        <button className="btn btn-danger" onClick={onDelete}>
          Delete
        </button>
        <button className="btn" onClick={() => setConfirming(false)} autoFocus>
          Keep
        </button>
      </li>
    );
  }
  const aero = position.kind === 'aero';
  // Picking (or clearing) a target mid-ride would swap the reference: locked while a session runs.
  const selectLocked = aero && lockedReason !== null;
  return (
    <li className={`position${active ? ' active' : ''}`}>
      <button
        className="position-main"
        onClick={onSelect}
        disabled={selectLocked}
        aria-pressed={aero ? active : undefined}
        title={
          !aero
            ? `${KIND_LABELS[position.kind]}: recognised while riding`
            : selectLocked
              ? (lockedReason ?? undefined)
              : active
                ? 'Active target — click to clear'
                : 'Use as target'
        }
      >
        {url ? <img className={`thumb${mirror ? ' mirrored' : ''}`} src={url} alt="" /> : <span className="thumb" />}
        <span className="position-text">
          <span className="position-name" dir="auto" title={position.name}>
            {position.name}
          </span>
          <span className="hint position-meta">
            {formatArea(position)}
            {position.steadiness != null && (
              <span
                className={steadyEnough(position.steadiness, yellowLimit) ? '' : 'tone-warn'}
                title="How steady the position was held while it was recorded"
              >
                {' · '}
                {steadyText(position.steadiness)}
              </span>
            )}
            {' · '}
            {formatWhen(position.createdAt)}
          </span>
        </span>
        {active && <span className="position-badge">Target</span>}
        {position.kind !== 'aero' && (
          <span className="kind-badge" style={{ color: CELL_CSS[position.kind] }}>
            {KIND_LABELS[position.kind]}
          </span>
        )}
      </button>
      <button
        className="btn btn-icon"
        onClick={() => setConfirming(true)}
        disabled={active && lockedReason !== null}
        aria-label={`Delete ${position.name}`}
        title={active && lockedReason !== null ? lockedReason : 'Delete'}
      >
        <Icon name="close" />
      </button>
    </li>
  );
}
