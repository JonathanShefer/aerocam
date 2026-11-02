export type CameraProblemKind =
  | 'permission-denied'
  | 'camera-busy'
  | 'no-camera'
  | 'disconnected'
  | 'unsupported'
  | 'unknown';

export interface CameraProblem {
  kind: CameraProblemKind;
  /** Raw browser error text, shown small for debugging. */
  detail: string;
}

function errorName(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'name' in err && typeof err.name === 'string') {
    return err.name;
  }
  return '';
}

function errorMessage(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'message' in err && typeof err.message === 'string') {
    return err.message;
  }
  return String(err);
}

/** Map a getUserMedia rejection to something we can explain to the rider. */
export function classifyCameraError(err: unknown): CameraProblem {
  const name = errorName(err);
  const detail = name ? `${name}: ${errorMessage(err)}` : errorMessage(err);
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return { kind: 'permission-denied', detail };
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return { kind: 'camera-busy', detail };
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return { kind: 'no-camera', detail };
    case 'TypeError':
      return { kind: 'unsupported', detail };
    default:
      return { kind: 'unknown', detail };
  }
}
