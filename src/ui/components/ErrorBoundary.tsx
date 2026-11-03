import { Component, type ReactNode } from 'react';

interface State {
  error: Error | null;
}

/**
 * A crash in the UI shows what happened and a way back instead of a blank screen. Saved positions
 * and sessions live in IndexedDB and are not touched by a reload.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error): void {
    console.error('AeroCam crashed', error);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="crash">
        <div className="crash-card panel" role="alert">
          <h1>Something went wrong</h1>
          <p className="hint">Your saved positions and sessions are safe. Reload to continue.</p>
          <pre className="crash-detail">{error.message}</pre>
          <button className="btn btn-primary" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      </div>
    );
  }
}
