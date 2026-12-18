const { BackupService } = require('../services/backups.cjs');
const { SourceMaintenance } = require('../services/sourceMaintenance.cjs');
const { SearchCoordinator } = require('../services/searchCoordinator.cjs');

// Only built-in providers may expose handlers. Renderer manifests never select executable code.
const providers = [
  require('./modules.cjs'),
  require('./desktop.cjs'),
  require('./settings.cjs'),
  require('./search.cjs'),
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
  const musicTasks = {};
  const ids = new Set();
  const maintenance = context.store?.files?.sourceMaintenance && modules.some(m => m.id === 'settings')
    ? new SourceMaintenance(context.store, {
        modules:context.modules, idle:()=>!searches.active.size && context.canMaintain?.()!==false,
        notify:(changed,removed)=>{
          for (const domain of changed) removed ? searches.reset(domain) : searches.changed(domain);
          if (changed.length) context.windows?.broadcast('windows:event', {type:'refresh',section:'catalogues',changed});
          context.windows?.broadcast('maintenance:changed');
        },
      }) : null;
  const searches = new SearchCoordinator(context.modules, {maintenance});
  const backups = context.store?.dataDir && modules.some(m => m.id === 'settings')
    ? new BackupService(context.store) : null;
  for (const { id, register } of modules) {
    if (!id || ids.has(id)) throw new Error('重复或无效的后台模块 ' + id);
    ids.add(id);
    const proxy = ['comic','novel','music'].includes(id) && context.streamProxy?.forModule?.(id);
    const provider = { ...context, backups, searches, maintenance, musicTasks, streamProxy:proxy || context.streamProxy,
      registerSearch:(domain, plan) => {
        if (id !== domain) throw Error('搜索模块不匹配');
        searches.register(id, plan);
      },
    };
    register((channel, handler) => {
      if (!/^[a-zA-Z]+:[a-zA-Z]+$/.test(channel) || typeof handler !== 'function')
        throw new Error('无效接口 ' + id + ' ' + channel);
      if (routes.has(channel)) throw new Error('重复接口 ' + channel + ' (' + routes.get(channel).id + ', ' + id + ')');
      routes.set(channel, { id, handler });
    }, provider, (channel, payload) => {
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
    if (channel==='backup:restore' || channel==='modules:update' || (channel==='settings:update' && payload?.enableMovieSources===false)) maintenance?.cancel();
    const result = handler(payload, sender);
    if (!sender || !context.windows) return result;
    return Promise.resolve(result).then(value => {
      const windows = context.windows;
      if (/^(sources:(save|updateBaseUrl|reset|kazumiInstall)|rules:(apply|rollback))$/.test(channel)) searches.reset('video');
      if (/^(comic|novel):(sourcesSave|rulesApply|rulesRollback|importLegado)$/.test(channel)) searches.reset(id);
      if (channel === 'backup:restore' && value?.ok) {
        for (const [key, domain] of [['sources','video'], ['novelSources','novel'], ['comicSources','comic']]) {
          if (value.changed?.includes(key)) searches.reset(domain);
        }
      }
      if (channel === 'modules:update') {
        for (const domain of searches.plans.keys()) if (!context.modules.enabled(domain)) searches.reset(domain);
      }
      if (channel === 'modules:update' || channel === 'modules:install') windows.reconcile();
      if (channel === 'music:editPlaylist' || channel === 'music:playlistsSave') {
        windows.broadcast('windows:event', {type:'playlists-changed'}, sender);
      }
      if (['localMusic:pick','localMusic:rescan','localMusic:remove'].includes(channel) &&
          value && !value.cancelled && value.ok !== false) {
        windows.broadcast('windows:event', {type:'local-music-changed'});
      }
      if (channel === 'music:cloud' && payload?.action !== 'likes' && value?.ok) {
        windows.broadcast('windows:event', {type:'music-cloud-changed'}, sender);
      }
      if ((channel === 'music:neteaseQrCheck' && value?.status === 'authorized') ||
          (['music:neteaseLogout','music:neteaseLoginCookie','music:neteaseOpenWebLogin'].includes(channel) && value?.ok)) {
        windows.broadcast('windows:event', {type:'netease-changed'}, sender);
        windows.broadcast('windows:event', {type:'refresh-audio-access'});
        musicTasks.accountChanged?.();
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
    searches.reset();
    musicTasks.stop?.();
    maintenance?.stop();
    context.cache?.stop();
    backups?.stop();
    while (installed.length) ipc.removeHandler(installed.pop());
  };
  // Downloads can still be draining after before-quit. Stop sync before
  // that grace period without removing the download IPC handlers yet.
  unmount.stopMusic = () => musicTasks.stop?.();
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
    context.cache?.start();
    if (context.backgroundMaintenance) {
      maintenance?.start();
      musicTasks.start?.();
    }
  } catch (error) {
    unmount();
    throw error;
  }
  return unmount;
}

module.exports = { mountIpc };
