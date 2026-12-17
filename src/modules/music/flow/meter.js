import { BAND_COUNT } from '../spectrum.mjs';

// One strip above the real playhead. Only the instrument and the artwork
// respond to frequency changes. The seek target never moves vertically.
export function createMeter(canvas, transport, reduce, wake) {
  const ctx = canvas.getContext('2d');
  const target = new Float32Array(BAND_COUNT);
  const levels = new Float32Array(BAND_COUNT);
  let width = 0,
    height = 0,
    active = true,
    unsubscribe,
    lit = false,
    stamp = 0,
    bass = 0,
    treble = 0;
  const reset = () => {
    target.fill(0);
    levels.fill(0);
    bass = treble = 0;
    ctx.clearRect(0, 0, width, height);
    lit = false;
  };
  function receive(bytes) {
    if (!bytes) {
      reset();
      wake();
      return;
    }
    if (bytes.length !== BAND_COUNT) return;
    for (let i = 0; i < bytes.length; i++) target[i] = bytes[i] / 255;
    stamp = performance.now();
    wake();
  }
  function sync() {
    const on = active && width > 0 && height > 0 && !reduce.matches && !document.hidden;
    if (on && !unsubscribe) unsubscribe = transport.spectrum.watch(receive);
    if (!on && unsubscribe) {
      unsubscribe();
      unsubscribe = null;
      reset();
    }
  }
  function measure() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    const dpi = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpi);
    canvas.height = Math.round(height * dpi);
    ctx.setTransform(dpi, 0, 0, dpi, 0, 0);
    sync();
  }
  const observer = new ResizeObserver(measure);
  observer.observe(canvas);
  document.addEventListener('visibilitychange', sync);
  reduce.addEventListener('change', sync);
  function draw(t, dt, light, progress) {
    if (!unsubscribe) return;
    if (t - stamp > 200) target.fill(0);
    let max = 0,
      low = 0,
      high = 0;
    const attack = 1 - Math.exp(-dt / 27),
      release = 1 - Math.exp(-dt / 142);
    for (let j = 0; j < BAND_COUNT; j++) {
      const v = levels[j] + (target[j] - levels[j]) * (target[j] > levels[j] ? attack : release);
      levels[j] = v;
      if (j < 11) low += v * v;
      else if (j >= 30) high += v * v;
      max = Math.max(max, v);
    }
    bass = Math.sqrt(low / 11);
    treble = Math.sqrt(high / 18);
    if (lit) ctx.clearRect(0, 0, width, height);
    lit = max > 0.014;
    if (!lit) return;
    ctx.fillStyle = light ? '#08090c' : '#ffffff';
    const bars = Math.max(48, Math.floor(width / 6)),
      step = width / bars;
    for (let i = 0; i < bars; i++) {
      const f = i / (bars - 1),
        p = f * (BAND_COUNT - 1),
        k = Math.floor(p);
      const a = levels[k] + ((levels[k + 1] ?? levels[k]) - levels[k]) * (p - k);
      const envelope = Math.min(1, Math.min(f, 1 - f) * 24);
      const h = Math.round(height * a * a * (i % 3 === 0 ? 1 : 0.78) * envelope);
      if (h < 1) continue;
      ctx.globalAlpha = (0.26 + 0.57 * a) * (f < progress ? 1 : 0.73);
      ctx.fillRect((i + 0.5) * step - 1, height - h, i % 3 === 0 ? 2 : 1.35, h);
    }
  }
  return {
    draw,
    setActive(value) {
      active = value;
      sync();
    },
    get bass() {
      return bass;
    },
    get treble() {
      return treble;
    },
    destroy() {
      observer.disconnect();
      unsubscribe?.();
      document.removeEventListener('visibilitychange', sync);
      reduce.removeEventListener('change', sync);
    },
  };
}
