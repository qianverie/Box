const { getCalendarAdapter } = require('./bangumi.cjs');
const { videoListingsCache, getVideoShelf } = require('./discoverFeeds.cjs');
const { getNovelCache } = require('./novelCache.cjs');
const { musicDiscoverCache } = require('./musicEngine.cjs');
const { comicHostCache, getComicDiscoveryCache } = require('./comicEngine.cjs');

// Deliberately enumerate disposable stores only. Never derive a filesystem
// path from the renderer, a download directory or a user-provided source.
function createCacheAdapters({store, streamProxy}) {
  const books = getNovelCache(store);
  const comics = getComicDiscoveryCache(store);
  function combine(id, ...other) {
    const parts = [
      streamProxy?.imageCaches?.get(id), streamProxy?.imageDisk?.forModule(id), ...other,
    ].filter(Boolean);
    return {
      setEnabled(value) {
        for (const part of parts) part.setEnabled(value);
      },
      async stats() {
        const sizes = await Promise.all(parts.map(part => part.stats()));
        const diskBytes = sizes.reduce((sum, s) => sum + (s.diskBytes || 0), 0);
        const memoryBytes = sizes.reduce((sum, s) => sum + (s.memoryBytes || 0), 0);
        return {bytes:diskBytes + memoryBytes, diskBytes, memoryBytes};
      },
      async clear() {
        const actions = await Promise.allSettled(parts.map(async part => part.clear()));
        if (actions.some(action => action.status === 'rejected')) throw Error('部分缓存未清理');
      },
    };
  }
  return {
    video:combine('video', videoListingsCache, getCalendarAdapter(store), getVideoShelf(store)),
    comic:combine('comic', comicHostCache, {stats:comics.stats, clear:comics.clearAll, setEnabled:comics.setEnabled}),
    novel:combine('novel', {stats:books.stats, clear:books.clearAll, setEnabled:books.setEnabled}),
    music:combine('music', musicDiscoverCache),
    shared:combine('shared'),
  };
}

module.exports = { createCacheAdapters };
