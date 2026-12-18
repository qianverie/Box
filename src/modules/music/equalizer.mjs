export const EQ_FREQUENCIES = [60, 230, 910, 3600, 14000];
export const EQ_PRESETS = [
  { id:'flat', name:'原声', bands:[0, 0, 0, 0, 0] },
  { id:'pop', name:'流行', bands:[1, 2, 3, 1, 0] },
  { id:'rock', name:'摇滚', bands:[4, 2, -2, 2, 4] },
  { id:'vocal', name:'人声', bands:[-3, -1, 3, 3, 0] },
  { id:'bass', name:'低音', bands:[5, 3, 0, 0, 0] },
  { id:'acoustic', name:'原声乐器', bands:[2, 0, 1, 2, 3] },
];
export const validGain = n => Number.isFinite(n) && Math.abs(n) <= 12;

// Local audio and the CORS-enabled proxy are safe to route. A direct CDN
// fallback can play natively but Web Audio may output silence for it.
export function localMusicUrl(url) {
  const match = typeof url === 'string' && url.match(/^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/local-music\/[a-f0-9]{48}$/);
  return !!match && Number(match[1]) <= 65535;
}
export const canEqualize = url => localMusicUrl(url) ||
  /^(?:data:audio\/|http:\/\/127\.0\.0\.1:\d+\/proxy-audio(?:\?|$))/.test(url);

function tune(graph, bands, immediate = false) {
  const now = graph.context.currentTime;
  const adjust = (param, value, smoothing) => {
    if (immediate) param.value = value;
    else param.setTargetAtTime(value, now, smoothing);
  };
  // Leave room for overlapping filters. Reduce the input before boosting a
  // band and ease back to unity more slowly as the boost is removed.
  const peak = Math.max(0, ...bands);
  const total = bands.reduce((sum, gain) => sum + Math.max(0, gain), 0);
  const level = 10 ** (-(peak + (total - peak) * 0.15) / 20);
  adjust(graph.input.gain, level, level < graph.input.gain.value ? 0.008 : 0.05);
  graph.filters.forEach((filter, i) => adjust(filter.gain, bands[i], 0.02));
}

// A MediaElementSource permanently takes over its element. Construct every
// downstream node and wait for a running context before making that handoff.
export function createEqualizer(onConnect) {
  let graph = null;
  let bands = EQ_PRESETS[0].bands;
  function release(element) {
    if (!graph || graph.element !== element) return;
    const old = graph;
    graph = null;
    old.context.close().catch(() => {});
  }
  function connect(next) {
    if (graph !== next || next.source || next.context.state !== 'running') return;
    const {context, element} = next;
    if (!bands.some(Boolean) || element.paused || !canEqualize(element.getAttribute('src'))) {
      release(element);
      return;
    }
    try {
      next.input = context.createGain();
      next.filters = EQ_FREQUENCIES.map(hz => {
        const filter = context.createBiquadFilter();
        filter.type = 'peaking';
        filter.frequency.value = Math.min(hz, context.sampleRate * 0.47);
        filter.Q.value = 1.1;
        return filter;
      });
      tune(next, bands, true);
      let tail = next.input;
      for (const filter of next.filters) {
        tail.connect(filter);
        tail = filter;
      }
      tail.connect(context.destination);
      next.output = tail;
      next.source = context.createMediaElementSource(element);
      next.source.connect(next.input);
    } catch {
      if (!next.source) {
        release(element);
        return;
      }
      // Source creation succeeded. Keep the context alive and pass audio
      // straight through if connecting to the filters was rejected.
      next.source.connect(context.destination);
      next.output = next.source;
    }
    onConnect(element);
  }
  function wake(next) {
    if (next.context.state === 'running') {
      connect(next);
      return;
    }
    next.context.resume().then(() => connect(next)).catch(() => {
      if (graph === next && !next.source) release(next.element);
    });
  }
  return {
    release,
    output:element => graph?.element === element && graph.source ? graph : null,
    setBands(value) {
      if (bands === value || !Array.isArray(value) || value.length !== EQ_FREQUENCIES.length ||
          !value.every(validGain)) return;
      bands = value;
      if (graph?.source) tune(graph, bands);
    },
    attach(element) {
      if (!element || !canEqualize(element.getAttribute?.('src'))) return;
      if (graph && graph.element !== element) release(graph.element);
      if (!graph) {
        if (!bands.some(Boolean) || typeof AudioContext !== 'function') return;
        try {
          graph = {element, context:new AudioContext({latencyHint:'playback'})};
        } catch { return; }
      }
      wake(graph);
    },
  };
}
