// Registered under the music module so disabling it also disables imports.
function register(handle, {localMusic, getWindow, dialog}) {
  handle('localMusic:list', () => localMusic.list());
  handle('localMusic:pick', async (kind,sender) => {
    if (!['files','folder'].includes(kind)) throw Error('请选择音频文件或文件夹');
    const folder = kind === 'folder';
    const picked = await dialog.showOpenDialog(getWindow(sender), {
      title:folder ? '导入音乐文件夹' : '导入本机音乐',
      properties:folder ? ['openDirectory'] : ['openFile','multiSelections'],
      ...(!folder && {filters:[{name:'音频',extensions:localMusic.extensions}]}),
    });
    if (picked.canceled || !picked.filePaths.length) return {cancelled:true};
    return localMusic.importPaths(picked.filePaths, folder);
  });
  handle('localMusic:rescan', () => localMusic.rescan());
  handle('localMusic:remove', ids => localMusic.remove(ids));
  handle('localMusic:resolve', id => localMusic.resolve(id));
}
module.exports = {register};
