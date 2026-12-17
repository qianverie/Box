// The same import serves idle time, pointer intent and the first React mount.
// A failed speculative import must never poison a later real navigation.
export function entryLoader(importEntry) {
  let loaded, pending;
  function load() {
    if (!pending) {
      pending = Promise.resolve().then(importEntry).then(entry => {
        loaded = entry;
        return entry;
      }).catch(error => {
        pending = undefined;
        throw error;
      });
    }
    return pending;
  }
  load.peek = () => loaded;
  return load;
}

export function prepareEntry(mod, options) {
  if (!mod || mod.kind === 'web') return;
  const apply = entry => options && entry.prepare?.(options);
  try {
    const ready = mod.load.peek?.();
    const pending = ready ? apply(ready) : mod.load().then(apply);
    pending?.catch?.(() => {});
  } catch { /* Navigation still owns error display and retry. */ }
}

// Import at most one built-in at a time. No mounting, guest creation or
// network work is allowed in the idle callback, even with a custom landing page.
export function warmVisible({ visible, preferred }, detached, prime, win = window) {
  const queue = visible.filter(m => m.enabled && !m.hidden && m.kind !== 'web' && !detached.includes(m.id));
  const first = queue.indexOf(preferred);
  if (first > 0) queue.unshift(...queue.splice(first,1));
  let stopped = false, idle, timer, busy = false;
  const doc = win.document;
  const schedule = () => {
    if (stopped || doc.hidden || busy || idle != null || timer != null || !queue.length) return;
    if (win.requestIdleCallback) idle = win.requestIdleCallback(step, { timeout:1200 });
    else timer = win.setTimeout(step, 75);
  };
  async function step() {
    idle = timer = null;
    if (stopped || doc.hidden) return;
    const mod = queue.shift();
    busy = true;
    try {
      await mod.load();
      if (!stopped && !doc.hidden && mod.landing === 'discover') await prime(mod.id);
    } catch { /* A normal click can retry. */ }
    busy = false;
    schedule();
  }
  doc.addEventListener('visibilitychange',schedule);
  schedule();
  return () => {
    stopped = true;
    doc.removeEventListener('visibilitychange',schedule);
    if (idle != null) win.cancelIdleCallback(idle);
    if (timer != null) win.clearTimeout(timer);
  };
}
