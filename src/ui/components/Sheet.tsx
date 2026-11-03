import { useEffect, useRef, type ReactNode } from 'react';
import { usePresence } from '../usePresence';
import { Icon } from './Icon';

/** Matches the longest exit transition in .sheet (styles.css). */
const SHEET_EXIT_MS = 380;

interface Props {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}

/**
 * A glass sheet that slides in from the right edge and leaves the same way, over the camera
 * (no scrim: riding continues behind it). Focus moves into it on open and back to the opener on
 * close.
 */
export function Sheet({ open, title, onClose, children }: Props) {
  const { mounted, closing } = usePresence(open, SHEET_EXIT_MS);
  const ref = useRef<HTMLElement>(null);
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement;
    ref.current?.focus({ preventScroll: true });
    return () => {
      if (opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true });
    };
  }, [open]);

  if (!mounted) return null;
  return (
    <aside ref={ref} className="sheet" data-closing={closing || undefined} role="dialog" aria-label={title} tabIndex={-1} aria-hidden={closing || undefined}>
      <header className="sheet-head">
        <h2>{title}</h2>
        <button className="btn btn-round" onClick={onClose} aria-label={`Close ${title.toLowerCase()}`} title="Close (Esc)">
          <Icon name="close" />
        </button>
      </header>
      <div className="sheet-body">{children}</div>
    </aside>
  );
}
