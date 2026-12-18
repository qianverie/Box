const {presentMusic} = require('../services/neteaseMedia.cjs');
function createListFilter(streamProxy,localMusic) {
  function presentTrack(item) {
    if (item.provider !== 'local' || item.sourceId !== 'local') return presentMusic(item,streamProxy);
    let local;
    try { local=localMusic?.lookup(item.id); } catch { /* A damaged index must not hide favorites. */ }
    return {key:item.key,mediaType:'music',category:'music',...(local || {
      id:item.id,title:item.title,artist:item.artist,album:item.album,provider:'local',sourceId:'local',unavailable:true,
    })};
  }
  const rewriteProxyPort = (url) => {
    if (!url || typeof url !== 'string' || !streamProxy?.port) return url;
    return url.replace(
      /^http:\/\/127\.0\.0\.1:\d+\/(proxy-image|proxy-audio|proxy)\?/i,
      `http://127.0.0.1:${streamProxy.port}/$1?`
    );
  };

  const filterClean = (items) =>
    (items || [])
      .filter((item) => item.category !== 'nsfw')
      .map(item => item?.mediaType === 'music' && item.key ? presentTrack(item) : item)
      .map((item) =>
        item && typeof item.cover === 'string' && item.cover.includes('127.0.0.1:')
          ? { ...item, cover: rewriteProxyPort(item.cover) }
          : item
      );
  return filterClean;
}

function createDownloadBroadcast(getWindow, filterClean) {
  return tasks => {
    const win = getWindow();
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
    win.webContents.send('downloads:updated', filterClean(tasks));
  };
}

module.exports = { createListFilter, createDownloadBroadcast };
