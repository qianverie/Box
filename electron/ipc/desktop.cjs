const { getBlockedStats, resetBlockedCount } = require('../services/adBlocker.cjs');
const { attachWebContentsSanitizer } = require('../services/domSanitizer.cjs');

function register(handle, {
  windows, getWindow, triggerBossKey, syncAudio, streamProxy,
  shell, BrowserWindow, getAppIconPath, isAdBlockEnabled,
}) {
  handle('windows:command', (message, sender) => windows.command(message, sender));
  // A final title-bar event may still be queued after the native window closes.
  const liveWindow = () => {
    const win = getWindow();
    return win?.isDestroyed?.() ? null : win;
  };
  handle('window:minimize', () => liveWindow()?.minimize());
  handle('window:toggleMaximize', () => {
    const win = liveWindow();
    if (!win) return false;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  });
  handle('window:close', () => liveWindow()?.close());
  handle('window:isMaximized', () => Boolean(liveWindow()?.isMaximized()));

  // Proxy helper URLs
  handle('proxy:imageUrl', ({ url, referer }) =>
    streamProxy ? streamProxy.buildImageProxyUrl(url, referer || '') : url
  );

  handle('audio:syncState', syncAudio);

  handle('app:bossHide', () => {
    triggerBossKey();
    return true;
  });
  handle('adblock:stats', () => getBlockedStats());
  handle('adblock:clear', () => {
    resetBlockedCount();
    return getBlockedStats();
  });

  // In-app clean site viewer (shares persist:anime-browser session + adblocker)
  handle('app:openSiteWindow', ({ url, title }) => {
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

  handle('app:openExternal', (url) => {
    if (url && /^https?:\/\//i.test(url)) return shell.openExternal(url);
    return false;
  });
}

module.exports = { id: 'desktop', register };
