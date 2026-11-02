import { useEffect, useState } from 'react';
import type { RecordedTarget, RecorderState } from '../../metrics/targetRecorder';
import { TARGET_RECORD_MS } from '../../metrics/targetRecorder';
import type { SavedPosition } from '../../storage/positions';

const pxFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

export function formatArea(p: { areaM2: number | null; areaPx: number }): string {
  return p.areaM2 !== null ? `${p.areaM2.toFixed(3)} m²` : `${pxFormat.format(p.areaPx)} px`;
}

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
  /** Next default name, e.g. "Aero 3". */
  defaultName: string;
  onRecord: () => void;
  onCancelRecord: () => void;
  onSave: (name: string) => void;
  onDiscard: () => void;
  onSelect: (id: string | null) => void;
  onDelete: (id: string) => void;
  onCompare: () => void;
  onResetHold: () => void;
}

/** Main panel: record the best aero position, pick the active target. */
export function TargetSection(props: Props) {
  const { positions, activeId, recorder, countdown, pending } = props;

  let body;
  if (pending) {
    body = <SaveForm pending={pending} defaultName={props.defaultName} onSave={props.onSave} onDiscard={props.onDiscard} />;
  } else if (countdown !== null || recorder.status === 'recording') {
    const seconds = recorder.status === 'recording' ? Math.floor((recorder.progress * TARGET_RECORD_MS) / 1000) : 0;
    body = (
      <>
        <p className="hint tone-warn">
          {countdown !== null
            ? `Get into your best aero position… ${countdown}`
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
        <button className="btn btn-primary btn-block" onClick={props.onRecord}>
          Record target (15 s) <kbd>T</kbd>
        </button>
        {props.handsFree && <p className="hint">Hands-free: on the bike, hold both open hands up (10 fingers) for 1 second.</p>}
      </>
    );
  }

  return (
    <section className="mp-section">
      <h3 className="panel-title">Target position</h3>
      {body}
      {positions.length > 0 && (
        <ul className="positions">
          {positions.map((p) => (
            <PositionRow
              key={p.id}
              position={p}
              active={p.id === activeId}
              mirror={props.mirror}
              onSelect={() => props.onSelect(p.id === activeId ? null : p.id)}
              onDelete={() => props.onDelete(p.id)}
            />
          ))}
        </ul>
      )}
      {positions.length === 0 && !pending && (
        <p className="hint">Get on the bike, get into your best aero position, then record it. The silhouette turns green while you hold it.</p>
      )}
      <div className="seg-row">
        {positions.length >= 2 && (
          <button className="btn" onClick={props.onCompare}>
            Compare positions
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
  defaultName,
  onSave,
  onDiscard,
}: {
  pending: PendingTarget;
  defaultName: string;
  onSave: (name: string) => void;
  onDiscard: () => void;
}) {
  const [name, setName] = useState(defaultName);
  return (
    <form
      className="save-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(name);
      }}
    >
      <p className="hint tone-good">
        ✓ Recorded {formatArea(pending.rec)}
        {pending.rec.areaM2 === null && ' (not calibrated — compared in pixels)'}
      </p>
      <div className="seg-row">
        <input className="field" value={name} onChange={(e) => setName(e.target.value)} aria-label="Position name" autoFocus />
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
  onSelect: () => void;
  onDelete: () => void;
}

function PositionRow({ position, active, mirror, onSelect, onDelete }: RowProps) {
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
  return (
    <li className={`position${active ? ' active' : ''}`}>
      <button className="position-main" onClick={onSelect} aria-pressed={active} title={active ? 'Active target — click to clear' : 'Use as target'}>
        {url ? <img className={`thumb${mirror ? ' mirrored' : ''}`} src={url} alt="" /> : <span className="thumb" />}
        <span className="position-text">
          <span className="position-name">{position.name}</span>
          <span className="hint">
            {formatArea(position)} · {new Date(position.createdAt).toLocaleDateString()}
          </span>
        </span>
        {active && <span className="position-badge">Target</span>}
      </button>
      <button className="btn btn-icon" onClick={() => setConfirming(true)} aria-label={`Delete ${position.name}`} title="Delete">
        ✕
      </button>
    </li>
  );
}
