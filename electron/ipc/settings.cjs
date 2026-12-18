const { writeAtomic } = require('../services/backups.cjs');

function register(handle, {
  store, backups, cache, maintenance, windows, getWindow, dialog, nativeTheme, report, musicTasks,
  refreshTrayMenu, registerBossShortcut, refreshPlatformFilters,
}) {
  handle('maintenance:status', () => maintenance.status());
  handle('maintenance:command', value => {
    const state = maintenance.command(value);
    windows?.broadcast('maintenance:changed');
    return state;
  });
  handle('maintenance:run', () => maintenance.run());
  handle('maintenance:undo', () => maintenance.undo());

  handle('cache:status', () => cache.status());
  handle('cache:enabled', id => cache.enabled(id));
  handle('cache:update', options => cache.update(options));
  handle('cache:clear', id => cache.clear(id));

  // Backup Export / Import
  handle('backup:status', () => backups.status());
  handle('backup:automatic', enabled => backups.automatic(enabled));
  handle('backup:export', async (_, sender) => {
    const res = await dialog.showSaveDialog(getWindow(sender), {
      title: '导出 Interlude 备份',
      defaultPath: `Interlude-backup-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSON 备份文件', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    return backups.exportFile(res.filePath);
  });

  handle('backup:import', async (id, sender) => {
    if (id !== undefined) return backups.preview({ id }, sender?.id);
    const res = await dialog.showOpenDialog(getWindow(sender), {
      title: '选择 Interlude 备份',
      filters: [{ name: 'JSON 备份文件', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (res.canceled || !res.filePaths?.[0]) return { ok: false, canceled: true };
    return backups.preview({ file: res.filePaths[0] }, sender?.id);
  });

  handle('backup:restore', (token, sender) => {
    const result = backups.restore(token, sender?.id, changes=>{
      if(changes.includes('favorites')) musicTasks?.invalidate?.();
    });
    try {
      refreshPlatformFilters?.();
      refreshTrayMenu?.();
      registerBossShortcut?.();
      nativeTheme.themeSource = store.getSettings().theme === 'light' ? 'light' : 'dark';
    } catch {
      result.warning = '备份已恢复，请重启以刷新所有设置';
    }
    return result;
  });

  // Settings & Stats
  handle('settings:diagnostics', async (_, sender) => {
    const res = await dialog.showSaveDialog(getWindow(sender), {
      title:'导出本机诊断', defaultPath:'Interlude-diagnostics.json',
      filters:[{ name:'JSON 诊断文件',extensions:['json'] }],
    });
    if (res.canceled || !res.filePath) return {ok:false, canceled:true};
    writeAtomic(res.filePath, JSON.stringify(report(), null, 2));
    return {ok:true};
  });
  handle('settings:get', () => store.getSettings());
  handle('settings:update', (patch) => {
    const next = store.updateSettings(patch);
    if (patch && ('adBlockEnabled' in patch || 'customBlockDomains' in patch)) refreshPlatformFilters?.();
    if (patch && 'theme' in patch) nativeTheme.themeSource = next.theme === 'light' ? 'light' : 'dark';
    if (patch && 'minimizeToTray' in patch) refreshTrayMenu();
    if (patch && ('bossKeyEnabled' in patch || 'bossKey' in patch)) registerBossShortcut();
    return next;
  });
}

module.exports = { id: 'settings', register };
