const { BackupService } = require('../services/backups.cjs');

// Only built-in providers may expose handlers. Renderer manifests never select executable code.
const providers = [
  require('./modules.cjs'),
  require('./desktop.cjs'),
  require('./settings.cjs'),
  require('./library.cjs'),
  require('./downloads.cjs'),
  require('./video.cjs'),
  require('./comic.cjs'),
  require('./novel.cjs'),
  require('./music.cjs'),
  require('./platforms.cjs'),
];

function mountIpc(ipc, context, modules = providers) {
  const routes = new Map();
  const ids = new Set();
  const backups = context.store?.dataDir && modules.some(m => m.id === 'settings')
    ? new BackupService(context.store) : null;
  for (const { id, register } of modules) {
    if (!id || ids.has(id)) throw new Error('重复或无效的后台模块 ' + id);
    ids.add(id);
    register((channel, handler) => {
      if (!/^[a-zA-Z]+:[a-zA-Z]+$/.test(channel) || typeof handler !== 'function')
        throw new Error('无效接口 ' + id + ' ' + channel);
      if (routes.has(channel)) throw new Error('重复接口 ' + channel + ' (' + routes.get(channel).id + ', ' + id + ')');
      routes.set(channel, { id, handler });
    }, id === 'settings' ? { ...context, backups } : context, (channel, payload) => {
      const route = routes.get(channel);
      if (!route) throw new Error('服务不可用 ' + channel);
      return dispatch(channel, payload);
    });
  }

  // Shared data and existing downloads stay available. Let players stop on unmount.
  function dispatch(channel, payload, sender) {
    const { id, handler } = routes.get(channel);
    if (context.modules && !context.modules.enabled(id) &&
        !['anime:cancelSniff', 'sources:list', 'music:neteaseQrCancel'].includes(channel)) throw new Error('该模块已停用');
    const result = handler(payload, sender);
    if (!sender || !context.windows) return result;
    return Promise.resolve(result).then(value => {
      const windows = context.windows;
      if (channel === 'modules:update' || channel === 'modules:install') windows.reconcile();
      if ((channel === 'music:neteaseQrCheck' && value?.status === 'authorized') ||
          (['music:neteaseLogout','music:neteaseLoginCookie','music:neteaseOpenWebLogin'].includes(channel) && value?.ok)) {
        windows.broadcast('windows:event', {type:'netease-changed'}, sender);
        windows.broadcast('windows:event', {type:'refresh-audio-access'});
      }
      if (channel === 'backup:restore' && value?.ok) {
        windows.broadcast('windows:event', {type:'backup-applied', changed:value.changed});
        windows.broadcast('windows:event', {type:'playlists-changed'});
        windows.broadcast('windows:event', {type:'refresh', section:'backup'}, sender);
      }
      if (channel === 'settings:update' || (channel === 'downloads:chooseDir' && value)) windows.broadcast('settings:updated', value, sender);
      if (/^(favorites:(upsert|remove|checkUpdates)|history:(upsert|remove|clear)|progress:(apply|undo)|sources:(save|updateBaseUrl|reset|kazumiInstall)|rules:(apply|rollback))$/.test(channel)) {
        windows.broadcast('windows:event', { type:'refresh', section:channel.split(':')[0] }, sender);
      }
      return value;
    });
  }

  // Validate the whole set before binding. Roll back only channels bound by this mount.
  const installed = [];
  const unmount = () => {
    backups?.stop();
    while (installed.length) ipc.removeHandler(installed.pop());
  };
  try {
    for (const channel of routes.keys()) {
      const failed = error => {
        context.diagnostics?.failed(routes.get(channel).id);
        throw error;
      };
      ipc.handle(channel, (event, payload) => {
        try {
          const result = dispatch(channel, payload, event.sender);
          return typeof result?.then === 'function' ? Promise.resolve(result).catch(failed) : result;
        } catch (error) { return failed(error); }
      });
      installed.push(channel);
    }
    backups?.start();
  } catch (error) {
    unmount();
    throw error;
  }
  return unmount;
}

module.exports = { mountIpc };
