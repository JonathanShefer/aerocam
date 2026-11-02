/**
 * Keeps the screen awake while live. The browser drops the lock when the tab is
 * hidden, so we re-acquire it when the tab becomes visible again.
 */
export class ScreenWakeLock {
  private sentinel: WakeLockSentinel | null = null;
  private wanted = false;

  constructor(private readonly onChange: (active: boolean) => void = () => {}) {}

  static isSupported(): boolean {
    return typeof navigator !== 'undefined' && 'wakeLock' in navigator;
  }

  private readonly handleVisibility = () => {
    if (this.wanted && document.visibilityState === 'visible' && this.sentinel === null) {
      void this.acquire();
    }
  };

  async enable(): Promise<void> {
    if (this.wanted) return;
    this.wanted = true;
    document.addEventListener('visibilitychange', this.handleVisibility);
    await this.acquire();
  }

  async disable(): Promise<void> {
    this.wanted = false;
    document.removeEventListener('visibilitychange', this.handleVisibility);
    const sentinel = this.sentinel;
    this.sentinel = null;
    if (sentinel) await sentinel.release().catch(() => undefined);
    this.onChange(false);
  }

  private async acquire(): Promise<void> {
    if (!ScreenWakeLock.isSupported() || document.visibilityState !== 'visible') return;
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      if (!this.wanted) {
        await sentinel.release();
        return;
      }
      this.sentinel = sentinel;
      this.onChange(true);
      sentinel.addEventListener('release', () => {
        if (this.sentinel === sentinel) this.sentinel = null;
        this.onChange(false);
      });
    } catch {
      this.onChange(false);
    }
  }
}
