const { fetchSourceDetails, searchSource } = require('./sourceEngine.cjs');

const titleKey = value => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
const isWatching = f => (!f.mediaType || f.mediaType === 'video') && f.category !== 'nsfw' &&
  (f.status || 'watching') === 'watching';

// A playback confirmation can arrive after a refresh, a removal or a change
// in another window. Compare the notified release and the saved playhead in
// one synchronous operation, never upserting a stale copy of the favorite.
function acknowledgeVideoEpisode(store, { key, watchedEpisode: seen }) {
  const list = store.getFavorites();
  const fav = list.find(f => f.key === key);
  if (!fav?.hasNewEpisode || !isWatching(fav) || fav.updatedAt !== seen.updatedAt ||
      fav.latestEpisode !== seen.latestEpisode || fav.totalEpisodes !== seen.totalEpisodes) return list;
  const played = store.getHistory().find(h => h.key === seen.historyKey);
  if (!played || !Number.isFinite(played.currentTime) || played.currentTime <= 0 ||
      !seen.episodeName || played.episodeName !== seen.episodeName ||
      (played.key !== key && titleKey(played.title) !== titleKey(fav.title))) return list;
  // Like a background check, leave the user's edit timestamp unchanged. An
  // in-flight check can then still report a newer release after this one.
  return store.saveFavorites(list.map(f => f === fav ? { ...f, hasNewEpisode: false } : f));
}

function caughtUpWith(played, episodes, hasNewEpisode, findEpisode) {
  if (!played || played.episodeIndex !== episodes.length - 1) return false;
  // Older imports can contain just an index. Keep their baseline but never
  // use it to dismiss a pending reminder or accept a zero-time media event.
  if (played.currentTime == null && !played.episodeName) return !hasNewEpisode;
  if (!Number.isFinite(played.currentTime) || played.currentTime <= 0) return false;
  return findEpisode(episodes, played.episodeName) === played.episodeIndex;
}

async function readEpisodes(src, item, history, minCount, budget) {
  const detail = await fetchSourceDetails(src, item, budget);
  if (detail.blocked) throw new Error('站点需要验证');
  const roads = (detail.roads || []).filter(r => r.episodes?.length);
  if (!roads.length) throw new Error('集数为空，请检查规则');
  const selected = roads.find(r => r.name === history?.roadName && r.episodes.length >= minCount)
    || roads.sort((a,b) => b.episodes.length - a.episodes.length)[0];
  if (selected.episodes.length < minCount) throw new Error('集数减少，已保留原记录');
  return selected.episodes;
}

async function checkFavoritesUpdates(store) {
  const settings = store.getSettings();
  const configured = store.getSources();
  const enabled = configured.filter(s => s.enabled !== false && s.category !== 'nsfw'
    && (settings.enableMovieSources !== false || s.category !== 'movie'));
  const targets = store.getFavorites().filter(isWatching);
  const history = new Map(store.getHistory().map(h => [h.key, h]));
  const results = new Map();
  const queue = targets.values();
  const deadline = Date.now() + 45000;

  async function check(fav) {
    const category = fav.category || configured.find(s => s.id === fav.sourceId)?.category || 'anime';
    const source = enabled.find(s => s.id === fav.sourceId && (s.category || category) === category);
    const hist = history.get(fav.key);
    const minCount = Math.max(Number(fav.totalEpisodes) || 0, (hist?.episodeIndex ?? -1) + 1);
    const remaining = limit => Math.max(1, Math.min(limit, deadline - Date.now()));
    if (Date.now() >= deadline) return { checkError: '本轮超时，请重试' };
    let reason = '片源已移除或停用';
    if (source) {
      try {
        return { episodes: await readEpisodes(source, fav, hist, minCount, remaining(5500)), updateVia: '' };
      } catch (err) {
        reason = /^(站点需要|集数|详情)/.test(err.message) ? err.message : '暂时无法访问片源';
      }
    }
    if (settings.autoSelectBestSource !== false && titleKey(fav.title)) {
      const { videoWorkKey, uniqueVideoSources } = process.features?.require_module
        ? require('./videoGrouping.mjs') : await import('./videoGrouping.mjs');
      const work = videoWorkKey({ ...fav, category });
      if (!work) return { checkError: reason };
      const alternatives = enabled.filter(s => s.id !== fav.sourceId &&
        (s.category || 'anime') === category);
      for (const alt of alternatives.slice(0, 2)) {
        if (Date.now() >= deadline) break;
        try {
          const group = await searchSource(alt, fav.title, remaining(2600));
          const [hit] = uniqueVideoSources(group.items.filter(i => i.sourceId === alt.id && videoWorkKey(i) === work));
          if (!hit || Date.now() >= deadline) continue;
          const episodes = await readEpisodes(alt, hit, hist, minCount, remaining(3000));
          return { episodes, updateVia: alt.title || alt.name || alt.id };
        } catch { /* An unavailable fallback must not overwrite the last successful result. */ }
      }
    }
    return { checkError: reason };
  }

  async function worker() {
    for (const fav of queue) results.set(fav.key, { original: fav, result: await check(fav) });
  }
  await Promise.all(Array.from({ length: Math.min(4, targets.length) }, worker));
  // Load the same ESM implementation as the renderer.
  const { findEpisode } = process.features?.require_module
    ? require('./videoEpisodes.mjs') : await import('./videoEpisodes.mjs');

  // Re-read after network I/O so a deletion, status change or playback event wins.
  let checkedCount = 0, newCount = 0, failedCount = 0, fallbackCount = 0;
  const latest = new Map(store.getHistory().map(h => [h.key,h]));
  const favorites = store.getFavorites().map(fav => {
    const entry = results.get(fav.key);
    if (!entry || !isWatching(fav) || entry.original.updatedAt !== fav.updatedAt) return fav;
    const { episodes, updateVia, checkError } = entry.result;
    if (checkError) {
      failedCount++;
      return { ...fav, checkError, lastAttemptAt: Date.now() };
    }
    checkedCount++;
    if (updateVia) fallbackCount++;
    const totalEpisodes = episodes.length;
    const latestEpisode = episodes.at(-1).name || '';
    const oldCount = Number(fav.totalEpisodes) || 0;
    if (totalEpisodes < oldCount) return fav;
    const played = latest.get(fav.key);
    const watched = played?.episodeIndex;
    const caughtUp = caughtUpWith(played, episodes, fav.hasNewEpisode, findEpisode);
    const hasNewEpisode = !caughtUp && Boolean(fav.hasNewEpisode ||
      (oldCount > 0 ? totalEpisodes > oldCount : watched != null && totalEpisodes > watched + 1));
    if (hasNewEpisode && !fav.hasNewEpisode) newCount++;
    return { ...fav, latestEpisode, totalEpisodes, hasNewEpisode, updateVia, checkError: '',
      lastCheckedAt: Date.now(), lastAttemptAt: Date.now() };
  });
  if (checkedCount || failedCount) store.saveFavorites(favorites);
  return { favorites, checkedCount, newCount, failedCount, fallbackCount };
}

module.exports = { acknowledgeVideoEpisode, checkFavoritesUpdates };
