const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain, session, shell, dialog, Tray, Menu, nativeImage } = require('electron');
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

let mainWindow = null;
let tray = null;
let isQuitting = false;
let store = null;
let streamProxy = null;
let downloadManager = null;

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

function refreshTrayMenu() {
  if (!tray) return;
  const minToTray = store?.getSettings()?.minimizeToTray !== false;
  const menu = Menu.buildFromTemplate([
    { label: '显示主界面', click: () => showMainWindow() },
    { type: 'separator' },
    { label: '发现推荐', click: () => showMainWindow('discover') },
    { label: '片库索引', click: () => showMainWindow('index') },
    { label: '每周新番', click: () => showMainWindow('schedule') },
    { label: '追番与历史', click: () => showMainWindow('library') },
    { label: '离线缓存', click: () => showMainWindow('downloads') },
    { type: 'separator' },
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
  const filterClean = (items) => (items || []).filter((item) => item.category !== 'nsfw');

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
  ipcMain.handle('downloads:cancel', (_, id) => filterByPrivacy(downloadManager.cancel(id)));
  ipcMain.handle('downloads:remove', (_, { id, deleteFile }) =>
    filterByPrivacy(downloadManager.remove(id, deleteFile))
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
    return next;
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

  if (process.argv.includes('--smoke-test')) {
    mainWindow.webContents.once('did-finish-load', async () => {
      try {
        await new Promise((r) => setTimeout(r, 800));
        const uiCheck = await mainWindow.webContents.executeJavaScript(`(() => ({
          rootChildren: document.getElementById('root')?.children?.length || 0,
          hasApi: Boolean(window.animeBox && window.animeBox.sources && window.animeBox.anime),
          title: document.title
        }))()`);
        console.log('SMOKE_UI:', JSON.stringify(uiCheck));

        const moonciSrc = store.getSources().find((s) => s.id === 'moonci');
        const sniffRes = await resolveEpisodeStream({
          episode: { name: '第01话', url: 'https://www.moonci.com/anime/272/play/1-1.html' },
          source: moonciSrc,
          adBlockEnabledFn: () => true,
          timeoutMs: 12000,
        });
        console.log('SMOKE_SNIFF_MOONCI:', JSON.stringify({ ok: sniffRes.ok, format: sniffRes.format, method: sniffRes.method, hasUrl: Boolean(sniffRes.streamUrl), reason: sniffRes.reason }));
        app.exit(uiCheck.rootChildren > 0 && uiCheck.hasApi ? 0 : 1);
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
