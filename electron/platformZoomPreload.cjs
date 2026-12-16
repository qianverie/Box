const { ipcRenderer } = require('electron');

if (process.isMainFrame) {
  // Bubble last so that maps and image viewers can consume the wheel first.
  window.addEventListener('wheel', event => {
    if (!event.isTrusted || !event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
    if (!event.deltaY || !event.cancelable || event.defaultPrevented) return;
    event.preventDefault();
    ipcRenderer.send('platforms:wheelZoom', event.deltaY < 0 ? 'in' : 'out');
  }, { passive: false });
}
