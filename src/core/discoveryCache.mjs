// One bounded snapshot per reader in this window, shared across route remounts.
export function createDiscoveryCache(fetchList, now = Date.now) {
  const lists = new Map();
  function forDomain(domain) {
    if (lists.has(domain)) return lists.get(domain);
    let snapshot = { items: [], loading: true };
    let pending, updated = -Infinity, revision = 0;
    const listeners = new Set();
    function publish(items, loading) {
      snapshot = { items, loading };
      for (const fn of listeners) fn();
    }
    function rows(result) {
      if (!Array.isArray(result?.items)) return [];
      return result.items.filter(row => typeof row?.title === 'string' && row.title.trim());
    }
    async function prime(readLocal) {
      if (pending || snapshot.items.length) return;
      const current = revision;
      const result = await readLocal();
      if (revision !== current || pending || snapshot.items.length) return;
      const items = rows(result);
      if (!items.length) return;
      // A stale copy may paint immediately, but only an actual visit refreshes it.
      if (!result.stale) updated = now();
      publish(items, false);
    }
    function load() {
      if (pending) return pending;
      if (snapshot.items.length && now() - updated < 5 * 60_000) return;
      if (!snapshot.items.length && !snapshot.loading) publish([], true);
      const current = ++revision;
      const run = async () => {
        let result = await fetchList(domain, false);
        if (revision !== current) return;
        if (result?.stale) {
          const cached = rows(result);
          if (cached.length) publish(cached, false);
          result = await fetchList(domain, true);
        }
        const items = rows(result);
        if (revision === current && items.length) {
          updated = now();
          publish(items, false);
        }
      };
      pending = run().catch(() => { /* Keep the last usable shelf on network failure. */ })
        .finally(() => {
          if (revision !== current) return;
          pending = null;
          if (snapshot.loading) publish(snapshot.items, false);
        });
      return pending;
    }
    const cache = {
      prime, load, read: () => snapshot,
      invalidate() {
        revision++;
        pending = null;
        updated = -Infinity;
        // Keep the shelf on screen. A later visit will refresh its data.
        publish(listeners.size ? snapshot.items : [], false);
      },
      subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    };
    lists.set(domain, cache);
    return cache;
  }
  return forDomain;
}
