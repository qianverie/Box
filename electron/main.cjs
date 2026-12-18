const path = require('path');
const fs = require('fs');
const { app, nativeTheme, screen, BrowserWindow, webContents, ipcMain, session, shell, dialog, Tray, Menu, nativeImage, globalShortcut } = require('electron');
const { AppStore } = require('./services/store.cjs');
const { createImageDisk } = require('./services/imageDisk.cjs');
const { CacheManager } = require('./services/cacheManager.cjs');
const { createCacheAdapters } = require('./services/cacheAdapters.cjs');
const {
  attachAdBlocker,
  setCustomDomainsGetter, setStatsListener,
} = require('./services/adBlocker.cjs');
const { attachWebContentsSanitizer } = require('./services/domSanitizer.cjs');
const { configurePlatformWindows } = require('./services/platformWindows.cjs');
const { createPlatformFilter } = require('./services/platformFilter.cjs');
const { StreamProxyServer } = require('./services/streamProxy.cjs');
const { LocalMusic } = require('./services/localMusic.cjs');
const { resolveEpisodeStream, cancelActiveSniff } = require('./services/sniffer.cjs');
const { DownloadManager } = require('./services/downloader.cjs');
const { mountIpc } = require('./ipc/index.cjs');
const { createListFilter } = require('./ipc/present.cjs');
const { ModulePreferences } = require('./services/modulePreferences.cjs');
const { ModuleWindows } = require('./services/moduleWindows.cjs');
const { manageWindowRecovery } = require('./services/windowRecovery.cjs');
const diagnostics = require('./services/diagnostics.cjs').createDiagnostics();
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
const { productName } = require('../package.json');
app.setName(productName);
if (!isSmokeTest) require('./services/appProfile.cjs').useExistingProfile(app,productName);
if (isSmokeTest) {
  // A release check must not trigger the installed profile, shortcuts or sites.
  const temp = require('node:os').tmpdir();
  const requested = app.commandLine.getSwitchValue('user-data-dir');
  const root = requested && path.dirname(path.resolve(requested)) === temp &&
    path.basename(requested).startsWith('interlude-check-') && fs.existsSync(requested) ? requested : temp;
  const dir = fs.mkdtempSync(path.join(root,'interlude-smoke-'));
  app.setPath('userData',dir);
  app.setPath('sessionData',dir);
  app.commandLine.appendSwitch('disable-background-networking');
  app.commandLine.appendSwitch('mute-audio');
  global.fetch = async () => { throw Error('Offline installation check'); };
  setTimeout(() => app.exit(1), 25000).unref();
}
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
  const small = path.join(__dirname, '..', 'build', 'tray.png');
  if (process.platform === 'win32' && fs.existsSync(small)) {
    const icon = nativeImage.createFromPath(small);
    if (!icon.isEmpty()) return icon;
  }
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
  tray.setToolTip('Interlude');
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
  mainWindow.webContents.on('did-start-navigation', (_e, _url, inPlace, mainFrame) => {
    if (mainFrame && !inPlace) windows.closeAll();
  });
  mainWindow.on('close', (e) => {
    if (isQuitting || isSmokeTest) return;
    if (store?.getSettings()?.minimizeToTray !== false) {
      e.preventDefault();
      mainWindow.hide();
      mainWindow.webContents.send('app:hiddenToTray');
    } else {
      // Keep the renderer alive until the final listening slice is acknowledged.
      e.preventDefault();
      app.quit();
    }
  });

  if (!isSmokeTest) mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  const win = mainWindow;
  manageWindowRecovery(win, {
    load: () => loadApp(win),
    stopping: () => isQuitting || mainWindow !== win,
    release: () => {
      diagnostics.lost('main');
      windows.closeAll();
      cancelActiveSniff();
      syncAudio({hasTrack:false, playing:false, title:'', artist:''});
    },
    confirm: async () => !isSmokeTest && (await dialog.showMessageBox(win, {
      type:'error', title:'Interlude', message:'主窗口无法正常打开',
      detail:'可以重新加载窗口，或退出后检查本地文件。',
      buttons:['重新加载','退出'], defaultId:0, cancelId:1,
    })).response === 0,
    quit: () => isSmokeTest ? app.exit(1) : app.quit(),
  });
}

function loadApp(win, popup) {
  if (!app.isPackaged && (process.env.NODE_ENV === 'development' || process.argv.includes('--dev'))) {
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
    tray.setToolTip(`♪ ${audioStatus.title || '播放中'} · Interlude`);
  } else if (tray) {
    tray.setToolTip('Interlude');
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

  const localMusic = new LocalMusic(store.dataDir, () => streamProxy.port, () => modules.enabled('music'));
  streamProxy = new StreamProxyServer({
    localMusic,
    imageDisk: createImageDisk(store.dataDir),
    shouldFilterM3u8Ads: () =>
      adBlockEnabled() && store.networkSettings.filterM3u8Ads,
  });
  await streamProxy.start();

  const animeSession = session.fromPartition('persist:anime-browser');
  attachAdBlocker(animeSession, adBlockEnabled);
  const platformSession = session.fromPartition('persist:media-platforms');
  const scrollbars = fs.readFileSync(path.join(__dirname, 'scrollbars.css'), 'utf8');
  // @scope drops scrollbar state selectors (:horizontal, :hover) in Chromium
  // 130. Keep specificity low so a site can still hide individual scrollbars.
  const platformScrollbars = scrollbars.replaceAll('::-webkit-scrollbar',
    ':is(html:where([data-interlude-scrollbars]), html:where([data-interlude-scrollbars]) *)::-webkit-scrollbar');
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

  const filterClean = createListFilter(streamProxy,localMusic);
  const getWindow = sender => windows?.owner(sender) || mainWindow;
  windows = new ModuleWindows({
    store, modules, screen, getWindow, create:createAppWindow, load:loadApp, showMain: showMainWindow,
  });
  downloadManager = new DownloadManager(store, streamProxy, {
    adBlockEnabledFn: adBlockEnabled,
    onProgressBroadcast: tasks => { if (!isQuitting) windows.broadcast('downloads:updated', filterClean(tasks)); },
  });

  // Keep the aggressive player sanitizer away from ordinary browsing and sign-in.
  const playing = new Set();
  app.on('web-contents-created', (_, contents) => {
    contents.on('media-started-playing', () => playing.add(contents));
    const paused = () => playing.delete(contents);
    contents.on('media-paused', paused);
    contents.on('render-process-gone', paused);
    contents.once('destroyed', paused);
    contents.on('render-process-gone', (_, info) => {
      if (isQuitting || info?.reason === 'clean-exit' || contents.isDestroyed() ||
          (mainWindow && !mainWindow.isDestroyed() && contents === mainWindow.webContents)) return;
      diagnostics.lost(contents.getType() === 'webview' ? 'guest' : 'popup');
    });
    if (contents.getType() === 'webview') {
      // Apply at main-frame commit. Keep forms, page overflow and iframe content
      // site-owned. The preload can turn the rules off without reloading a tab.
      const rails = contents.session === platformSession ? platformScrollbars : scrollbars;
      contents.on('did-navigate', (_, url) => {
        if (!/^https?:/.test(url)) return;
        contents.insertCSS(rails).catch(() => {});
      });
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

  const cache = new CacheManager({
    dataDir:store.dataDir, session, adapters:createCacheAdapters({store,streamProxy}),
    notify:change => windows.broadcast('cache:changed',change),
  });
  unmountIpc = mountIpc(ipcMain, {
    backgroundMaintenance: !isSmokeTest,
    canMaintain: () => !playing.size && !audioStatus.playing && !webContents.getAllWebContents()
      .some(c=>!c.isDestroyed() && c.isCurrentlyAudible?.()),
    cache,
    diagnostics,
    report: () => diagnostics.report({
      metrics:app.getAppMetrics(), store, modules,
      windows:BrowserWindow.getAllWindows().length,
      guests:webContents.getAllWebContents().filter(w=>w.getType()==='webview').length,
    }),
    store, modules, windows, streamProxy, localMusic, downloadManager, filterClean,
    BrowserWindow, session, dialog, shell, nativeTheme, getWindow,
    getAppIconPath, refreshTrayMenu, registerBossShortcut, triggerBossKey, syncAudio,
    resolveEpisodeStream, cancelActiveSniff,
    isAdBlockEnabled: adBlockEnabled,
    refreshPlatformFilters: platformFilter.refresh,
  });
  createMainWindow();
  if (isSmokeTest) {
    mainWindow.webContents.once('did-finish-load', async () => {
      try {
        const result = await mainWindow.webContents.executeJavaScript(`(async () => {
          const api = window.animeBox;
          const [sources, sites, backup] = await Promise.all([
            api.sources.list(), api.platforms.list(), api.backup.status()
          ]);
          for (let i=0; i<100 && !document.querySelector('[data-entry="platforms"]'); i++) {
            await new Promise(resolve => setTimeout(resolve, 50));
          }
          return {
            title:document.title, modules:['video','comic','novel','music','platforms'].every(id =>
              !!document.querySelector('[data-entry="'+id+'"]')),
            data:Array.isArray(sources) && Array.isArray(sites) && backup.enabled === false
          };
        })()`);
        const info = { ...result, packaged:app.isPackaged, name:app.getName(), version:app.getVersion() };
        console.log('SMOKE_UI:', JSON.stringify(info));
        const pass = info.title === 'Interlude' && info.modules && info.data && info.name === productName &&
          !getTrayImage().isEmpty() && !nativeImage.createFromPath(getAppIconPath()).isEmpty() &&
          (!app.isPackaged || info.version === require('../package.json').version);
        app.exit(pass ? 0 : 1);
      } catch {
        console.error('Installation check failed');
        app.exit(1);
      }
    });
    return;
  }
  createTray();
  registerBossShortcut();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
    else showMainWindow();
  });
}

if (hasInstanceLock) app.whenReady().then(startHost).catch(() => {
  if (isSmokeTest) return app.exit(1);
  if (!isQuitting) dialog.showErrorBox('Interlude', '启动失败，请检查应用文件是否完整、数据目录是否可写。');
  app.quit();
});

app.on('before-quit', event => {
  isQuitting = true;
  unmountIpc?.stopMusic?.();
  const player=mainWindow && !mainWindow.isDestroyed() && !isSmokeTest && audioStatus.hasTrack
    ? mainWindow.webContents : null;
  if (!cleanupFinished && (draining || downloadManager?.pending.size || player)) {
    event.preventDefault();
    if (draining) return;
    draining = true;
    cancelActiveSniff();
    // New cloud writes are already stopped. Allow the owner to finish its
    // local record before unregistering IPC, bounded by the shutdown deadline.
    const jobs=[];
    if(downloadManager?.pending.size) jobs.push(downloadManager.shutdown());
    if(player && !player.isDestroyed() && !player.isCrashed()) {
      jobs.push(player.executeJavaScript("(()=>{const tasks=[];window.dispatchEvent(new CustomEvent('interlude:listen-flush',{detail:{waitUntil:p=>tasks.push(p)}}));return Promise.allSettled(tasks).then(()=>true)})()"));
    }
    let deadline;
    Promise.race([
      Promise.allSettled(jobs),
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
