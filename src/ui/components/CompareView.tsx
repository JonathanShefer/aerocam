import { useEffect, useRef, useState } from 'react';
import { formatDuration } from '../../metrics/holdTracker';
import { timeSavedS } from '../../physics/power';
import type { PhysicsSettings } from '../../settings/settings';
import { comparePositions, type SavedPosition } from '../../storage/positions';
import { formatArea, useObjectUrl } from './TargetSection';

/** Compare mode lists at most this many positions. */
export const COMPARE_MAX = 10;

interface Props {
  positions: readonly SavedPosition[];
  mirror: boolean;
  physics: PhysicsSettings;
  onClose: () => void;
}

/** Race distances for the time projection, km. */
const RACE_KM = [40, 90, 180] as const;

/** Saved positions sorted by area, plus a side-by-side before / after of any two. */
export function CompareView({ positions, mirror, physics, onClose }: Props) {
  // The 10 most recent positions.
  const recent = positions.slice(-COMPARE_MAX);
  const { basis, rows } = comparePositions(recent);
  const skipped = recent.length - rows.length;
  const [beforeId, setBeforeId] = useState(rows[rows.length - 1]?.position.id ?? '');
  const [afterId, setAfterId] = useState(rows[0]?.position.id ?? '');
  const before = rows.find((r) => r.position.id === beforeId);
  const after = rows.find((r) => r.position.id === afterId);
  const change = before && after && before.value > 0 ? after.value / before.value - 1 : null;

  return (
    <div className="compare-backdrop" role="dialog" aria-label="Compare positions">
      <div className="compare panel">
        <header className="drawer-head">
          <h2>Compare positions</h2>
          <button className="btn" onClick={onClose} aria-label="Close" title="Close (Esc)">
            ✕
          </button>
        </header>

        <div className="compare-sides">
          <Side title="Before" rows={rows} selected={beforeId} onSelect={setBeforeId} mirror={mirror} />
          <Side title="After" rows={rows} selected={afterId} onSelect={setAfterId} mirror={mirror} />
        </div>
        {change !== null && (
          <p className={`compare-change ${change < 0 ? 'tone-good' : change > 0 ? 'tone-bad' : ''}`}>
            After vs before: {change > 0 ? '+' : ''}
            {(change * 100).toFixed(1)}% frontal area
          </p>
        )}
        {change !== null && change !== 0 && (
          <p className="hint">
            Race time at {physics.refPowerW} W, flat, if Before has CdA {physics.cdaRef} m² (estimate):{' '}
            {RACE_KM.map((km) => {
              const model = { rho: physics.rho, massKg: physics.massKg, crr: physics.crr };
              const s = timeSavedS(km * 1000, physics.refPowerW, physics.cdaRef, physics.cdaRef * (1 + change), model);
              return `${km} km ${s >= 0 ? '−' : '+'}${formatDuration(Math.abs(s) * 1000)}`;
            }).join(' · ')}
          </p>
        )}

        <table className="compare-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Position</th>
              <th>{basis === 'm2' ? 'Area' : 'Silhouette'}</th>
              <th>vs best</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.position.id}>
                <td>{i + 1}</td>
                <td>{r.position.name}</td>
                <td className="num">{formatArea(r.position)}</td>
                <td className="num">{i === 0 ? 'best' : `+${(r.deltaVsBest * 100).toFixed(1)}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="hint">
          {basis === 'm2'
            ? 'All positions are calibrated, so they compare across sessions.'
            : 'Not all positions are calibrated: compared in pixels, valid only if the camera did not move.'}
          {skipped > 0 && ` ${skipped} position(s) from another camera resolution are left out.`}
        </p>
      </div>
    </div>
  );
}

interface SideProps {
  title: string;
  rows: ReturnType<typeof comparePositions>['rows'];
  selected: string;
  onSelect: (id: string) => void;
  mirror: boolean;
}

function Side({ title, rows, selected, onSelect, mirror }: SideProps) {
  const row = rows.find((r) => r.position.id === selected);
  return (
    <div className="compare-side">
      <div className="seg-row">
        <span className="stat-label">{title}</span>
        <select className="field" value={selected} onChange={(e) => onSelect(e.target.value)} aria-label={title}>
          {rows.map((r) => (
            <option key={r.position.id} value={r.position.id}>
              {r.position.name}
            </option>
          ))}
        </select>
      </div>
      {row && <SnapshotWithMask position={row.position} mirror={mirror} />}
      {row && <span className="compare-area">{formatArea(row.position)}</span>}
    </div>
  );
}

/** The saved frame with its averaged silhouette drawn over it. */
function SnapshotWithMask({ position, mirror }: { position: SavedPosition; mirror: boolean }) {
  const url = useObjectUrl(position.snapshot);
  const maskRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = maskRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const { maskWidth: w, maskHeight: h, mask } = position;
    canvas.width = w;
    canvas.height = h;
    const image = ctx.createImageData(w, h);
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      image.data[i * 4] = 34;
      image.data[i * 4 + 1] = 197;
      image.data[i * 4 + 2] = 94;
      image.data[i * 4 + 3] = 140;
    }
    ctx.putImageData(image, 0, 0);
  }, [position]);
  return (
    <div className={`compare-image${mirror ? ' mirrored' : ''}`} style={{ aspectRatio: `${position.maskWidth} / ${position.maskHeight}` }}>
      {url && <img src={url} alt={position.name} />}
      <canvas ref={maskRef} />
    </div>
  );
}
