const { platformZoomItems } = require('./platformZoom.cjs');

// Bind commands to the originating WebContents. A menu role would target
// the focused shell instead of the page inside the webview.
function platformMenuItems(contents, params, clipboard, markInteracted) {
  const { selectionText, isEditable, editFlags = {}, mediaType, hasImageContents,
    x, y, srcURL, linkURL, pageURL } = params;
  const items = [];
  const add = (label, command) => items.push({
    label, click: () => { if (!contents.isDestroyed()) command(); },
  });
  const copyUrl = (label, url) => {
    if (/^https?:\/\//i.test(url)) add(label, () => clipboard.writeText(url));
  };
  if (isEditable && editFlags.canCut) add('剪切', () => { contents.cut(); markInteracted?.(); });
  if (selectionText && editFlags.canCopy) add('复制', () => contents.copy());
  if (isEditable && editFlags.canPaste) add('粘贴', () => { contents.paste(); markInteracted?.(); });
  if (isEditable && editFlags.canSelectAll) add('全选', () => contents.selectAll());
  if (hasImageContents || mediaType === 'canvas') add('复制图片', () => contents.copyImageAt(x, y));
  if (mediaType === 'image') copyUrl('复制图片地址', srcURL);
  copyUrl('复制链接', linkURL);
  if (!items.length && !isEditable) copyUrl('复制页面地址', pageURL);
  return items;
}

function attachPlatformMenu(contents, markInteracted) {
  contents.on('context-menu', (event, params) => {
    const { BrowserWindow, Menu, clipboard } = require('electron');
    const items = platformMenuItems(contents, params, clipboard, markInteracted);
    if (!params.isEditable && !params.selectionText && !params.linkURL && params.mediaType === 'none') {
      items.push({label:'网页缩放', submenu:platformZoomItems(contents)});
    }
    if (!items.length) return;
    const owner = BrowserWindow.fromWebContents(contents.hostWebContents || contents);
    if (!owner || owner.isDestroyed()) return;
    event.preventDefault();
    Menu.buildFromTemplate(items).popup({ window:owner });
  });
}

module.exports = { attachPlatformMenu, platformMenuItems };
