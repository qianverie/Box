const { fetchSourceDetails } = require('./sourceEngine.cjs');

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  async function next() {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const runners = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(runners);
  return results;
}

async function checkFavoritesUpdates(store) {
  const favorites = store.getFavorites();
  const sourcesMap = new Map(store.getSources().map((s) => [s.id, s]));
  const historyMap = new Map(store.getHistory().map((h) => [h.key, h]));

  const targets = favorites.filter(
    (f) =>
      (f.status || 'watching') === 'watching' &&
      f.category !== 'nsfw' &&
      sourcesMap.has(f.sourceId)
  );

  let newCount = 0;
  const updatesByKey = new Map();

  await runWithConcurrency(targets, 4, async (fav) => {
    const src = sourcesMap.get(fav.sourceId);
    try {
      const detail = await fetchSourceDetails(src, {
        title: fav.title,
        cover: fav.cover,
        sourceId: fav.sourceId,
        sourceName: fav.sourceName,
        detailUrl: fav.detailUrl,
      });
      if (detail.blocked || !detail.roads?.length) return;

      const hist = historyMap.get(fav.key);
      const preferredRoad =
        (hist?.roadName && detail.roads.find((r) => r.name === hist.roadName)) ||
        detail.roads[0];
      const eps = preferredRoad?.episodes || [];
      if (eps.length === 0) return;

      const latestEpName = eps[eps.length - 1]?.name || '';
      const totalEpisodes = eps.length;
      const watchedIdx = typeof hist?.episodeIndex === 'number' ? hist.episodeIndex : -1;

      const prevCount = Number(fav.totalEpisodes) || 0;
      const hasNew =
        (watchedIdx >= 0 && totalEpisodes > watchedIdx + 1) ||
        (prevCount > 0 && totalEpisodes > prevCount) ||
        (Boolean(fav.latestEpisode) && Boolean(latestEpName) && fav.latestEpisode !== latestEpName && totalEpisodes >= prevCount);

      if (hasNew) newCount += 1;

      updatesByKey.set(fav.key, {
        latestEpisode: latestEpName,
        totalEpisodes,
        hasNewEpisode: hasNew,
        lastCheckedAt: Date.now(),
      });
    } catch {
      // ignore transient network failure for individual favorite
    }
  });

  const nextFavorites = favorites.map((fav) => {
    const patch = updatesByKey.get(fav.key);
    return patch ? { ...fav, ...patch } : fav;
  });

  store.saveFavorites(nextFavorites);
  return {
    favorites: nextFavorites,
    checkedCount: targets.length,
    newCount,
  };
}

module.exports = { checkFavoritesUpdates };
