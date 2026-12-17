const { attachPlatformMenu } = require('./platformMenu.cjs');
const { attachPlatformZoom } = require('./platformZoom.cjs');

// Platform tabs own web navigation, including their child frames. Leave
// in-document content alone but never hand an app scheme to the OS.
function keepInBrowser(event, redirectURL) {
  const url = event.url || redirectURL;
  if (url && !/^(?:https?|about|blob|data|javascript):/i.test(url)) event.preventDefault();
}

function configurePlatformWindows(contents, blockPopup) {
  contents.on('will-frame-navigate', keepInBrowser);
  contents.on('will-redirect', keepInBrowser);
  attachPlatformZoom(contents);
  // Send only the guest id and a boolean. Never read keys or form contents.
  let interacted = false, dialogs = 0;
  const notifyHost = (type, data = {}) => {
    const host = contents.hostWebContents;
    if (host && !host.isDestroyed()) host.send('windows:event', {type, guestId:contents.id, ...data});
  };
  const syncProtection = () => notifyHost('guest-protection', {keep:interacted || dialogs > 0});
  const markInteracted = () => {
    if (!interacted) { interacted = true; syncProtection(); }
  };
  contents.on('before-input-event', markInteracted);
  attachPlatformMenu(contents, markInteracted);
  contents.on('did-navigate', () => {
    if (interacted) { interacted = false; syncProtection(); }
  });
  contents.on('render-process-gone', () => notifyHost('guest-exit'));
  contents.setWindowOpenHandler(({ url, postBody, disposition }) => {
    if (url !== 'about:blank' && !/^https?:\/\//i.test(url)) return { action: 'deny' };
    const target = new URL(url);
    const needsOpener = postBody || url === 'about:blank' ||
      /^(passport|login|auth|oauth|sso)\./i.test(target.hostname) ||
      /(?:^|[/#._-])(login|sign[-_]?in|passport|oauth2?|authorize|sso)(?:$|[/?.#_-])/i.test(target.pathname + target.hash);
    const host = contents.hostWebContents;
    if (!needsOpener && blockPopup?.(target)) return { action: 'deny' };
    if (!needsOpener && host && !host.isDestroyed()) {
      host.send('platforms:newTab', { guestId: contents.id, url, background: disposition === 'background-tab' });
      return { action: 'deny' }; // The host renders this navigation in a tab.
    }
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        autoHideMenuBar: true,
        webPreferences: {
          session: contents.session, sandbox: true, nodeIntegration: false,
          contextIsolation: true, webviewTag: false, webSecurity: true,
        },
      },
    };
  });
  contents.on('did-create-window', win => {
    if (win.once) {
      dialogs++;
      syncProtection();
      win.once('closed', () => {
        dialogs--;
        if (!contents.isDestroyed()) syncProtection();
      });
    }
    configurePlatformWindows(win.webContents);
  });
}

module.exports = { configurePlatformWindows };
