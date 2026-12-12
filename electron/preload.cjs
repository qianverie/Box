const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('animeBox', {
  windowControls: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
  },
  sources: {
    list: () => ipcRenderer.invoke('sources:list'),
    save: (sources) => ipcRenderer.invoke('sources:save', sources),
    reset: () => ipcRenderer.invoke('sources:reset'),
    updateBaseUrl: (sourceId, newBaseUrl) => ipcRenderer.invoke('sources:updateBaseUrl', { sourceId, newBaseUrl }),
    probe: (sourceId) => ipcRenderer.invoke('sources:probe', sourceId),
    kazumiIndex: () => ipcRenderer.invoke('sources:kazumiIndex'),
    kazumiInstall: (name) => ipcRenderer.invoke('sources:kazumiInstall', name),
  },
  anime: {
    searchAll: (keyword, scope = 'all') => ipcRenderer.invoke('anime:searchAll', { keyword, scope }),
    searchOne: (sourceId, keyword) => ipcRenderer.invoke('anime:searchOne', { sourceId, keyword }),
    details: (sourceId, animeItem) => ipcRenderer.invoke('anime:details', { sourceId, animeItem }),
    resolveStream: (sourceId, episode) => ipcRenderer.invoke('anime:resolveStream', { sourceId, episode }),
    cancelSniff: () => ipcRenderer.invoke('anime:cancelSniff'),
    pickBestSource: (payload) => ipcRenderer.invoke('anime:pickBestSource', payload),
  },
  bangumi: {
    calendar: (forceRefresh = false) => ipcRenderer.invoke('bangumi:calendar', forceRefresh),
  },
  discover: {
    feeds: (page = 1, force = false) => ipcRenderer.invoke('discover:feeds', { page, force }),
    index: (params) => ipcRenderer.invoke('discover:index', params),
  },
  favorites: {
    list: () => ipcRenderer.invoke('favorites:list'),
    upsert: (item) => ipcRenderer.invoke('favorites:upsert', item),
    remove: (key) => ipcRenderer.invoke('favorites:remove', key),
    checkUpdates: () => ipcRenderer.invoke('favorites:checkUpdates'),
  },
  animePrefs: {
    get: (key) => ipcRenderer.invoke('animePrefs:get', key),
    set: (key, patch) => ipcRenderer.invoke('animePrefs:set', { key, patch }),
  },
  downloads: {
    list: () => ipcRenderer.invoke('downloads:list'),
    start: (payload) => ipcRenderer.invoke('downloads:start', payload),
    comicChapter: (payload) => ipcRenderer.invoke('downloads:comicChapter', payload),
    novelExport: (payload) => ipcRenderer.invoke('downloads:novelExport', payload),
    musicTrack: (payload) => ipcRenderer.invoke('downloads:musicTrack', payload),
    cancel: (id) => ipcRenderer.invoke('downloads:cancel', id),
    remove: (id, deleteFile = false) => ipcRenderer.invoke('downloads:remove', { id, deleteFile }),
    showInFolder: (filePath) => ipcRenderer.invoke('downloads:showInFolder', filePath),
    chooseDir: () => ipcRenderer.invoke('downloads:chooseDir'),
    onUpdated: (cb) => {
      const handler = (_, tasks) => cb(tasks);
      ipcRenderer.on('downloads:updated', handler);
      return () => ipcRenderer.removeListener('downloads:updated', handler);
    },
  },
  backup: {
    export: () => ipcRenderer.invoke('backup:export'),
    import: () => ipcRenderer.invoke('backup:import'),
  },
  history: {
    list: () => ipcRenderer.invoke('history:list'),
    upsert: (item) => ipcRenderer.invoke('history:upsert', item),
    remove: (key) => ipcRenderer.invoke('history:remove', key),
    clear: () => ipcRenderer.invoke('history:clear'),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    update: (patch) => ipcRenderer.invoke('settings:update', patch),
    adblockStats: () => ipcRenderer.invoke('adblock:stats'),
    adblockClear: () => ipcRenderer.invoke('adblock:clear'),
    onUpdated: (cb) => {
      const handler = (_, cfg) => cb(cfg);
      ipcRenderer.on('settings:updated', handler);
      return () => ipcRenderer.removeListener('settings:updated', handler);
    },
  },
  appEvents: {
    onNavigate: (cb) => {
      const handler = (_, page) => cb(page);
      ipcRenderer.on('app:navigate', handler);
      return () => ipcRenderer.removeListener('app:navigate', handler);
    },
    onHiddenToTray: (cb) => {
      const handler = () => cb();
      ipcRenderer.on('app:hiddenToTray', handler);
      return () => ipcRenderer.removeListener('app:hiddenToTray', handler);
    },
    onBossHide: (cb) => {
      const handler = () => cb();
      ipcRenderer.on('app:bossHide', handler);
      return () => ipcRenderer.removeListener('app:bossHide', handler);
    },
    onAudioAction: (cb) => {
      const handler = (_, action) => cb(action);
      ipcRenderer.on('app:audioAction', handler);
      return () => ipcRenderer.removeListener('app:audioAction', handler);
    },
  },
  browser: {
    openSiteWindow: (url, title) => ipcRenderer.invoke('app:openSiteWindow', { url, title }),
    openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
    bossHide: () => ipcRenderer.invoke('app:bossHide'),
  },
  proxy: {
    imageUrl: (url, referer = '') => ipcRenderer.invoke('proxy:imageUrl', { url, referer }),
    audioUrl: (url, referer = '') => ipcRenderer.invoke('proxy:audioUrl', { url, referer }),
  },
  audio: {
    syncState: (state) => ipcRenderer.invoke('audio:syncState', state),
  },
  comic: {
    sourcesList: () => ipcRenderer.invoke('comic:sourcesList'),
    sourcesSave: (list) => ipcRenderer.invoke('comic:sourcesSave', list),
    discover: () => ipcRenderer.invoke('comic:discover'),
    searchAll: (keyword, scope = 'all') => ipcRenderer.invoke('comic:searchAll', { keyword, scope }),
    details: (sourceId, comicItem) => ipcRenderer.invoke('comic:details', { sourceId, comicItem }),
    pages: (sourceId, chapter) => ipcRenderer.invoke('comic:pages', { sourceId, chapter }),
  },
  novel: {
    sourcesList: () => ipcRenderer.invoke('novel:sourcesList'),
    sourcesSave: (list) => ipcRenderer.invoke('novel:sourcesSave', list),
    importLegado: (rawJson) => ipcRenderer.invoke('novel:importLegado', rawJson),
    discover: () => ipcRenderer.invoke('novel:discover'),
    searchAll: (keyword, scope = 'all') => ipcRenderer.invoke('novel:searchAll', { keyword, scope }),
    details: (sourceId, novelItem) => ipcRenderer.invoke('novel:details', { sourceId, novelItem }),
    chapterContent: (sourceId, chapter) => ipcRenderer.invoke('novel:chapterContent', { sourceId, chapter }),
  },
  tts: {
    voices: () => ipcRenderer.invoke('tts:voices'),
    synthesize: (payload) => ipcRenderer.invoke('tts:synthesize', payload),
  },
  music: {
    sourcesList: () => ipcRenderer.invoke('music:sourcesList'),
    sourcesSave: (list) => ipcRenderer.invoke('music:sourcesSave', list),
    discover: (opts) => ipcRenderer.invoke('music:discover', opts),
    searchAll: (keyword) => ipcRenderer.invoke('music:searchAll', keyword),
    resolveTrack: (track) => ipcRenderer.invoke('music:resolveTrack', track),
    playlistsList: () => ipcRenderer.invoke('music:playlistsList'),
    playlistsSave: (lists) => ipcRenderer.invoke('music:playlistsSave', lists),
    neteaseStatus: (opts) => ipcRenderer.invoke('music:neteaseStatus', opts),
    neteaseQrCreate: () => ipcRenderer.invoke('music:neteaseQrCreate'),
    neteaseQrCheck: (unikey) => ipcRenderer.invoke('music:neteaseQrCheck', unikey),
    neteaseLoginCookie: (cookie) => ipcRenderer.invoke('music:neteaseLoginCookie', cookie),
    neteaseOpenWebLogin: () => ipcRenderer.invoke('music:neteaseOpenWebLogin'),
    neteaseLogout: () => ipcRenderer.invoke('music:neteaseLogout'),
    neteaseUserPlaylists: () => ipcRenderer.invoke('music:neteaseUserPlaylists'),
    neteasePlaylistDetail: (idOrUrl) => ipcRenderer.invoke('music:neteasePlaylistDetail', idOrUrl),
  },
  usage: {
    get: () => ipcRenderer.invoke('usage:get'),
    sessionStart: () => ipcRenderer.invoke('usage:sessionStart'),
    tick: (payload) => ipcRenderer.invoke('usage:tick', payload),
    updateMeta: (patch) => ipcRenderer.invoke('usage:updateMeta', patch),
  },
  platforms: {
    list: () => ipcRenderer.invoke('platforms:list'),
    save: (list) => ipcRenderer.invoke('platforms:save', list),
  },
  iptv: {
    subsList: () => ipcRenderer.invoke('iptv:subsList'),
    subsSave: (list) => ipcRenderer.invoke('iptv:subsSave', list),
    channels: () => ipcRenderer.invoke('iptv:channels'),
    importFile: () => ipcRenderer.invoke('iptv:importFile'),
  },
});
