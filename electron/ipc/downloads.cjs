const fs = require('fs');

function register(handle, { store, downloadManager, filterClean, shell, dialog, getWindow }) {
  handle('downloads:list', () => filterClean(downloadManager.list()));
  handle('downloads:cancel', (id) => filterClean(downloadManager.cancel(id)));
  handle('downloads:remove', ({ id, deleteFile }) =>
    filterClean(downloadManager.remove(id, deleteFile))
  );
  handle('downloads:showInFolder', (filePath) => {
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
  handle('downloads:chooseDir', async (_, sender) => {
    const res = await dialog.showOpenDialog(getWindow(sender), {
      title: '选择离线缓存保存目录',
      defaultPath: store.getSettings().downloadDir,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths?.[0]) return null;
    return store.updateSettings({ downloadDir: res.filePaths[0] });
  });
}

module.exports = { id: 'downloads', register };
