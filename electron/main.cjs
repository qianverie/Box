const path = require('path');
const fs = require('fs');
const { app, nativeTheme, screen, BrowserWindow, webContents, ipcMain, session, shell, dialog, Tray, Menu, nativeImage, globalShortcut } = require('electron');
const { AppStore } = require('./services/store.cjs');
const {
  attachAdBlocker,
  setCustomDomainsGetter, setStatsListener,
} = require('./services/adBlocker.cjs');
const { attachWebContentsSanitizer } = require('./services/domSanitizer.cjs');
const { configurePlatformWindows } = require('./services/platformWindows.cjs');
const { createPlatformFilter } = require('./services/platformFilter.cjs');
const { StreamProxyServer } = require('./services/streamProxy.cjs');
const { resolveEpisodeStream, cancelActiveSniff } = require('./services/sniffer.cjs');
const { DownloadManager } = require('./services/downloader.cjs');
const { mountIpc } = require('./ipc/index.cjs');
const { createListFilter } = require('./ipc/present.cjs');
const { ModulePreferences } = require('./services/modulePreferences.cjs');
const { ModuleWindows } = require('./services/moduleWindows.cjs');
let windows;
let modules;
let unmountIpc;

let nativeFrame = false;
let mainWindow = null;
let tray = null;
let isQuitting = false;
let store = null;
let streamProxy = null;
let downloadManager;
let draining = false;
let cleanupFinished = false;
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
  windows?.restore();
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
  const audioSection = modules.enabled('music') && audioStatus.hasTrack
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
    ...(modules.enabled('video') ? [
      { label: '发现推荐', click: () => showMainWindow('discover') },
      { label: '片库索引', click: () => showMainWindow('index') },
      { label: '追番 / 书架', click: () => showMainWindow('library') },
      { label: '离线缓存', click: () => showMainWindow('downloads') },
      { type: 'separator' },
    ] : []),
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
          windows.broadcast('settings:updated', updated);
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
  if (!windows.hidden && (mainWindow.isVisible() || [...windows.entries.values()].some(e => e.win.isVisible()))) {
    windows.hide();
    for (const guest of webContents.getAllWebContents()) {
      if (guest.getType() === 'webview') windows.silence(guest);
    }
    mainWindow.hide();
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed() && win.isVisible()) win.close();
    }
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

function createAppWindow(options) {
  const iconPath = getAppIconPath();
  const win = new BrowserWindow({
    ...options,
    frame: nativeFrame,
    autoHideMenuBar: nativeFrame,
    icon: iconPath,
    backgroundColor: '#090b12',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      additionalArguments: nativeFrame ? ['--interlude-native-frame'] : [],
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
    },
  });

  if (nativeFrame) win.setMenu(null);
  protectWindow(win);
  return win;
}

function createMainWindow() {
  mainWindow = createAppWindow({width:1320, height:840, minWidth:1020, minHeight:680});
  mainWindow.on('closed', () => windows.closeAll());
  mainWindow.webContents.on('render-process-gone', () => windows.closeAll());
  mainWindow.webContents.on('did-start-navigation', (_e, _url, inPlace, mainFrame) => {
    if (mainFrame && !inPlace) windows.closeAll();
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

  loadApp(mainWindow);
}

function loadApp(win, popup) {
  if (process.env.NODE_ENV === 'development' || (!app.isPackaged && process.argv.includes('--dev'))) {
    return win.loadURL('http://localhost:5173/' + (popup ? '?popup=' + popup : ''));
  } else {
    return win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), popup ? {query:{popup}} : {});
  }
}

function protectWindow(win) {
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.on('will-attach-webview', (event, prefs, params) => {
    if (params.partition === 'persist:media-platforms') {
      try {
        const url = new URL(params.src);
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) event.preventDefault();
      } catch {
        event.preventDefault();
      }
      delete prefs.preload;
      prefs.sandbox = true;
      prefs.contextIsolation = true;
      prefs.nodeIntegration = false;
      const choice = prefs.interludeAppearance ?? prefs.interludeappearance;
      delete prefs.interludeAppearance;
      delete prefs.interludeappearance;
      const mode = ['dark', 'light', 'original'].includes(choice) ? choice : 'auto';
      prefs.additionalArguments = ['--interlude-appearance=' + mode];
      const site = prefs.interludeSite ?? prefs.interludesite;
      delete prefs.interludeSite;
      delete prefs.interludesite;
      if (typeof site === 'string' && site.startsWith('s-')) {
        prefs.additionalArguments.push('--interlude-site=' + site);
      }
      return;
    }
    if (!params.partition?.startsWith('persist:interlude-')) return;
    const entry = modules.state.local.find(m => 'persist:interlude-' + m.id === params.partition);
    if (!entry || !modules.enabled(entry.id) || params.src !== entry.url) {
      event.preventDefault();
      return;
    }
    delete prefs.preload;
    prefs.sandbox = true;
    prefs.contextIsolation = true;
    prefs.nodeIntegration = false;
    const isolated = session.fromPartition(params.partition);
    isolated.setPermissionRequestHandler((_wc, _permission, respond) => respond(false));
    isolated.setPermissionCheckHandler(() => false);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http')) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function syncAudio(nextState) {
  audioStatus = { ...audioStatus, ...(nextState || {}) };
  if (tray && audioStatus.hasTrack) {
    tray.setToolTip(`♪ ${audioStatus.title || '播放中'} - 追番盒全能视听`);
  } else if (tray) {
    tray.setToolTip('追番盒 · Anime Box');
  }
  refreshTrayMenu();
  return true;
}

async function startHost() {
  store = new AppStore(app.getPath('userData'));
  nativeFrame = process.platform === 'win32' && store.getSettings().nativeTitleBar === true;
  modules = new ModulePreferences(store);
  nativeTheme.themeSource = store.getSettings().theme === 'light' ? 'light' : 'dark';
  setCustomDomainsGetter(() => store.networkSettings.customBlockDomains);
  const adBlockEnabled = () => store.networkSettings.adBlockEnabled;
  setStatsListener(stats => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('windows:event', {type:'stats', stats});
  });

  streamProxy = new StreamProxyServer({
    shouldFilterM3u8Ads: () =>
      adBlockEnabled() && store.networkSettings.filterM3u8Ads,
  });
  await streamProxy.start();

  const animeSession = session.fromPartition('persist:anime-browser');
  attachAdBlocker(animeSession, adBlockEnabled);
  const platformSession = session.fromPartition('persist:media-platforms');
  const platformFilter = createPlatformFilter(platformSession, store);
  // Only platform tabs and their sign-in windows share these sandboxed preloads.
  platformSession.setPreloads([
    ...platformSession.getPreloads(),
    path.join(__dirname, 'platformTheme.cjs'),
    path.join(__dirname, 'platformZoomPreload.cjs'),
    path.join(__dirname, 'platformFilter.cjs'),
  ]);
  // Chromium may defer media query changes on hidden tabs until they are painted again.
  nativeTheme.on('updated', () => {
    for (const page of webContents.getAllWebContents()) {
      if (!page.isDestroyed() && page.session === platformSession) {
        page.send('platforms:theme', nativeTheme.shouldUseDarkColors);
      }
    }
  });

  const filterClean = createListFilter(streamProxy);
  const getWindow = sender => windows?.owner(sender) || mainWindow;
  windows = new ModuleWindows({
    store, modules, screen, getWindow, create:createAppWindow, load:loadApp, showMain: showMainWindow,
  });
  downloadManager = new DownloadManager(store, streamProxy, {
    adBlockEnabledFn: adBlockEnabled,
    onProgressBroadcast: tasks => { if (!isQuitting) windows.broadcast('downloads:updated', filterClean(tasks)); },
  });

  // Keep the aggressive player sanitizer away from ordinary browsing and sign-in.
  app.on('web-contents-created', (_, contents) => {
    if (contents.getType() === 'webview') {
      contents.on('dom-ready', () => windows.silence(contents));
      if (modules.state.local.some(m => modules.enabled(m.id) &&
          contents.session === session.fromPartition('persist:interlude-' + m.id))) {
        contents.setWindowOpenHandler(() => ({ action: 'deny' }));
        contents.on('will-navigate', (event, url) => {
          if (!url.startsWith('https://')) event.preventDefault();
        });
        return;
      }
      if (contents.session === platformSession) {
        configurePlatformWindows(contents, platformFilter.attach(contents));
        return;
      }
      attachWebContentsSanitizer(
        contents,
        adBlockEnabled,
        '内嵌播放'
      );
    }
  });

  unmountIpc = mountIpc(ipcMain, {
    store, modules, windows, streamProxy, downloadManager, filterClean,
    BrowserWindow, session, dialog, shell, nativeTheme, getWindow,
    getAppIconPath, refreshTrayMenu, registerBossShortcut, triggerBossKey, syncAudio,
    resolveEpisodeStream, cancelActiveSniff,
    isAdBlockEnabled: adBlockEnabled,
    refreshPlatformFilters: platformFilter.refresh,
  });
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
            api.tts && api.platforms?.defaults && api.proxy && api.audio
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
}

if (hasInstanceLock) app.whenReady().then(startHost);

app.on('before-quit', event => {
  isQuitting = true;
  if (!cleanupFinished && (draining || downloadManager?.pending.size)) {
    event.preventDefault();
    if (draining) return;
    draining = true;
    cancelActiveSniff();
    // Give stream pipelines time to close file handles and remove their own partial files.
    let deadline;
    Promise.race([
      downloadManager.shutdown(),
      new Promise(resolve => { deadline = setTimeout(resolve, 2500); }),
    ]).finally(() => {
      clearTimeout(deadline);
      cleanupFinished = true;
      app.quit();
    });
    return;
  }
  setStatsListener(null);
  windows?.closeAll();
  unmountIpc?.();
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
