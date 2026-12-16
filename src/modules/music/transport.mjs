import { createSpectrum } from './spectrum.mjs';

// One port per renderer. Frequent time updates never re-render the module tree.
export function createTransport(send, {confirmPlayback, pauseGlobalAudio} = {}) {
  const listeners = new Set();
  let current = null;
  let handler = null;
  return {
    confirmPlayback, pauseGlobalAudio,
    spectrum: createSpectrum(),
    bind(fn) {
      handler = fn;
      return () => {
        if (handler === fn) handler = null;
      };
    },
    dispatch(action, value) {
      if (send) return send({ action, value });
      handler?.(action, value);
    },
    publish(snapshot) {
      current = snapshot;
      for (const fn of listeners) fn(snapshot);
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
