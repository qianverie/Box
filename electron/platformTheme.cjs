// Bilibili's home page ships .bili_dark. Other entry points can omit its
// stylesheet entirely. Supply neutral colours without filtering media.
const neutral = {
  Wh0:'#17181a', Wh0_s:'#2f3134', Wh0_t:'#17181a',
  Ga0:'#101011', Ga1:'#0a0b0c', Ga2:'#2f3134', Ga3:'#46494d', Ga4:'#5e6267',
  Ga5:'#757a81', Ga6:'#8b9097', Ga7:'#a2a7ae', Ga8:'#b9bdc2', Ga9:'#d0d3d7',
  Ga10:'#e7e9eb', Ga11:'#242628', Ga12:'#202123', Ga13:'#1a1b1d',
  Ga0_s:'#1e2022', Ga0_t:'#1e2022', Ga1_s:'#232527', Ga1_t:'#232527', Ga1_e:'#232527',
  bg1:'#17181a', bg2:'#0a0b0c', bg3:'#232527', bg1_float:'#232527',
  bg2_float:'#2c2f33', bg3_float:'#303236', bg4_float:'#3b3e44',
  text1:'#e7e9eb', text2:'#bdc1c7', text3:'#9499a1', text4:'#72777f',
  line_regular:'#34363b', line_light:'#2e3035', line_bold:'#46484c',
  graph_bg_regular:'#232527', graph_bg_thick:'#34363b', graph_bg_thin:'#202226',
  graph_weak:'#7e838c', graph_icon:'#bdc1c7', graph_icon_secondary:'#9499a1',
};
const tokens = Object.entries(neutral).map(([name, color]) => {
  const rgb = color.slice(1).match(/../g).map(v => parseInt(v,16)).join(',');
  return '--' + name + ':' + color + '!important;--' + name + '_rgb:' + rgb + '!important;';
}).join('\n');

const css = `
html[data-interlude-bili] {
  ${tokens}
  color-scheme: dark;
  background-color: var(--bg1) !important;
  color: var(--text1) !important;
}
html[data-interlude-bili] :is(body,#app,#biliMainHeader,.bili-header__bar,.bili-header .slide-down,
  .video-container-v1,.video-container-v1 .left-container,.video-container-v1 .right-container,
  .video-tool-bar,.video-info-container,.video-desc-container,.video-tag-container,.reply-box,
  .comment-container,.recommend-list-container,.bili-header .bili-header__channel) {
  background-color:var(--bg1) !important;
  color:var(--text1) !important;
  border-color:var(--line_regular) !important;
}
html[data-interlude-bili] :is(.video-title,.video-info-title,.video-desc-container .basic-desc-info,
  .video-page-card-small .title,.bili-header .entry-title,.video-info-container h1,
  .video-pod__header .title,.video-pod__header .pod-description-popover,.video-page-card-small .title a) {
  color:var(--text1) !important;
}
html[data-interlude-bili] :is(.bui-collapse-header,.bili-danmaku-x-dm-wrap,.video-pod,
  .video-pod__header,.video-pod .slide-item:not(.active),.video-sections-content-list,.base-video-sections-v1,
  .bili-header .nav-search-content,.bili-header #nav-searchform) {
  background-color:var(--graph_bg_regular) !important;
  border-color:var(--line_regular) !important;
  color:var(--text1) !important;
}
html[data-interlude-bili] :is(.video-info-detail-list,.video-page-card-small .upname,
  .video-page-card-small .playinfo,.up-info-container .up-description,.video-toolbar-left-main) {
  color:var(--text2) !important;
}
`;


// PhotoSwipe sizes the image against innerHeight, which includes the page's
// horizontal scrollbar. Keep the overlay as tall as that viewport in either
// theme. Leave its own transforms, panning and full-resolution zoom alone.
const galleryCSS = `
html:has(> body > .pswp.pswp--open) {
  overflow: hidden !important;
  scrollbar-gutter: auto !important;
}
body > .pswp.pswp--open:not(.pswp--zoomed-in) .pswp__zoom-wrap > img.pswp__img {
  box-sizing: border-box !important;
  padding: min(12px, 2vmin);
  object-fit: contain !important;
}
`;

// Only undo values we still own. A site can change an unrelated class, set
// inline styles, or change its own preferred theme while an override is active.
const edits = new Map();
function edit(node) {
  if (edits.has(node)) return edits.get(node);
  const changes = new Map();
  const hadStyle = node.hasAttribute('style');
  const hadClass = node.hasAttribute('class');
  const set = (key, value, read, write) => {
    const last = changes.get(key);
    const current = read();
    const owned = last && current === last.written;
    if (current === value || (owned && last.value === value)) return;
    write(value);
    // CSSOM normalizes hex colours to RGB on readback.
    changes.set(key, { read, write, value, before: owned ? last.before : current, written: read() });
  };
  const editor = {
    attribute(name, value) {
      set(name, value, () => node.getAttribute(name),
        v => v === null ? node.removeAttribute(name) : node.setAttribute(name, v));
    },
    toggle(name, value) {
      set('.' + name, value, () => node.classList.contains(name), v => node.classList.toggle(name, v));
    },
    style(name, value) {
      set('style.' + name, value, () => node.style.getPropertyValue(name),
        v => node.style.setProperty(name, v, node.style.getPropertyPriority(name)));
    },
    restore() {
      for (const change of changes.values()) {
        if (change.read() === change.written) change.write(change.before);
      }
      if (!hadStyle && node.getAttribute('style') === '') node.removeAttribute('style');
      if (!hadClass && node.getAttribute('class') === '') node.removeAttribute('class');
      edits.delete(node);
    },
  };
  edits.set(node, editor);
  return editor;
}

function ensureGallery() {
  if (!document.head || document.getElementById('interlude-bili-gallery')) return;
  const gallery = document.createElement('style');
  gallery.id = 'interlude-bili-gallery';
  gallery.textContent = galleryCSS;
  document.head.append(gallery);
}

let palette;
function removePalette() {
  palette?.remove();
  palette = undefined;
}

function syncBiliTheme(root, dark) {
  edit(root).toggle('bili_dark', dark);
  const watchPage = /^\/(video|bangumi|list|cheese|medialist|festival)(\/|$)/.test(location.pathname);
  const lightOnly = document.head?.querySelector('link[href*="/bili-theme/light"]');
  const subsite = /^(space|search|t|dynamic|message|live|bangumi)\.bilibili\.com$/.test(location.hostname);
  if (!dark || (!subsite && !watchPage && !lightOnly)) {
    edit(root).attribute('data-interlude-bili', null);
    removePalette();
    return;
  }
  if (!palette?.isConnected && document.head) {
    palette = document.createElement('style');
    palette.id = 'interlude-bili-palette';
    palette.textContent = css;
    document.head.append(palette);
  }
  edit(root).attribute('data-interlude-bili', 'dark');
}

const themeAttrs = ['data-theme', 'theme', 'arco-theme'];
const douyinAttrs = [...themeAttrs, 'theme-mode', 'douyin-theme'];
const siteAttrs = [...themeAttrs, 'data-bs-theme', 'data-color-scheme', 'data-color-mode'];
function syncSiteTheme(root, theme) {
  // Opt into existing light/dark switches only. Leave branded themes, "auto",
  // app content, media, and the site's storage alone.
  for (const node of [root, document.body].filter(Boolean)) {
    for (const name of siteAttrs) {
      const current = node.getAttribute(name);
      if (current === 'light' || current === 'dark') edit(node).attribute(name, theme);
    }
  }
}

function syncDouyinTheme(root, dark, shell) {
  const theme = dark ? 'dark' : 'light';
  // Douyin declares its palette on both :root[dark] and #root > #dark.
  // dark="false" still matches [dark]. Keep intentional dark player regions
  // inside the shell intact, and let the site own its stored preference.
  edit(root).attribute('dark', dark ? 'true' : null);
  if (shell) edit(shell).attribute('id', theme);
  const canvas = dark ? '#101114' : '#f7f8fa';
  const surface = dark ? '#191a20' : '#ffffff';
  const text = dark ? '#f5f6f8' : '#161823';
  const muted = dark ? '#b1b4be' : '#555866';
  for (const node of [root, document.body].filter(Boolean)) {
    for (const name of themeAttrs) {
      if (node.hasAttribute(name)) edit(node).attribute(name, theme);
    }
    for (const [key, value] of Object.entries({
      '--color-bg-b0': canvas, '--color-bg-b1': surface, '--color-bg-b2': surface,
      '--color-text-t1': text, '--color-text-t2': muted,
      '--color-bg-1': canvas, '--color-bg-2': surface,
      '--color-text-1': text, '--color-text-2': muted,
    })) edit(node).style(key, value);
  }
  const body = document.body;
  if (!body) return;
  edit(body).attribute('theme-mode', theme);
  edit(body).attribute('douyin-theme', theme);
  edit(body).style('background-color', canvas);
  edit(body).style('color', text);
}

// This sandboxed session preload runs before the parser creates <html>.
// Observe only the theme attributes and direct document structure, never the feed.
function followTheme() {
  if (window.top !== window || !/^https?:$/.test(location.protocol)) return;
  const bili = /(^|\.)bilibili\.com$/i.test(location.hostname);
  const douyin = /(^|\.)douyin\.com$/i.test(location.hostname);
  const modes = ['auto', 'dark', 'light', 'original'];
  const prefix = '--interlude-appearance=';
  const initial = typeof process !== 'undefined' && process.argv?.find(arg => arg.startsWith(prefix))?.slice(prefix.length);
  let mode = modes.includes(initial) ? initial : 'auto';
  let appDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  // Chromium already supplies the app's prefers-color-scheme on ordinary
  // sites. CSS color-scheme cannot override a site's own media queries.
  const managed = () => mode !== 'original' && (bili || douyin || mode !== 'auto');
  const douyinMount = () => douyin && managed() ? document.getElementById('root') : null;
  const douyinShell = mount => mount?.querySelector(':scope > :is(#dark, #light)');
  const apply = () => {
    const root = document?.documentElement;
    if (!root) return;
    root.toggleAttribute('data-interlude-scrollbars', mode !== 'original');
    if (bili) ensureGallery();
    if (!managed()) return;
    const dark = mode === 'auto' ? appDark : mode === 'dark';
    const theme = dark ? 'dark' : 'light';
    edit(root).style('color-scheme', theme);
    if (bili) syncBiliTheme(root, dark);
    else if (douyin) syncDouyinTheme(root, dark, douyinShell(douyinMount()));
    else syncSiteTheme(root, theme);
  };
  const attrs = new MutationObserver(apply);
  const links = new MutationObserver(records => {
    if (records.some(r =>
      [...r.addedNodes].some(n => n.nodeName === 'LINK') ||
      [...r.removedNodes].some(n => n.nodeName === 'LINK' ||
        n.id === 'interlude-bili-palette' || n.id === 'interlude-bili-gallery')
    )) apply();
  });
  const bind = () => {
    attrs.disconnect();
    mounts.disconnect();
    links.disconnect();
    // Removing the site's mount can queue one final callback during teardown.
    if (!document) return;
    const root = document.documentElement;
    const mount = douyinMount();
    const shell = douyinShell(mount);
    for (const [node, editor] of edits) {
      if (!managed() || (node !== root && node !== document.body && node !== shell)) editor.restore();
    }
    if (!managed()) removePalette();
    if (!root) return;
    if (managed()) {
      attrs.observe(root, { attributeFilter: bili ? ['class'] : douyin ? [...themeAttrs, 'dark'] : siteAttrs });
      if (!bili && document.body) {
        attrs.observe(document.body, { attributeFilter: douyin ? douyinAttrs : siteAttrs });
      }
      if (douyin && document.body) {
        // React may mount or replace this wrapper after the body exists. Only
        // inspect direct children of the mounting points, never the feed.
        mounts.observe(document.body, {childList:true});
        if (mount) mounts.observe(mount, {childList:true});
        if (shell) attrs.observe(shell, {attributeFilter:['id']});
      }
    }
    if (bili && document.head) links.observe(document.head, { childList:true });
    apply();
  };
  const mounts = new MutationObserver(bind);
  const structure = new MutationObserver(bind);
  const attach = () => {
    structure.disconnect();
    if (document?.documentElement && (bili || managed())) {
      structure.observe(document.documentElement, { childList:true });
    }
    bind();
  };
  const html = new MutationObserver(attach);
  const watch = () => {
    html.disconnect();
    // Auto sites also need the scroll surface once the parser creates <html>.
    if (bili || mode !== 'original') html.observe(document, { childList:true });
    attach();
  };
  watch();
  const { ipcRenderer } = require('electron');
  ipcRenderer.on('platforms:theme', (_event, next) => {
    if (typeof next !== 'boolean' || next === appDark) return;
    appDark = next;
    if (mode === 'auto' && (bili || douyin)) apply();
  });
  // The host owns the bookmark and sends its current setting after every
  // navigation and on edits, including to the bookmark's background tabs.
  ipcRenderer.on('platforms:appearance', (_event, next) => {
    if (!modes.includes(next) || next === mode) return;
    mode = next;
    watch();
  });
  window.navigation?.addEventListener('currententrychange', apply);
  document.addEventListener('DOMContentLoaded', apply, { once:true });
}
followTheme();
