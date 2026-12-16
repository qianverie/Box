const fs = require('node:fs/promises');

function register(handle, { modules, dialog, getWindow, refreshTrayMenu }) {
  handle('modules:get', () => modules.state);
  handle('modules:update', command => {
    const state = modules.update(command);
    refreshTrayMenu();
    return state;
  });
  handle('modules:install', async () => {
    const result = await dialog.showOpenDialog(getWindow(), {
      title: '导入本地网页模块', properties: ['openFile'],
      filters: [{ name: '网页模块清单', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePaths?.length) return null;
    const file = result.filePaths[0];
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > 16384) throw new Error('请选择 16 KB 以内的 JSON 清单');
    return modules.install(JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, '')));
  });
}

module.exports = { id: 'modules', register };
