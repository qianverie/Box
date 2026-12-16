import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSpectrum, makeBins, readBands, BAND_COUNT } from '../src/modules/music/spectrum.mjs';

test('FFT bands follow the sample rate and digital silence stays at zero', () => {
  for (const rate of [32000, 44100, 48000, 96000]) {
    const bins = makeBins(rate, 4096);
    assert.equal(bins.length, BAND_COUNT + 1);
    assert.ok(bins.at(-1) <= 2048);
    for (let j = 1; j < bins.length; j++) assert.ok(bins[j] > bins[j - 1]);
    const db = new Float32Array(2048).fill(-Infinity);
    const out = new Uint8Array(BAND_COUNT);
    assert.equal(Math.max(...readBands(db, bins, out)), 0);
    for (const hz of [100, 1200, 10500]) {
      db.fill(-Infinity);
      const bin = Math.round((4096 * hz) / rate);
      db[bin] = -14;
      const band = readBands(db, bins, out).findIndex((v) => v > 0);
      assert.ok(bin >= bins[band] && bin < bins[band + 1]);
      assert.equal(out.filter(Boolean).length, 1);
    }
  }
});

test('only one analyser is active across both viewers and stale cleanup cannot close a new player', () => {
  const events = [];
  const spectrum = createSpectrum((element, publish) => {
    events.push('start' + element);
    publish(element);
    return () => events.push('end' + element);
  });
  let seen;
  const old = spectrum.attach(1);
  assert.deepEqual(events, []);
  const a = spectrum.watch((frame) => {
    seen = frame;
  });
  const b = spectrum.watch(() => {});
  assert.equal(seen, 1);
  const done = spectrum.attach(2);
  old();
  a();
  assert.equal(seen, 2);
  assert.deepEqual(events, ['start1', 'end1', 'start2']);
  b();
  done();
  assert.deepEqual(events, ['start1', 'end1', 'start2', 'end2']);
});

test('a late audio track is captured after playing and the analyser never takes over audio output', (t) => {
  const audio = new EventTarget(),
    stream = new EventTarget();
  const events = [];
  let ready = false;
  const track = {
    stop() {
      events.push('stop');
    },
  };
  stream.getAudioTracks = stream.getTracks = () => (ready ? [track] : []);
  audio.readyState = 0;
  audio.paused = false;
  audio.captureStream = () => {
    events.push('capture');
    return stream;
  };
  const previous = globalThis.AudioContext;
  t.after(() => {
    if (previous) globalThis.AudioContext = previous;
    else delete globalThis.AudioContext;
  });
  globalThis.AudioContext = class {
    sampleRate = 48000;
    createMediaStreamSource(input) {
      assert.equal(input, stream);
      return {
        connect(node) {
          assert.equal(node.fftSize, 4096);
          events.push('connect');
        },
        disconnect() {
          events.push('disconnect');
        },
      };
    }
    createAnalyser() {
      return { frequencyBinCount: 2048 };
    }
    async close() {
      events.push('close');
    }
  };
  const bus = createSpectrum();
  const off = bus.watch(() => {});
  const stop = bus.attach(audio);
  assert.deepEqual(events, []);
  audio.readyState = 3;
  audio.dispatchEvent(new Event('playing'));
  assert.deepEqual(events, ['capture']);
  ready = true;
  stream.dispatchEvent(new Event('addtrack'));
  audio.dispatchEvent(new Event('playing'));
  off();
  stop();
  assert.deepEqual(events, ['capture', 'connect', 'disconnect', 'stop', 'close']);
});

test('unsupported capture does not break the audio owner', () => {
  const bus = createSpectrum();
  const audio = new EventTarget();
  audio.readyState = 4;
  audio.paused = false;
  audio.captureStream = () => {
    throw new Error('capture unavailable');
  };
  const stop = bus.attach(audio);
  let frame = 'initial';
  const off = bus.watch((next) => {
    frame = next;
  });
  assert.equal(frame, null);
  assert.equal(audio.paused, false);
  off();
  stop();
});
