import { createSpectrum } from './spectrum.mjs';

// One port per renderer. Frequent time updates never re-render the module tree.
export function createTransport(send, {confirmPlayback, pauseGlobalAudio, handleAudioControl, audioPreferences} = {}) {
  const listeners = new Set();
  const spectrum = createSpectrum();
  let preferences = send ? null : audioPreferences;
  let current = null;
  let handler = null;
  const publish = snapshot => {
    current = preferences ? {...snapshot,...preferences} : snapshot;
    for (const fn of listeners) fn(current);
  };
  return {
    confirmPlayback, pauseGlobalAudio, spectrum, publish,
    setPreferences(next) {
      if (send || !next) return;
      preferences = next;
      spectrum.setEqualizer(next.eqBands);
      if (current) publish(current);
    },
    bind(fn) {
      handler = fn;
      return () => {
        if (handler === fn) handler = null;
      };
    },
    dispatch(action, value) {
      if (send) return send({ action, value });
      if (!handleAudioControl?.(action, value)) return handler?.(action, value);
    },
    subscribe(fn) {
      listeners.add(fn);
      if (current) fn(current);
      return () => listeners.delete(fn);
    },
    snapshot() {
      return current;
    },
  };
}
