import { useEffect, useSyncExternalStore } from 'react';
import { createDiscoveryCache } from './discoveryCache.mjs';

const shelf = createDiscoveryCache((domain, refresh) => window.animeBox[domain].discover(refresh));
if (typeof window !== 'undefined') {
  window.animeBox?.cache?.onChanged(({cleared,updated,enabled}) => {
    for (const id of ['comic','novel']) {
      if (cleared?.includes(id) || (updated === id && !enabled)) shelf(id).invalidate();
    }
  });
}

export function primeDiscovery(domain) {
  if (domain !== 'comic' && domain !== 'novel') return;
  return shelf(domain).prime(() => window.animeBox[domain].peekDiscovery?.());
}

// Start with the selected route, in parallel with its lazy module and entrance animation.
export function startDiscovery(domain) {
  if (domain === 'comic' || domain === 'novel') shelf(domain).load();
}

export function useDiscovery(domain, enabled) {
  const cache = shelf(domain);
  const state = useSyncExternalStore(cache.subscribe, cache.read);
  useEffect(() => { if (enabled) cache.load(); }, [cache, enabled]);
  return { ...state, retry: cache.load };
}
