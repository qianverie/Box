const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain, session, shell, dialog, Tray, Menu, nativeImage, globalShortcut } = require('electron');
const { AppStore } = require('./services/store.cjs');
const {
  attachAdBlocker,
  getBlockedStats,
  resetBlockedCount,
  setCustomDomainsGetter,
} = require('./services/adBlocker.cjs');
const { attachWebContentsSanitizer } = require('./services/domSanitizer.cjs');
const { StreamProxyServer } = require('./services/streamProxy.cjs');
const {
  updateSourceBaseUrl,
  searchSource,
  fetchSourceDetails,
  probeSourceConnectivity,
  fetchKazumiRegistry,
  fetchKazumiRule,
} = require('./services/sourceEngine.cjs');
const { resolveEpisodeStream, cancelActiveSniff } = require('./services/sniffer.cjs');
const { fetchWeeklyCalendar } = require('./services/bangumi.cjs');
const { fetchDiscoverFeeds, fetchIndexCatalog } = require('./services/discoverFeeds.cjs');
const { checkFavoritesUpdates } = require('./services/updater.cjs');
const { DownloadManager } = require('./services/downloader.cjs');
const { pickBestPlayableSource } = require('./services/bestSource.cjs');
const {
  DEFAULT_COMIC_SOURCES,
  searchComicsAll,
  fetchComicDiscover,
  fetchComicDetails,
  fetchComicPages,
} = require('./services/comicEngine.cjs');
const {
  DEFAULT_NOVEL_SOURCES,
  searchNovelsAll,
  fetchNovelDiscover,
  fetchNovelDetails,
  fetchNovelChapterContent,
  parseLegadoBookSources,
} = require('./services/novelEngine.cjs');
const { TTS_VOICES, synthesizeTts } = require('./services/ttsEngine.cjs');
const {
  DEFAULT_MUSIC_SOURCES,
  searchMusicAll,
  resolveMusicTrack,
  fetchMusicDiscover,
  createNeteaseQrLogin,
  checkNeteaseQrLogin,
  loginNeteaseWithCookie,
  getNeteaseAccountProfile,
  fetchNeteaseUserPlaylists,
  fetchNeteasePlaylistDetail,
} = require('./services/musicEngine.cjs');
const {
  DEFAULT_IPTV_SUBSCRIPTIONS,
  loadIptvChannels,
} = require('./services/iptvEngine.cjs');

let mainWindow = null;
let tray = null;
let isQuitting = false;
let store = null;
let streamProxy = null;
let downloadManager = null;
let audioStatus = { hasTrack: false, playing: false, title: '', artist: '' };

const isSmokeTest = process.argv.includes('--smoke-test');
const hasInstanceLock = isSmokeTest ? true : app.requestSingleInstanceLock();

if (process.platform === 'win32') {
  app.setAppUserModelId('com.animebox.app');
}

if (!hasInstanceLock) {
  app.quit();
} else if (!isSmokeTest) {
  app.on('second-instance', () => {
    showMainWindow();
  });
}

function getAppIconPath() {
  const ico = path.join(__dirname, '..', 'build', 'icon.ico');
  const png = path.join(__dirname, '..', 'build', 'icon.png');
  if (process.platform === 'win32' && fs.existsSync(ico)) return ico;
  if (fs.existsSync(png)) return png;
  return undefined;
}

function getTrayImage() {
  const png = path.join(__dirname, '..', 'build', 'icon.png');
  const ico = path.join(__dirname, '..', 'build', 'icon.ico');
  const target = fs.existsSync(png) ? png : ico;
  const img = nativeImage.createFromPath(target);
  if (img.isEmpty()) return img;
  return process.platform === 'win32' ? img.resize({ width: 16, height: 16 }) : img;
}

function showMainWindow(targetPage = null) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  if (targetPage) {
    mainWindow.webContents.send('app:navigate', targetPage);
  }
}

function sendAudioAction(action) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('app:audioAction', action);
  }
}

function refreshTrayMenu() {
  if (!tray) return;
  const minToTray = store?.getSettings()?.minimizeToTray !== false;
  const audioSection = audioStatus.hasTrack
    ? [
        {
          label: `♪ ${audioStatus.title || '未知曲目'}${audioStatus.artist ? ` - ${audioStatus.artist}` : ''}`,
          enabled: false,
        },
        {
          label: audioStatus.playing ? '⏸ 暂停音乐' : '▶ 继续播放',
          click: () => sendAudioAction('toggle'),
        },
        { label: '⏮ 上一曲', click: () => sendAudioAction('prev') },
        { label: '⏭ 下一曲', click: () => sendAudioAction('next') },
        { type: 'separator' },
      ]
    : [];

  const menu = Menu.buildFromTemplate([
    { label: '显示主界面', click: () => showMainWindow() },
    { type: 'separator' },
    ...audioSection,
    { label: '发现推荐', click: () => showMainWindow('discover') },
    { label: '片库索引', click: () => showMainWindow('index') },
    { label: '追番 / 书架', click: () => showMainWindow('library') },
    { label: '离线缓存', click: () => showMainWindow('downloads') },
    { type: 'separator' },
    {
      label: '一键隐身老板键 (Ctrl+Shift+H)',
      click: () => triggerBossKey(),
    },
    {
      label: '关闭窗口时最小化到托盘',
      type: 'checkbox',
      checked: minToTray,
      click: (menuItem) => {
        const updated = store.updateSettings({ minimizeToTray: Boolean(menuItem.checked) });
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('settings:updated', updated);
        }
        refreshTrayMenu();
      },
    },
    { type: 'separator' },
    {
      label: '完全退出',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function triggerBossKey() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isVisible()) {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed() && win.isVisible()) {
        if (win === mainWindow) {
          win.hide();
        } else {
          win.close();
        }
      }
    }
    mainWindow.webContents.send('app:bossHide');
  } else {
    showMainWindow();
  }
}

function registerBossShortcut() {
  if (isSmokeTest) return;
  try {
    globalShortcut.unregisterAll();
    const cfg = store?.getSettings();
    if (cfg?.bossKeyEnabled === false) return;
    const key = cfg?.bossKey || 'CommandOrControl+Shift+H';
    globalShortcut.register(key, () => triggerBossKey());
  } catch {
    // ignore invalid shortcut binding
  }
}

function createTray() {
  if (tray || isSmokeTest) return;
  const img = getTrayImage();
  tray = new Tray(img);
  tray.setToolTip('追番盒 · Anime Box');
  refreshTrayMenu();

  tray.on('click', () => {
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && mainWindow.isFocused()) {
      mainWindow.hide();
      mainWindow.webContents.send('app:hiddenToTray');
    } else {
      showMainWindow();
    }
  });
  tray.on('double-click', () => showMainWindow());
}

function isDev() {
  return !app.isPackaged && process.env.VITE_DEV_SERVER !== 'false';
}

function createMainWindow() {
  const iconPath = getAppIconPath();
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 1020,
    minHeight: 680,
    frame: false,
    icon: iconPath,
    backgroundColor: '#090b12',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
    },
  });

  mainWindow.on('close', (e) => {
    if (isQuitting || isSmokeTest) return;
    if (store?.getSettings()?.minimizeToTray !== false) {
      e.preventDefault();
      mainWindow.hide();
      mainWindow.webContents.send('app:hiddenToTray');
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  if (process.env.NODE_ENV === 'development' || (!app.isPackaged && process.argv.includes('--dev'))) {
    mainWindow.loadURL('http://localhost:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http')) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function registerIpc() {
  const isAdBlockEnabled = () => store.getSettings().adBlockEnabled !== false;

  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:toggleMaximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return mainWindow.isMaximized();
  });
  ipcMain.handle('window:close', () => mainWindow?.close());
  ipcMain.handle('window:isMaximized', () => Boolean(mainWindow?.isMaximized()));

  const visibleSources = (list) => list.filter((s) => s.category !== 'nsfw');

  // Sources
  ipcMain.handle('sources:list', () => visibleSources(store.getSources()));
  ipcMain.handle('sources:save', (_, incomingSources) => {
    return visibleSources(store.saveSources(visibleSources(incomingSources || [])));
  });
  ipcMain.handle('sources:reset', () => visibleSources(store.resetDefaultSources()));
  ipcMain.handle('sources:updateBaseUrl', (_, { sourceId, newBaseUrl }) => {
    const list = store.getSources();
    const updated = list.map((src) => (src.id === sourceId ? updateSourceBaseUrl(src, newBaseUrl) : src));
    return visibleSources(store.saveSources(updated));
  });
  ipcMain.handle('sources:probe', async (_, sourceId) => {
    const src = store.getSources().find((s) => s.id === sourceId);
    if (!src) return { ok: false, message: '片源不存在' };
    return probeSourceConnectivity(src);
  });
  ipcMain.handle('sources:kazumiIndex', () => fetchKazumiRegistry());
  ipcMain.handle('sources:kazumiInstall', async (_, name) => {
    const rule = await fetchKazumiRule(name);
    const list = store.getSources();
    const idx = list.findIndex((s) => s.id === rule.id || s.name === rule.name);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...rule, enabled: list[idx].enabled };
    } else {
      list.push(rule);
    }
    return visibleSources(store.saveSources(list));
  });

  // Search & Details & Stream Sniffing
  ipcMain.handle('anime:searchAll', async (_, payload) => {
    const keyword = typeof payload === 'string' ? payload : payload?.keyword || '';
    const scope = typeof payload === 'string' ? 'all' : payload?.scope || 'all';
    const cfg = store.getSettings();
    const movieOn = cfg.enableMovieSources !== false;

    const enabled = store.getSources().filter((s) => {
      if (s.enabled === false) return false;
      const cat = s.category || 'anime';
      if (cat === 'nsfw') return false;
      if (cat === 'movie' && !movieOn) return false;
      if (scope === 'anime') return cat === 'anime';
      if (scope === 'movie') return cat === 'movie';
      return cat === 'anime' || (cat === 'movie' && movieOn);
    });
    const results = await Promise.all(enabled.map((src) => searchSource(src, keyword)));
    return results;
  });

  ipcMain.handle('anime:searchOne', async (_, { sourceId, keyword }) => {
    const src = store.getSources().find((s) => s.id === sourceId);
    if (!src) throw new Error('片源不存在');
    return searchSource(src, keyword);
  });

  ipcMain.handle('anime:details', async (_, { sourceId, animeItem }) => {
    const src = store.getSources().find((s) => s.id === sourceId);
    if (!src) throw new Error('片源不存在');
    return fetchSourceDetails(src, animeItem);
  });

  ipcMain.handle('anime:resolveStream', async (_, { sourceId, episode }) => {
    const src = store.getSources().find((s) => s.id === sourceId);
    const settings = store.getSettings();
    const result = await resolveEpisodeStream({
      episode,
      source: src,
      adBlockEnabledFn: isAdBlockEnabled,
      timeoutMs: settings.sniffTimeoutMs || 16000,
    });
    if (result.ok && result.streamUrl && settings.useStreamProxy !== false && streamProxy) {
      return {
        ...result,
        rawStreamUrl: result.streamUrl,
        playUrl: streamProxy.buildProxyUrl(result.streamUrl, result.referer, result.userAgent),
      };
    }
    return {
      ...result,
      rawStreamUrl: result.streamUrl || '',
      playUrl: result.streamUrl || '',
    };
  });

  ipcMain.handle('anime:cancelSniff', () => {
    cancelActiveSniff();
    return true;
  });

  ipcMain.handle('anime:pickBestSource', async (_, { animeItem, matchedSources = [], episodeIndex = 0 }) => {
    const cfg = store.getSettings();
    return pickBestPlayableSource({
      sources: store.getSources(),
      animeItem,
      matchedSources,
      episodeIndex,
      includeMovies: cfg.enableMovieSources !== false,
    });
  });

  // Bangumi Calendar & Discover Feeds
  ipcMain.handle('bangumi:calendar', (_, forceRefresh) => fetchWeeklyCalendar(store, forceRefresh));
  ipcMain.handle('discover:feeds', (_, { page = 1, force = false } = {}) => {
    const cfg = store.getSettings();
    return fetchDiscoverFeeds({
      includeMovies: cfg.enableMovieSources !== false,
      page,
      force,
    });
  });
  ipcMain.handle('discover:index', (_, params = {}) => {
    const cfg = store.getSettings();
    return fetchIndexCatalog({
      ...params,
      includeMovies: cfg.enableMovieSources !== false,
    });
  });

  // Favorites & History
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
      .map((item) =>
        item && typeof item.cover === 'string' && item.cover.includes('127.0.0.1:')
          ? { ...item, cover: rewriteProxyPort(item.cover) }
          : item
      );

  ipcMain.handle('favorites:list', () => filterClean(store.getFavorites()));
  ipcMain.handle('favorites:upsert', (_, item) => filterClean(store.upsertFavorite(item)));
  ipcMain.handle('favorites:remove', (_, key) => filterClean(store.removeFavorite(key)));
  ipcMain.handle('favorites:checkUpdates', async () => {
    const res = await checkFavoritesUpdates(store);
    return {
      ...res,
      favorites: filterClean(res.favorites),
    };
  });

  ipcMain.handle('animePrefs:get', (_, key) => store.getAnimePref(key));
  ipcMain.handle('animePrefs:set', (_, { key, patch }) => store.setAnimePref(key, patch));

  // Downloads
  ipcMain.handle('downloads:list', () => filterClean(downloadManager.list()));
  ipcMain.handle('downloads:start', (_, { animeTitle, episode, sourceId, streamInfo }) => {
    const src = store.getSources().find((s) => s.id === sourceId);
    return downloadManager.enqueue({ animeTitle, episode, source: src, streamInfo });
  });
  ipcMain.handle('downloads:cancel', (_, id) => filterClean(downloadManager.cancel(id)));
  ipcMain.handle('downloads:remove', (_, { id, deleteFile }) =>
    filterClean(downloadManager.remove(id, deleteFile))
  );
  ipcMain.handle('downloads:showInFolder', (_, filePath) => {
    if (filePath && fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
      return true;
    }
    const dir = store.getSettings().downloadDir;
    if (dir && fs.existsSync(dir)) {
      shell.openPath(dir);
      return true;
    }
    return false;
  });
  ipcMain.handle('downloads:chooseDir', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择离线缓存保存目录',
      defaultPath: store.getSettings().downloadDir,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths?.[0]) return null;
    return store.updateSettings({ downloadDir: res.filePaths[0] });
  });

  // Backup Export / Import
  ipcMain.handle('backup:export', async () => {
    const res = await dialog.showSaveDialog(mainWindow, {
      title: '导出追番盒备份',
      defaultPath: `anime-box-backup-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSON 备份文件', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    const bundle = store.exportBackup();
    fs.writeFileSync(res.filePath, JSON.stringify(bundle, null, 2), 'utf8');
    return { ok: true, filePath: res.filePath };
  });

  ipcMain.handle('backup:import', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '导入恢复追番盒备份',
      filters: [{ name: 'JSON 备份文件', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (res.canceled || !res.filePaths?.[0]) return { ok: false, canceled: true };
    const raw = fs.readFileSync(res.filePaths[0], 'utf8');
    const parsed = JSON.parse(raw);
    store.importBackup(parsed);
    return { ok: true, filePath: res.filePaths[0] };
  });

  ipcMain.handle('history:list', () => filterClean(store.getHistory()));
  ipcMain.handle('history:upsert', (_, item) => filterClean(store.upsertHistory(item)));
  ipcMain.handle('history:remove', (_, key) => filterClean(store.removeHistory(key)));
  ipcMain.handle('history:clear', () => store.clearHistory());

  // Settings & Stats
  ipcMain.handle('settings:get', () => store.getSettings());
  ipcMain.handle('settings:update', (_, patch) => {
    const next = store.updateSettings(patch);
    if (patch && 'minimizeToTray' in patch) refreshTrayMenu();
    if (patch && ('bossKeyEnabled' in patch || 'bossKey' in patch)) registerBossShortcut();
    return next;
  });

  // Proxy helper URLs
  ipcMain.handle('proxy:imageUrl', (_, { url, referer }) =>
    streamProxy ? streamProxy.buildImageProxyUrl(url, referer || '') : url
  );
  ipcMain.handle('proxy:audioUrl', (_, { url, referer }) =>
    streamProxy ? streamProxy.buildAudioProxyUrl(url, referer || '') : url
  );

  // Audio Tray sync
  ipcMain.handle('audio:syncState', (_, nextState) => {
    audioStatus = { ...audioStatus, ...(nextState || {}) };
    if (tray && audioStatus.hasTrack) {
      tray.setToolTip(`♪ ${audioStatus.title || '播放中'} - 追番盒全能视听`);
    } else if (tray) {
      tray.setToolTip('追番盒 · Anime Box');
    }
    refreshTrayMenu();
    return true;
  });

  // ======================== Comic Domain ========================
  const getComicSourcesFiltered = () => {
    const stored = store.getJsonList('comicSources', []);
    const merged = stored.length ? stored : DEFAULT_COMIC_SOURCES;
    const defMap = new Map(DEFAULT_COMIC_SOURCES.map((d) => [d.id, d]));
    const out = merged.map((s) => (defMap.has(s.id) ? { ...defMap.get(s.id), enabled: s.enabled, priority: s.priority } : s));
    const existingIds = new Set(out.map((s) => s.id));
    for (const d of DEFAULT_COMIC_SOURCES) {
      if (!existingIds.has(d.id)) out.push(d);
    }
    return out
      .filter((s) => s.category !== 'nsfw')
      .sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99));
  };

  ipcMain.handle('comic:sourcesList', () => getComicSourcesFiltered());
  ipcMain.handle('comic:sourcesSave', (_, incoming) => {
    store.saveJsonList('comicSources', (incoming || []).filter((s) => s.category !== 'nsfw'));
    return getComicSourcesFiltered();
  });
  ipcMain.handle('comic:discover', () => fetchComicDiscover({ streamProxy }));
  ipcMain.handle('comic:searchAll', (_, { keyword }) =>
    searchComicsAll(getComicSourcesFiltered(), keyword, { streamProxy })
  );
  ipcMain.handle('comic:details', (_, { sourceId, comicItem }) => {
    const src = getComicSourcesFiltered().find((s) => s.id === sourceId) || DEFAULT_COMIC_SOURCES[0];
    return fetchComicDetails(src, comicItem, streamProxy);
  });
  ipcMain.handle('comic:pages', (_, { sourceId, chapter }) => {
    const src = getComicSourcesFiltered().find((s) => s.id === sourceId) || DEFAULT_COMIC_SOURCES[0];
    return fetchComicPages(src, chapter, streamProxy);
  });
  ipcMain.handle('downloads:comicChapter', (_, { comicTitle, chapter, sourceId, format }) => {
    const src = getComicSourcesFiltered().find((s) => s.id === sourceId) || DEFAULT_COMIC_SOURCES[0];
    return downloadManager.enqueueComicChapter({ comicTitle, chapter, source: src, format });
  });

  // ======================== Novel + TTS Domain ========================
  const getNovelSourcesFiltered = () => {
    const stored = store.getJsonList('novelSources', []);
    const merged = stored.length ? stored : DEFAULT_NOVEL_SOURCES;
    const existingIds = new Set(merged.map((s) => s.id));
    const full = [...merged];
    for (const d of DEFAULT_NOVEL_SOURCES) {
      if (!existingIds.has(d.id)) full.push(d);
    }
    return full
      .filter((s) => s.category !== 'nsfw')
      .sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99));
  };

  ipcMain.handle('novel:sourcesList', () => getNovelSourcesFiltered());
  ipcMain.handle('novel:sourcesSave', (_, incoming) => {
    store.saveJsonList('novelSources', (incoming || []).filter((s) => s.category !== 'nsfw'));
    return getNovelSourcesFiltered();
  });
  ipcMain.handle('novel:importLegado', (_, rawJson) => {
    const imported = parseLegadoBookSources(rawJson);
    if (!imported.length) throw new Error('未解析出有效 Legado 书源（需包含 bookSourceName、bookSourceUrl、searchUrl）');
    const cur = store.getJsonList('novelSources', DEFAULT_NOVEL_SOURCES);
    const byId = new Map(cur.map((s) => [s.id, s]));
    for (const item of imported) byId.set(item.id, item);
    store.saveJsonList('novelSources', Array.from(byId.values()));
    return { importedCount: imported.length, sources: getNovelSourcesFiltered() };
  });
  ipcMain.handle('novel:discover', () => fetchNovelDiscover(streamProxy));
  ipcMain.handle('novel:searchAll', (_, { keyword }) =>
    searchNovelsAll(getNovelSourcesFiltered(), keyword, { streamProxy })
  );
  ipcMain.handle('novel:details', (_, { sourceId, novelItem }) => {
    const src = getNovelSourcesFiltered().find((s) => s.id === sourceId) || DEFAULT_NOVEL_SOURCES[0];
    return fetchNovelDetails(src, novelItem, streamProxy);
  });
  ipcMain.handle('novel:chapterContent', (_, { sourceId, chapter }) => {
    const src = getNovelSourcesFiltered().find((s) => s.id === sourceId) || DEFAULT_NOVEL_SOURCES[0];
    return fetchNovelChapterContent(src, chapter);
  });
  ipcMain.handle('downloads:novelExport', (_, { novelTitle, author, chapters, sourceId, format }) => {
    const src = getNovelSourcesFiltered().find((s) => s.id === sourceId) || DEFAULT_NOVEL_SOURCES[0];
    return downloadManager.enqueueNovelExport({ novelTitle, author, chapters, source: src, format });
  });
  ipcMain.handle('tts:voices', () => TTS_VOICES);
  ipcMain.handle('tts:synthesize', (_, payload) => synthesizeTts(payload || {}));

  // ======================== Music Domain ========================
  const getMusicSources = () => {
    const stored = store.getJsonList('musicSources', []);
    return (stored.length ? stored : DEFAULT_MUSIC_SOURCES).sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99));
  };
  ipcMain.handle('music:sourcesList', () => getMusicSources());
  ipcMain.handle('music:sourcesSave', (_, next) => store.saveJsonList('musicSources', next || DEFAULT_MUSIC_SOURCES));
  ipcMain.handle('music:discover', (_, { force = false } = {}) =>
    fetchMusicDiscover(streamProxy, store.getNeteaseAuth(), force)
  );
  ipcMain.handle('music:searchAll', (_, keyword) =>
    searchMusicAll(getMusicSources(), keyword, streamProxy, store.getNeteaseAuth())
  );
  ipcMain.handle('music:resolveTrack', (_, track) =>
    resolveMusicTrack(track, streamProxy, store.getNeteaseAuth())
  );
  ipcMain.handle('music:playlistsList', () => store.getJsonList('musicPlaylists', []));
  ipcMain.handle('music:playlistsSave', (_, lists) => store.saveJsonList('musicPlaylists', lists || []));

  ipcMain.handle('music:neteaseStatus', async (_, { forceRefresh = false } = {}) => {
    const auth = store.getNeteaseAuth();
    if (!auth?.cookie) return { loggedIn: false, profile: null };
    if (!forceRefresh && auth.profile && auth.updatedAt && Date.now() - auth.updatedAt < 10 * 60 * 1000) {
      return { loggedIn: true, profile: auth.profile };
    }
    const profile = await getNeteaseAccountProfile(auth.cookie);
    if (!profile) {
      return { loggedIn: Boolean(auth.profile), profile: auth.profile || null, stale: true };
    }
    const nextAuth = { cookie: auth.cookie, profile, updatedAt: Date.now() };
    store.saveNeteaseAuth(nextAuth);
    return { loggedIn: true, profile };
  });
  ipcMain.handle('music:neteaseQrCreate', () => createNeteaseQrLogin());
  ipcMain.handle('music:neteaseQrCheck', async (_, unikey) => {
    const res = await checkNeteaseQrLogin(unikey);
    if (res?.status === 'authorized' && res.cookie) {
      store.saveNeteaseAuth({ cookie: res.cookie, profile: res.profile, updatedAt: Date.now() });
    }
    return {
      code: res.code,
      status: res.status,
      message: res.message,
      nickname: res.nickname || res.profile?.nickname || '',
      avatarUrl: res.avatarUrl || res.profile?.avatarUrl || '',
      profile: res.profile || null,
    };
  });
  ipcMain.handle('music:neteaseLoginCookie', async (_, rawCookie) => {
    const res = await loginNeteaseWithCookie(rawCookie);
    store.saveNeteaseAuth({ cookie: res.cookie, profile: res.profile, updatedAt: Date.now() });
    return { ok: true, profile: res.profile };
  });
  ipcMain.handle('music:neteaseOpenWebLogin', async () => {
    const loginSession = session.fromPartition('persist:netease-login');
    await loginSession.clearStorageData({ storages: ['cookies'] }).catch(() => {});

    return new Promise((resolve) => {
      let finished = false;
      let pollTimer = null;
      const loginWin = new BrowserWindow({
        width: 980,
        height: 680,
        parent: mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
        modal: false,
        icon: getAppIconPath(),
        title: '网易云音乐官方登录（登录成功后将自动同步并关闭）',
        backgroundColor: '#ffffff',
        webPreferences: {
          partition: 'persist:netease-login',
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      loginWin.setMenuBarVisibility(false);
      loginWin.webContents.setUserAgent(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
      );

      const cleanup = () => {
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
      };

      const checkCookies = async () => {
        if (finished || loginWin.isDestroyed()) return;
        try {
          const allCookies = await loginSession.cookies.get({ domain: 'music.163.com' });
          const musicU = allCookies.find((c) => c.name === 'MUSIC_U' && c.value && c.value.length > 10);
          if (!musicU) return;
          const cookieHeader = allCookies.map((c) => `${c.name}=${c.value}`).join('; ');
          const profile = await getNeteaseAccountProfile(cookieHeader);
          if (!profile) return;
          finished = true;
          cleanup();
          store.saveNeteaseAuth({ cookie: cookieHeader, profile, updatedAt: Date.now() });
          if (!loginWin.isDestroyed()) loginWin.close();
          resolve({ ok: true, profile });
        } catch {
          // wait for login completion
        }
      };

      pollTimer = setInterval(checkCookies, 900);
      loginWin.on('closed', () => {
        cleanup();
        if (!finished) {
          finished = true;
          resolve({ ok: false, cancelled: true });
        }
      });

      loginWin.loadURL('https://music.163.com/#/login');
    });
  });
  ipcMain.handle('music:neteaseLogout', () => {
    store.clearNeteaseAuth();
    return { ok: true };
  });
  ipcMain.handle('music:neteaseUserPlaylists', async () => {
    const auth = store.getNeteaseAuth();
    if (!auth?.cookie || !auth?.profile?.userId) return [];
    return fetchNeteaseUserPlaylists(auth.profile.userId, auth.cookie, streamProxy);
  });
  ipcMain.handle('music:neteasePlaylistDetail', (_, idOrUrl) => {
    const auth = store.getNeteaseAuth();
    return fetchNeteasePlaylistDetail(idOrUrl, auth?.cookie || '', streamProxy);
  });
  ipcMain.handle('downloads:musicTrack', (_, { track, resolved }) =>
    downloadManager.enqueueMusicTrack({ track, resolved })
  );

  // ======================== Usage Telemetry ========================
  ipcMain.handle('usage:get', () => store.getUsageStats());
  ipcMain.handle('usage:sessionStart', () => store.recordUsageSessionStart());
  ipcMain.handle('usage:tick', (_, payload) => store.recordUsageTick(payload || {}));
  ipcMain.handle('usage:updateMeta', (_, patch) => store.updateUsageMeta(patch || {}));

  // ======================== Platforms & IPTV ========================
  const DEFAULT_PLATFORMS = [
    { id: 'bilibili', name: '哔哩哔哩', url: 'https://www.bilibili.com/', kind: 'video', cssClean: true, builtin: true },
    { id: 'douyin', name: '抖音', url: 'https://www.douyin.com/', kind: 'short', cssClean: true, builtin: true },
    { id: 'bili-live', name: 'B站直播', url: 'https://live.bilibili.com/', kind: 'live', cssClean: true, builtin: true },
    { id: 'huya', name: '虎牙直播', url: 'https://www.huya.com/', kind: 'live', cssClean: true, builtin: true },
    { id: 'douyu', name: '斗鱼直播', url: 'https://www.douyu.com/', kind: 'live', cssClean: true, builtin: true },
  ];
  ipcMain.handle('platforms:list', () => {
    const stored = store.getJsonList('platforms', []);
    return stored.length ? stored : DEFAULT_PLATFORMS;
  });
  ipcMain.handle('platforms:save', (_, list) => store.saveJsonList('platforms', list || DEFAULT_PLATFORMS));
  ipcMain.handle('iptv:subsList', () => {
    const stored = store.getJsonList('iptvSources', []);
    return stored.length ? stored : DEFAULT_IPTV_SUBSCRIPTIONS;
  });
  ipcMain.handle('iptv:subsSave', (_, list) => store.saveJsonList('iptvSources', list || DEFAULT_IPTV_SUBSCRIPTIONS));
  ipcMain.handle('iptv:channels', () => {
    const stored = store.getJsonList('iptvSources', []);
    return loadIptvChannels(stored.length ? stored : DEFAULT_IPTV_SUBSCRIPTIONS);
  });
  ipcMain.handle('iptv:importFile', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '导入本地 M3U / M3U8 直播源',
      filters: [{ name: 'M3U Playlist', extensions: ['m3u', 'm3u8', 'txt'] }],
      properties: ['openFile'],
    });
    if (res.canceled || !res.filePaths?.[0]) return null;
    const rawContent = fs.readFileSync(res.filePaths[0], 'utf8');
    const name = path.basename(res.filePaths[0]);
    const subs = store.getJsonList('iptvSources', DEFAULT_IPTV_SUBSCRIPTIONS);
    const next = [...(subs.length ? subs : DEFAULT_IPTV_SUBSCRIPTIONS), { id: `local-${Date.now()}`, name, url: res.filePaths[0], rawContent, enabled: true }];
    store.saveJsonList('iptvSources', next);
    return next;
  });
  ipcMain.handle('app:bossHide', () => {
    triggerBossKey();
    return true;
  });
  ipcMain.handle('adblock:stats', () => getBlockedStats());
  ipcMain.handle('adblock:clear', () => {
    resetBlockedCount();
    return getBlockedStats();
  });

  // In-app clean site viewer (shares persist:anime-browser session + adblocker)
  ipcMain.handle('app:openSiteWindow', (_, { url, title }) => {
    if (!url || !/^https?:\/\//i.test(url)) return false;
    const siteWin = new BrowserWindow({
      width: 1180,
      height: 760,
      icon: getAppIconPath(),
      title: title || '原站浏览器（已开启去广告拦截）',
      backgroundColor: '#090b12',
      webPreferences: {
        partition: 'persist:anime-browser',
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    siteWin.setMenuBarVisibility(false);
    attachWebContentsSanitizer(siteWin.webContents, isAdBlockEnabled, '原站窗口');
    siteWin.loadURL(url);
    return true;
  });

  ipcMain.handle('app:openExternal', (_, url) => {
    if (url && /^https?:\/\//i.test(url)) return shell.openExternal(url);
    return false;
  });
}

if (hasInstanceLock) {
  app.whenReady().then(async () => {
  store = new AppStore(app.getPath('userData'));
  setCustomDomainsGetter(() => store.getSettings().customBlockDomains || []);

  streamProxy = new StreamProxyServer({
    shouldFilterM3u8Ads: () =>
      store.getSettings().adBlockEnabled !== false && store.getSettings().filterM3u8Ads !== false,
  });
  await streamProxy.start();

  const animeSession = session.fromPartition('persist:anime-browser');
  attachAdBlocker(animeSession, () => store.getSettings().adBlockEnabled !== false);
  const platformSession = session.fromPartition('persist:media-platforms');
  attachAdBlocker(platformSession, () => store.getSettings().adBlockEnabled !== false);

  downloadManager = new DownloadManager(store, streamProxy, {
    adBlockEnabledFn: () => store.getSettings().adBlockEnabled !== false,
    onProgressBroadcast: (tasks) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('downloads:updated', filterClean(tasks));
      }
    },
  });

  // Enforce ad/popup/pause-overlay sanitizer on every embedded <webview>
  app.on('web-contents-created', (_, contents) => {
    if (contents.getType() === 'webview') {
      attachWebContentsSanitizer(
        contents,
        () => store.getSettings().adBlockEnabled !== false,
        '内嵌播放'
      );
    }
  });

  registerIpc();
  createMainWindow();
  createTray();
  registerBossShortcut();

  if (process.argv.includes('--smoke-test')) {
    mainWindow.webContents.once('did-finish-load', async () => {
      try {
        await new Promise((r) => setTimeout(r, 900));
        const uiCheck = await mainWindow.webContents.executeJavaScript(`(async () => {
          const errs = [];
          window.addEventListener('error', (e) => errs.push(e.message));
          window.addEventListener('unhandledrejection', (e) => errs.push(String(e.reason)));
          const api = window.animeBox;
          const apisOk = Boolean(
            api && api.sources && api.anime && api.comic && api.novel && api.music &&
            api.tts && api.iptv && api.platforms && api.proxy && api.audio
          );
          const tabNames = ['漫画', '小说', '音乐', '分栏', '影视'];
          const visited = [];
          for (const label of tabNames) {
            const btn = Array.from(document.querySelectorAll('header button')).find((b) => b.textContent.trim() === label);
            if (btn) {
              btn.click();
              await new Promise((r) => setTimeout(r, 150));
              visited.push(label);
            }
          }
          return {
            rootChildren: document.getElementById('root')?.children?.length || 0,
            hasApi: apisOk,
            visited,
            errCount: errs.length,
            errs,
            title: document.title
          };
        })()`);
        console.log('SMOKE_UI:', JSON.stringify(uiCheck));

        const moonciSrc = store.getSources().find((s) => s.id === 'moonci');
        const sniffRes = await resolveEpisodeStream({
          episode: { name: '第01话', url: 'https://www.moonci.com/anime/272/play/1-1.html' },
          source: moonciSrc,
          adBlockEnabledFn: () => true,
          timeoutMs: 12000,
        });
        console.log('SMOKE_SNIFF_MOONCI:', JSON.stringify({ ok: sniffRes.ok, format: sniffRes.format, method: sniffRes.method, hasUrl: Boolean(sniffRes.streamUrl), reason: sniffRes.reason }));
        const pass = uiCheck.rootChildren > 0 && uiCheck.hasApi && uiCheck.visited.length === 5 && uiCheck.errCount === 0;
        app.exit(pass ? 0 : 1);
      } catch (err) {
        console.error('SMOKE_ERR:', err);
        app.exit(1);
      }
    });
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
    else showMainWindow();
  });
});
}

app.on('before-quit', () => {
  isQuitting = true;
  try { globalShortcut.unregisterAll(); } catch {}
  if (tray) {
    tray.destroy();
    tray = null;
  }
});

app.on('window-all-closed', () => {
  if (!isQuitting && store?.getSettings()?.minimizeToTray !== false && tray) {
    return;
  }
  cancelActiveSniff();
  streamProxy?.stop();
  if (process.platform !== 'darwin') app.quit();
});

// Keep resetBlockedCount exported for clean future diagnostics
void isDev;
void resetBlockedCount;
