const fs = require('fs');

function register(handle, {
  store, getWindow, dialog, nativeTheme,
  refreshTrayMenu, registerBossShortcut, refreshPlatformFilters,
}) {
  // Backup Export / Import
  handle('backup:export', async () => {
    const res = await dialog.showSaveDialog(getWindow(), {
      title: '导出追番盒备份',
      defaultPath: `anime-box-backup-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSON 备份文件', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    const bundle = store.exportBackup();
    fs.writeFileSync(res.filePath, JSON.stringify(bundle, null, 2), 'utf8');
    return { ok: true, filePath: res.filePath };
  });

  handle('backup:import', async () => {
    const res = await dialog.showOpenDialog(getWindow(), {
      title: '导入恢复追番盒备份',
      filters: [{ name: 'JSON 备份文件', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (res.canceled || !res.filePaths?.[0]) return { ok: false, canceled: true };
    const raw = fs.readFileSync(res.filePaths[0], 'utf8');
    const parsed = JSON.parse(raw);
    store.importBackup(parsed, { fromFile:true });
    refreshPlatformFilters?.();
    refreshTrayMenu?.();
    registerBossShortcut?.();
    nativeTheme.themeSource = store.getSettings().theme === 'light' ? 'light' : 'dark';
    return { ok: true, filePath: res.filePaths[0] };
  });

  // Settings & Stats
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
