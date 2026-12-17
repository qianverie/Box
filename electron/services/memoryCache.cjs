// A clear or a policy change invalidates pending writes, without cancelling
// the request that supplies the reader, player or an already-open view.
function memoryCache(measure, release) {
  let enabled = true;
  let generation = 0;
  return {
    begin() {
      const started = generation;
      return () => enabled && started === generation;
    },
    get enabled() { return enabled; },
    setEnabled(value) {
      if (enabled === value) return;
      enabled = value;
      generation++;
      if (!enabled) release();
    },
    clear() {
      generation++;
      release();
    },
    stats() { return { memoryBytes:measure() }; },
  };
}

module.exports = { memoryCache };
