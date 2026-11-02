import { useEffect, useRef } from 'react';
import { cueDue } from '../metrics/holdTracker';
import type { TrainingSettings } from '../settings/settings';
import { cueBeep } from './sounds';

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
    if (settings.cueSound) cueBeep();
    if (settings.cueVoice) speak('Get back in position');
  }, [outOfGreenMs, settings]);
}
