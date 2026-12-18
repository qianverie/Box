const { contextBridge, ipcRenderer } = require('electron');

// Reflect the frame actually created by the host, including after a renderer reload.
if (typeof document !== 'undefined' && process.platform === 'win32') {
  window.addEventListener('DOMContentLoaded', () => {
    const root = document.documentElement;
    root.setAttribute('data-windows', '');
    if (process.argv.includes('--interlude-native-frame')) root.dataset.nativeFrame = 'true';
  }, { once: true });
}

// An async media response may arrive after the one-time pause event.
if (typeof document !== 'undefined') {
  let hidden = false;
  const mark = value => {
    hidden = value;
    document.documentElement?.toggleAttribute('data-boss-hidden', value);
  };
  ipcRenderer.on('app:bossHide', () => mark(true));
  ipcRenderer.on('app:bossRestore', () => mark(false));
  document.addEventListener('DOMContentLoaded', () => mark(hidden), {once:true});
  document.addEventListener('play', e => {
    if (hidden && e.target instanceof HTMLMediaElement) e.target.pause();
  }, true);
}

let searchSerial = 0;
contextBridge.exposeInMainWorld('animeBox', {
  search: {
    stream: (request, receive) => {
      const token = Date.now().toString(36) + '-' + (++searchSerial);
      let live = true;
      const handle = (_, event) => {
        if (live && event.token === token) receive({total:event.total, group:event.group});
      };
      const release = () => {
        live = false;
        ipcRenderer.removeListener('search:result', handle);
      };
      ipcRenderer.on('search:result', handle);
      const done = (async () => ipcRenderer.invoke('search:run', {...request, token}))().finally(release);
      return {done, cancel:() => {
        if (!live) return;
        release();
        return ipcRenderer.invoke('search:cancel', token);
      }};
    },
  },
  modules: {
    get: () => ipcRenderer.invoke('modules:get'),
    update: command => ipcRenderer.invoke('modules:update', command),
    install: () => ipcRenderer.invoke('modules:install'),
  },
  maintenance: {
    status: () => ipcRenderer.invoke('maintenance:status'),
    command: options => ipcRenderer.invoke('maintenance:command',options),
    run: () => ipcRenderer.invoke('maintenance:run'),
    undo: () => ipcRenderer.invoke('maintenance:undo'),
    onChanged: callback => {
      const handler = () => callback();
      ipcRenderer.on('maintenance:changed',handler);
      return () => ipcRenderer.removeListener('maintenance:changed',handler);
    },
  },
  cache: {
    enabled: id => ipcRenderer.invoke('cache:enabled',id),
    status: () => ipcRenderer.invoke('cache:status'),
    update: options => ipcRenderer.invoke('cache:update',options),
    clear: id => ipcRenderer.invoke('cache:clear',id),
    onChanged: callback => {
      const handle = (_, change) => callback(change);
      ipcRenderer.on('cache:changed',handle);
      return () => ipcRenderer.removeListener('cache:changed',handle);
    },
  },
  windows: {
    command: message => ipcRenderer.invoke('windows:command', message),
    onEvent: callback => {
      const listener = (_event, message) => callback(message);
      ipcRenderer.on('windows:event', listener);
      return () => ipcRenderer.removeListener('windows:event', listener);
    },
  },
  windowControls: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
  },
  rules: {
    status: () => ipcRenderer.invoke('rules:status'),
    checkDue: () => ipcRenderer.invoke('rules:checkDue'),
    check: () => ipcRenderer.invoke('rules:check'),
    open: () => ipcRenderer.invoke('rules:open'),
    apply: (token) => ipcRenderer.invoke('rules:apply', token),
    rollback: () => ipcRenderer.invoke('rules:rollback'),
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
    peekFeeds: (page = 1) => ipcRenderer.invoke('discover:peekFeeds',page),
    feeds: (page = 1, force = false) => ipcRenderer.invoke('discover:feeds', { page, force }),
    index: (params) => ipcRenderer.invoke('discover:index', params),
  },
  progress: {
    canUndo: key => ipcRenderer.invoke('progress:canUndo', key),
    search: payload => ipcRenderer.invoke('progress:search', payload),
    preview: payload => ipcRenderer.invoke('progress:preview', payload),
    apply: payload => ipcRenderer.invoke('progress:apply', payload),
    undo: key => ipcRenderer.invoke('progress:undo', key),
  },
  favorites: {
    list: () => ipcRenderer.invoke('favorites:list'),
    upsert: (item,musicUser) => ipcRenderer.invoke('favorites:upsert', musicUser===undefined?item:{musicUser,item}),
    remove: (key,musicUser) => ipcRenderer.invoke('favorites:remove', musicUser===undefined?key:{musicUser,key}),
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
    import: id => ipcRenderer.invoke('backup:import', id),
    restore: token => ipcRenderer.invoke('backup:restore', token),
    status: () => ipcRenderer.invoke('backup:status'),
    automatic: enabled => ipcRenderer.invoke('backup:automatic', enabled),
  },
  history: {
    list: () => ipcRenderer.invoke('history:list'),
    upsert: (item) => ipcRenderer.invoke('history:upsert', item),
    remove: (key) => ipcRenderer.invoke('history:remove', key),
    clear: type => ipcRenderer.invoke('history:clear', type),
  },
  settings: {
    diagnostics: () => ipcRenderer.invoke('settings:diagnostics'),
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
  },
  audio: {
    syncState: (state) => ipcRenderer.invoke('audio:syncState', state),
  },
  comic: {
    rulesStatus: () => ipcRenderer.invoke('comic:rulesStatus'),
    rulesOpen: () => ipcRenderer.invoke('comic:rulesOpen'),
    rulesApply: (token) => ipcRenderer.invoke('comic:rulesApply', token),
    rulesRollback: (token) => ipcRenderer.invoke('comic:rulesRollback', token),
    sourcesList: () => ipcRenderer.invoke('comic:sourcesList'),
    sourcesSave: (list) => ipcRenderer.invoke('comic:sourcesSave', list),
    discover: (refresh = false) => ipcRenderer.invoke('comic:discover', refresh === true),
    peekDiscovery: () => ipcRenderer.invoke('comic:peekDiscovery'),
    searchAll: (keyword, scope = 'all') => ipcRenderer.invoke('comic:searchAll', { keyword, scope }),
    details: (sourceId, comicItem) => ipcRenderer.invoke('comic:details', { sourceId, comicItem }),
    pages: (sourceId, chapter) => ipcRenderer.invoke('comic:pages', { sourceId, chapter }),
  },
  novel: {
    rulesStatus: () => ipcRenderer.invoke('novel:rulesStatus'),
    rulesOpen: () => ipcRenderer.invoke('novel:rulesOpen'),
    rulesApply: (token) => ipcRenderer.invoke('novel:rulesApply', token),
    rulesRollback: (token) => ipcRenderer.invoke('novel:rulesRollback', token),
    sourcesList: () => ipcRenderer.invoke('novel:sourcesList'),
    sourcesSave: (list) => ipcRenderer.invoke('novel:sourcesSave', list),
    importLegado: (rawJson) => ipcRenderer.invoke('novel:importLegado', rawJson),
    discover: (refresh = false) => ipcRenderer.invoke('novel:discover', refresh === true),
    peekDiscovery: () => ipcRenderer.invoke('novel:peekDiscovery'),
    searchAll: (keyword, scope = 'all') => ipcRenderer.invoke('novel:searchAll', { keyword, scope }),
    details: (sourceId, novelItem, refresh = false) => ipcRenderer.invoke('novel:details', { sourceId, novelItem, refresh }),
    chapterContent: (sourceId, chapter, bookUrl) => ipcRenderer.invoke('novel:chapterContent', { sourceId, chapter, bookUrl }),
    cachedChapters: (sourceId, bookUrl, chapters) => ipcRenderer.invoke('novel:cachedChapters', { sourceId, bookUrl, chapters }),
    clearCache: (sourceId, bookUrl) => ipcRenderer.invoke('novel:clearCache', { sourceId, bookUrl }),
  },
  tts: {
    voices: () => ipcRenderer.invoke('tts:voices'),
    synthesize: (payload) => ipcRenderer.invoke('tts:synthesize', payload),
  },
  localMusic: {
    list: () => ipcRenderer.invoke('localMusic:list'),
    pick: kind => ipcRenderer.invoke('localMusic:pick', kind),
    rescan: () => ipcRenderer.invoke('localMusic:rescan'),
    remove: ids => ipcRenderer.invoke('localMusic:remove', ids),
    resolve: id => ipcRenderer.invoke('localMusic:resolve', id),
  },
  music: {
    updates: params => ipcRenderer.invoke('music:updates', params),
    comments: params => ipcRenderer.invoke('music:comments', params),
    hearts: params => ipcRenderer.invoke('music:hearts', params),
    statsRecord: data => ipcRenderer.invoke('music:statsRecord', data),
    statsSummary: params => ipcRenderer.invoke('music:statsSummary', params),
    statsClear: () => ipcRenderer.invoke('music:statsClear'),
    statsRank: params => ipcRenderer.invoke('music:statsRank', params),
    sourcesList: () => ipcRenderer.invoke('music:sourcesList'),
    openOfficial: track => ipcRenderer.invoke('music:openOfficial', track),
    discover: (opts) => ipcRenderer.invoke('music:discover', opts),
    searchAll: (keyword) => ipcRenderer.invoke('music:searchAll', keyword),
    catalog: params => ipcRenderer.invoke('music:catalog', params),
    saved: params => ipcRenderer.invoke('music:saved', params),
    artistDetail: id => ipcRenderer.invoke('music:artistDetail', id),
    artistAlbums: params => ipcRenderer.invoke('music:artistAlbums', params),
    albumDetail: id => ipcRenderer.invoke('music:albumDetail', id),
    related: params => ipcRenderer.invoke('music:related', params),
    cloud: change => ipcRenderer.invoke('music:cloud', change),
    trackInfo: (track) => ipcRenderer.invoke('music:trackInfo', track),
    trackCovers: entries => ipcRenderer.invoke('music:trackCovers',entries),
    resolveTrack: (track, quality = 'auto') => ipcRenderer.invoke('music:resolveTrack', {track, quality}),
    playlistsList: () => ipcRenderer.invoke('music:playlistsList'),
    playlistsSave: (lists) => ipcRenderer.invoke('music:playlistsSave', lists),
    editPlaylist: change => ipcRenderer.invoke('music:editPlaylist', change),
    neteaseQrCancel: key => ipcRenderer.invoke('music:neteaseQrCancel', key),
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
    onNewTab: (callback) => {
      const receive = (_, payload) => callback(payload);
      ipcRenderer.on('platforms:newTab', receive);
      return () => ipcRenderer.removeListener('platforms:newTab', receive);
    },
    list: () => ipcRenderer.invoke('platforms:list'),
    defaults: () => ipcRenderer.invoke('platforms:defaults'),
    save: (list) => ipcRenderer.invoke('platforms:save', list),
  },
});
