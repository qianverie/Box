import { canEqualize, createEqualizer } from './equalizer.mjs';

// Collapse the linear FFT into logarithmic bands. Values stay local to the
// renderer except for the small byte packet sent to a detached music view.
export const BAND_COUNT = 48;
export function makeBins(sampleRate, size) {
  const hz = sampleRate / size;
  const high = Math.min(16000, sampleRate / 2);
  const bins = new Uint16Array(BAND_COUNT + 1);
  for (let j = 0; j <= BAND_COUNT; j++) {
    bins[j] = Math.min(
      size / 2,
      Math.max(j ? bins[j - 1] + 1 : 1, Math.round((42 * (high / 42) ** (j / BAND_COUNT)) / hz)),
    );
  }
  return bins;
}

export function readBands(db, bins, out) {
  for (let j = 0; j < out.length; j++) {
    let peak = -Infinity;
    for (let i = bins[j]; i < bins[j + 1]; i++) peak = Math.max(peak, db[i]);
    // Mild high-frequency compensation without normalizing digital silence.
    out[j] = Math.max(0, Math.min(255, Math.round((peak + 76 + j * 0.18) * 4.1)));
  }
  return out;
}

// Tap the active EQ output if available. With native playback, use a read-only
// captured track. Disconnecting a viewer must never break the audible path.
function monitor(audio, emit, graph) {
  let context,
    stream,
    source,
    fft,
    timer,
    disposed = false;
  const events = new AbortController();
  function end() {
    if (disposed) return;
    disposed = true;
    events.abort();
    clearInterval(timer);
    if (graph && source && fft) {
      try { source.disconnect(fft); } catch {}
    } else if (!graph) source?.disconnect();
    for (const track of stream?.getTracks() || []) track.stop();
    if (!graph) context?.close().catch(() => {});
    emit(null);
  }
  // Chromium may report "play" before the stream exposes any tracks.
  function connect() {
    if (disposed || source || (!graph && !stream?.getAudioTracks().length)) return;
    try {
      context = graph?.context || new AudioContext({ latencyHint: 'playback' });
      source = graph?.output || context.createMediaStreamSource(stream);
      fft = context.createAnalyser();
      fft.fftSize = 4096;
      fft.smoothingTimeConstant = 0.36;
      source.connect(fft);
      const db = new Float32Array(fft.frequencyBinCount);
      const bins = makeBins(context.sampleRate, fft.fftSize);
      const out = new Uint8Array(BAND_COUNT);
      if (context.state === 'suspended') context.resume().catch(() => {});
      timer = setInterval(() => {
        if (
          audio.paused ||
          audio.muted ||
          !audio.volume ||
          audio.readyState < 2 ||
          context.state !== 'running'
        ) {
          emit(null);
          return;
        }
        fft.getFloatFrequencyData(db);
        emit(readBands(db, bins, out));
      }, 1000 / 30);
    } catch {
      end();
    }
  }
  function start() {
    if (disposed || stream || audio.readyState < 2 || audio.paused) return;
    if (graph) return connect();
    try {
      stream = audio.captureStream();
      stream.addEventListener('addtrack', connect, { signal: events.signal });
      connect();
    } catch {
      end();
    }
  }
  audio.addEventListener('playing', start, { signal: events.signal });
  audio.addEventListener('loadeddata', start, { signal: events.signal });
  start();
  return end;
}

export function createSpectrum(start = monitor) {
  const listeners = new Set();
  let stop = null,
    audio = null;
  const publish = (frame) => {
    for (const fn of listeners) fn(frame);
  };
  const sync = () => {
    if (audio && listeners.size) {
      if (!stop) stop = start(audio, publish, equalizer.output(audio));
    } else if (stop) {
      stop();
      stop = null;
    }
  };
  const equalizer = createEqualizer(element => {
    if (audio !== element) return;
    stop?.();
    stop = null;
    sync();
  });
  return {
    publish, canEqualize,
    setEqualizer(bands) {
      equalizer.setBands(bands);
      if (audio) equalizer.attach(audio);
    },
    release(element) {
      if (audio === element) {
        audio = null;
        sync();
      }
      equalizer.release(element);
    },
    watch(fn) {
      listeners.add(fn);
      sync();
      return () => {
        listeners.delete(fn);
        sync();
      };
    },
    attach(element) {
      if (audio !== element) {
        stop?.();
        stop = null;
        audio = element;
        equalizer.attach(element);
        sync();
      }
      return () => {
        if (audio === element) {
          audio = null;
          sync();
        }
      };
    },
  };
}
