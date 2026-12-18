const { createProgress } = require('../services/progress.cjs');
const { acknowledgeVideoEpisode, checkFavoritesUpdates } = require('../services/updater.cjs');

function register(handle, { store, filterClean, localMusic }, invoke) {
  const progress = createProgress(store, invoke);
  const library = () => ({ favorites: filterClean(store.getFavorites()), history: filterClean(store.getHistory()) });
  handle('progress:canUndo', progress.canUndo);
  handle('progress:search', progress.search);
  handle('progress:preview', progress.preview);
  handle('progress:apply', async payload => {
    const key = await progress.apply(payload);
    return { ...library(), key };
  });
  handle('progress:undo', key => {
    progress.undo(key);
    return library();
  });

  handle('favorites:list', () => filterClean(store.getFavorites()));
  handle('favorites:upsert', (item) => {
    if (item?.mediaType==='music' && (item.sourceId==='local' || item.provider==='local')) {
      const track=localMusic?.lookup(item.id);
      if (!track) throw Error('本地歌曲已移除，请重新导入');
      const {id,title,artist,album,durationSec}=track;
      item={id,title,artist,album,durationSec,provider:'local',sourceId:'local',
        mediaType:'music',category:'music',key:'music::local::'+id};
    }
    return filterClean(item?.watchedEpisode ? acknowledgeVideoEpisode(store, item) : store.upsertFavorite(item));
  });
  handle('favorites:remove', (key) => filterClean(store.removeFavorite(key)));
  handle('favorites:checkUpdates', async () => {
    const res = await checkFavoritesUpdates(store);
    return {
      ...res,
      favorites: filterClean(res.favorites),
    };
  });

  handle('history:list', () => filterClean(store.getHistory()));
  handle('history:upsert', (item) => filterClean(store.upsertHistory(item)));
  handle('history:remove', (key) => filterClean(store.removeHistory(key)));
  handle('history:clear', type => filterClean(store.clearHistory(type)));

  // ======================== Usage Telemetry ========================
  handle('usage:get', () => store.getUsageStats());
  handle('usage:sessionStart', () => store.recordUsageSessionStart());
  handle('usage:tick', (payload) => store.recordUsageTick(payload || {}));
  handle('usage:updateMeta', (patch) => store.updateUsageMeta(patch || {}));
}

module.exports = { id: 'library', register };
