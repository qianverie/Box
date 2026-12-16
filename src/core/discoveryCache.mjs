// One bounded snapshot per reader in this window, shared across route remounts.
export function createDiscoveryCache(fetchList, now = Date.now) {
  const lists = new Map();
  function forDomain(domain) {
    if (lists.has(domain)) return lists.get(domain);
    let snapshot = { items: [], loading: true };
    let pending, updated = -Infinity;
    const listeners = new Set();
    function publish(items, loading) {
      snapshot = { items, loading };
      for (const fn of listeners) fn();
    }
    function rows(result) {
      if (!Array.isArray(result?.items)) return [];
      return result.items.filter(row => typeof row?.title === 'string' && row.title.trim());
    }
    function load() {
      if (pending) return pending;
      if (snapshot.items.length && now() - updated < 5 * 60_000) return;
      if (!snapshot.items.length && !snapshot.loading) publish([], true);
      const run = async () => {
        let result = await fetchList(domain, false);
        if (result?.stale) {
          const cached = rows(result);
          if (cached.length) publish(cached, false);
          result = await fetchList(domain, true);
        }
        const items = rows(result);
        if (items.length) {
          updated = now();
          publish(items, false);
        }
      };
      pending = run().catch(() => { /* Keep the last usable shelf on network failure. */ })
        .finally(() => {
          pending = null;
          if (snapshot.loading) publish(snapshot.items, false);
        });
      return pending;
    }
    const cache = {
      load, read: () => snapshot,
      subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    };
    lists.set(domain, cache);
    return cache;
  }
  return forDomain;
}
