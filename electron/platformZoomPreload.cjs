const { ipcRenderer } = require('electron');

if (process.isMainFrame) {
  // A tab keeps one offset in its owning renderer. Never persist browsing data
  // or copy DOM/form contents. Sign-in windows receive no viewport message.
  ipcRenderer.once('platforms:viewport', (_event, saved) => {
    let recovering = false, timer;
    const report = () => {
      if (recovering || timer) return;
      timer = setTimeout(() => {
        timer = null;
        ipcRenderer.sendToHost('platforms:scroll', location.href, Math.max(0, Math.round(window.scrollY)));
      }, 100);
    };
    window.addEventListener('scroll', report, {passive:true});
    if (!saved?.top || saved.url !== location.href) return;
    recovering = true;
    const events = new AbortController();
    const observer = new ResizeObserver(tryRestore);
    const timeout = setTimeout(stop, 6500);
    function stop() {
      recovering = false;
      events.abort();
      clearTimeout(timeout);
      observer.disconnect();
    }
    function tryRestore() {
      if (location.href !== saved.url) return stop();
      if (document.scrollingElement?.scrollHeight >= saved.top + innerHeight - 1) {
        stop();
        window.scrollTo({ top:saved.top, behavior:'instant' });
      }
    }
    for (const name of ['wheel','pointerdown','keydown','touchstart','pagehide']) {
      window.addEventListener(name, stop, {passive:true, capture:true, signal:events.signal});
    }
    observer.observe(document.documentElement);
    if (document.body) observer.observe(document.body);
    tryRestore();
  });

  // Bubble last so that maps and image viewers can consume the wheel first.
  window.addEventListener('wheel', event => {
    if (!event.isTrusted || !event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
    if (!event.deltaY || !event.cancelable || event.defaultPrevented) return;
    event.preventDefault();
    ipcRenderer.send('platforms:wheelZoom', event.deltaY < 0 ? 'in' : 'out');
  }, { passive: false });
}
