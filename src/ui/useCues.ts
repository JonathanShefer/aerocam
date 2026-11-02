import { useEffect, useRef } from 'react';
import { cueDue } from '../metrics/holdTracker';
import type { TrainingSettings } from '../settings/settings';

let audio: AudioContext | null = null;

/** Two short tones. AudioContext needs a user gesture first; any key/click in the app counts. */
function beep(): void {
  try {
    audio ??= new AudioContext();
    const ctx = audio;
    void ctx.resume();
    [0, 0.18].forEach((offset, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = i === 0 ? 880 : 660;
      const t = ctx.currentTime + offset;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.16);
    });
  } catch {
    // No audio: cues stay silent.
  }
}

/** Speak with an on-device voice only — online voices would send the text to a server. */
function speak(text: string): void {
  const synth = typeof speechSynthesis === 'undefined' ? null : speechSynthesis;
  const voice = synth?.getVoices().find((v) => v.localService && v.lang.startsWith('en'));
  if (!synth || !voice) return;
  const u = new SpeechSynthesisUtterance(text);
  u.voice = voice;
  u.rate = 1.1;
  synth.speak(u);
}

/** Beep / voice after N s out of green, repeated every N s while still out. */
export function useCues(outOfGreenMs: number | null, settings: TrainingSettings): void {
  const lastCue = useRef(-Infinity);
  useEffect(() => {
    if (outOfGreenMs === null || outOfGreenMs === 0) {
      lastCue.current = -Infinity;
      return;
    }
    if (!settings.cueSound && !settings.cueVoice) return;
    const now = performance.now();
    if (!cueDue(outOfGreenMs, now - lastCue.current, settings.cueAfterSeconds * 1000)) return;
    lastCue.current = now;
    if (settings.cueSound) beep();
    if (settings.cueVoice) speak('Get back in position');
  }, [outOfGreenMs, settings]);
}
