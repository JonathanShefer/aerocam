let audio: AudioContext | null = null;

/**
 * Short sine tones. Browsers allow sound only after the page got a click or key press — any
 * click in the app (e.g. Capture background) unlocks it for the rest of the session.
 */
function tones(notes: readonly { freq: number; at: number; dur: number }[], volume = 0.3): void {
  try {
    audio ??= new AudioContext();
    const ctx = audio;
    void ctx.resume();
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = n.freq;
      const t = ctx.currentTime + n.at;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(volume, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + n.dur);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + n.dur + 0.01);
    }
  } catch {
    // No audio: stays silent.
  }
}

/** Out of green for too long: high-low. */
export const cueBeep = () =>
  tones([
    { freq: 880, at: 0, dur: 0.15 },
    { freq: 660, at: 0.18, dur: 0.15 },
  ]);
/** Gesture seen: quick rising pair. */
export const gestureBeep = () =>
  tones([
    { freq: 660, at: 0, dur: 0.1 },
    { freq: 990, at: 0.12, dur: 0.12 },
  ]);
/** One countdown second. */
export const tickBeep = () => tones([{ freq: 660, at: 0, dur: 0.12 }], 0.25);
/** Recording starts: long high tone. */
export const goBeep = () => tones([{ freq: 1320, at: 0, dur: 0.5 }]);
/** Recording done: two high tones. */
export const doneBeep = () =>
  tones([
    { freq: 1320, at: 0, dur: 0.15 },
    { freq: 1320, at: 0.2, dur: 0.15 },
  ]);
/** Not saved, try again: two low falling tones (unlike the high saved / done sounds). */
export const retryBeep = () =>
  tones([
    { freq: 520, at: 0, dur: 0.18 },
    { freq: 390, at: 0.22, dur: 0.3 },
  ]);
/** Saved: rising three-note chime. */
export const savedBeep = () =>
  tones([
    { freq: 880, at: 0, dur: 0.12 },
    { freq: 1100, at: 0.14, dur: 0.12 },
    { freq: 1320, at: 0.28, dur: 0.25 },
  ]);
