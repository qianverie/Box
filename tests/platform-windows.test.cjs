const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { configurePlatformWindows } = require('../electron/services/platformWindows.cjs');

function guest(session) {
  const view = new EventEmitter();
  view.session = session;
  view.setWindowOpenHandler = handler => { view.open = url => handler({ url }); };
  return view;
}

test('video, live, sign-in, cross-site links and nested windows keep the platform session', () => {
  const view = guest({});
  configurePlatformWindows(view);
  const child = guest(view.session);
  view.emit('did-create-window', { webContents: child });
  for (const target of [view, child]) {
    for (const url of ['https://www.bilibili.com/video/BVexample', 'https://live.bilibili.com/1',
      'https://passport.bilibili.com/login', 'http://example.org/ads/', 'about:blank']) {
      const result = target.open(url);
      assert.equal(result.action, 'allow');
      const options = result.overrideBrowserWindowOptions.webPreferences;
      assert.equal(options.session, view.session);
      assert.equal(options.nodeIntegration, false);
      assert.equal(options.sandbox, true);
    }
  }
});

test('non-web protocols do not open privileged windows', () => {
  const view = guest({});
  configurePlatformWindows(view);
  for (const url of ['file:///test', 'javascript:void(0)', 'data:text/html,test', 'bitbrowser://probe']) {
    assert.equal(view.open(url).action, 'deny');
  }
});

test('platform pages and login windows reject app launches from frames and redirects', () => {
  const page = guest({});
  const login = guest(page.session);
  configurePlatformWindows(page);
  page.emit('did-create-window', {webContents:login});
  for (const target of [page, login]) {
    for (const isMainFrame of [true,false]) {
      for (const url of ['bitbrowser://probe','BITBROWSER:check','other-app://launch','file:///example',
        'https://passport.example.com/login','http://example.com', 'about:blank','about:srcdoc',
        'data:text/html,test','blob:https://example.com/id']) {
        const blocked = /^(?:bitbrowser|other-app|file):/i.test(url);
        let stops = 0;
        const event = {isMainFrame,preventDefault(){ stops++; }};
        target.emit('will-frame-navigate', {...event,url});
        target.emit('will-redirect', event, url);
        assert.equal(stops,blocked?2:0,url);
      }
    }
  }
});

test('video links route to tabs, login stays a separate window', () => {
  const view = guest({});
  const events = [];
  view.id = 42;
  view.hostWebContents = {isDestroyed:()=>false, send:(topic,data)=>events.push({topic,data})};
  configurePlatformWindows(view);
  const url = 'https://www.bilibili.com/video/example';
  view.open(url);
  assert.deepEqual(events,[{topic:'platforms:newTab',data:{guestId:42,url,background:false}}]);
  assert.equal(view.open('https://passport.bilibili.com/login').action,'allow');
});
const { JSDOM } = require('jsdom');
const preload = require('node:fs').readFileSync(require.resolve('../electron/platformTheme.cjs'), 'utf8');

function openPage(t, url, { dark = true, empty = false, mode, markup } = {}) {
  const { window } = new JSDOM(markup ?? '<body data-theme="light"><video></video><img></body>', {
    runScripts:'outside-only', url,
  });
  const { document } = window;
  const ipcRenderer = new EventEmitter();
  window.require = name => { assert.equal(name, 'electron'); return {ipcRenderer}; };
  window.matchMedia = query => {
    assert.equal(query, '(prefers-color-scheme: dark)');
    return {matches: dark};
  };
  window.navigation = new window.EventTarget();
  if (mode) window.process = { argv: ['electron', '--interlude-appearance=' + mode] };
  if (empty) document.documentElement.remove();
  window.eval(preload);
  t.after(() => window.close());
  return {
    document,
    change(value) {
      ipcRenderer.emit('platforms:theme', {}, value);
    },
    appearance(value) {
      ipcRenderer.emit('platforms:appearance', {}, value);
    },
    visit(path) {
      window.history.pushState(null, '', path);
      window.navigation.dispatchEvent(new window.Event('currententrychange'));
    },
  };
}

test('scrollbars follow each bookmark and opt out on original pages, including early navigations', async t => {
  for (const host of ['www.bilibili.com','www.douyin.com','site.invalid']) {
    const {document, appearance, change} = openPage(t, 'https://' + host, {empty:true});
    const root = document.createElement('html');
    document.append(root);
    await Promise.resolve();
    const enabled = () => root.hasAttribute('data-interlude-scrollbars');
    assert.ok(enabled());
    appearance('original');
    change(false);
    assert.equal(enabled(),false);
    for (const mode of ['light','dark','auto']) {
      appearance(mode);
      assert.ok(enabled());
    }
  }
});

test('auto uses native media queries on other sites and lookalike hostnames', t => {
  for (const host of ['www.example.org', 'notdouyin.com', 'bilibili.com.example.org']) {
    const {document, change} = openPage(t, 'https://' + host);
    const before = document.documentElement.outerHTML;
    change(false);
    change(true);
    assert.equal(document.documentElement.outerHTML, before);
    assert.equal(document.documentElement.style.colorScheme, '');
    assert.equal(document.documentElement.className, '');
    assert.equal(document.body.dataset.theme, 'light');
  }
});

test('per-bookmark modes work before parsing and independently of app theme updates', async t => {
  const url = 'https://www.bilibili.com/video/first';
  const first = openPage(t, url, { empty: true, dark: false, mode: 'dark' });
  const second = openPage(t, url, { dark: true, mode: 'light' });
  const root = first.document.createElement('html');
  first.document.append(root);
  await Promise.resolve();
  assert.equal(root.style.colorScheme, 'dark');
  assert.ok(root.classList.contains('bili_dark'));
  assert.equal(second.document.documentElement.style.colorScheme, 'light');
  first.change(true);
  first.change(false);
  first.appearance('bogus');
  first.appearance({ mode: 'light' });
  assert.equal(root.style.colorScheme, 'dark');
  first.appearance('auto');
  assert.equal(root.style.colorScheme, 'light');
  first.change(true);
  assert.equal(root.style.colorScheme, 'dark');
  assert.equal(second.document.documentElement.style.colorScheme, 'light');
});

test('ordinary sites only override existing light/dark attributes and restore their own theme', async t => {
  const { document, change, appearance } = openPage(t, 'https://example.org', {
    dark: false, mode: 'dark',
    markup: '<html data-bs-theme="light" data-theme="sepia" style="color-scheme:light dark!important"><body data-color-mode="auto"><img><video></video></body></html>',
  });
  const root = document.documentElement;
  assert.equal(root.dataset.bsTheme, 'dark');
  assert.equal(root.dataset.theme, 'sepia');
  assert.equal(root.style.colorScheme, 'dark');
  assert.equal(document.body.dataset.colorMode, 'auto');
  document.body.dataset.theme = 'light';
  await Promise.resolve();
  assert.equal(document.body.dataset.theme, 'dark');
  assert.equal(document.querySelector('img[style], video[style], style'), null);
  change(true);
  appearance('light');
  assert.equal(root.dataset.bsTheme, 'light');
  root.dataset.theme = 'ocean';
  root.style.fontSize = '18px';
  appearance('auto');
  assert.equal(root.style.colorScheme, 'light dark');
  assert.equal(root.style.getPropertyPriority('color-scheme'), 'important');
  assert.equal(root.style.fontSize, '18px');
  assert.equal(root.dataset.theme, 'ocean');
  assert.equal(document.body.dataset.theme, 'light');
  appearance('dark');
  document.body.dataset.theme = 'custom';
  appearance('original');
  assert.equal(root.dataset.bsTheme, 'light');
  assert.equal(document.body.dataset.theme, 'custom');
});

test('original keeps the Bilibili gallery and restores site classes without touching layout changes', async t => {
  const { document, appearance, visit, change } = openPage(t, 'https://www.bilibili.com/video/test', {
    mode: 'original', markup: '<html class="bili_dark"><body></body></html>',
  });
  const root = document.documentElement;
  const gallery = () => document.getElementById('interlude-bili-gallery');
  const palette = () => document.getElementById('interlude-bili-palette');
  assert.ok(gallery());
  assert.equal(palette(), null);
  assert.equal(root.hasAttribute('style'), false);
  appearance('dark');
  assert.ok(palette());
  appearance('light');
  assert.ok(!root.classList.contains('bili_dark'));
  root.classList.add('layout');
  appearance('original');
  assert.ok(root.classList.contains('layout'));
  assert.ok(root.classList.contains('bili_dark'));
  assert.equal(root.hasAttribute('style'), false);
  root.classList.remove('bili_dark');
  gallery().remove();
  await Promise.resolve();
  assert.ok(gallery());
  visit('/bangumi/play/ep1');
  change(false);
  change(true);
  assert.equal(palette(), null);
  assert.equal(root.dataset.interludeBili, undefined);
  assert.ok(!root.classList.contains('bili_dark'));
});

test('original removes Douyin overrides and preserves site inline styles and theme changes', async t => {
  const { document, appearance, change } = openPage(t, 'https://www.douyin.com', {
    markup: '<body data-theme="light" style="--color-bg-b0: green; color: red"></body>',
  });
  const body = document.body;
  assert.equal(body.getAttribute('douyin-theme'), 'dark');
  body.style.color = 'blue';
  appearance('original');
  assert.equal(body.dataset.theme, 'light');
  assert.equal(body.hasAttribute('douyin-theme'), false);
  assert.equal(body.style.getPropertyValue('--color-bg-b0'), 'green');
  assert.equal(body.style.color, 'blue');
  assert.equal(body.style.backgroundColor, '');
  assert.equal(document.documentElement.hasAttribute('style'), false);
  body.setAttribute('douyin-theme', 'dark');
  change(false);
  await Promise.resolve();
  assert.equal(body.getAttribute('douyin-theme'), 'dark');
  appearance('auto');
  assert.equal(body.getAttribute('douyin-theme'), 'light');
  appearance('original');
  assert.equal(body.getAttribute('douyin-theme'), 'dark');
});

test('platform theme is set during parsing, even when the site resets it before DOMContentLoaded', async t => {
  const {document} = openPage(t, 'https://www.bilibili.com/', {empty:true});
  const root = document.createElement('html');
  document.append(root);
  await Promise.resolve();
  assert.ok(root.classList.contains('bili_dark'));
  root.className = 'layout';
  root.append(document.createElement('head'), document.createElement('body'));
  await Promise.resolve();
  assert.ok(root.classList.contains('bili_dark'));
  assert.ok(root.classList.contains('layout'));
  const link = document.createElement('link');
  link.href = '/bili-theme/light.css';
  document.head.append(link);
  await Promise.resolve();
  assert.equal(root.dataset.interludeBili, 'dark');
  link.remove();
  await Promise.resolve();
  assert.equal(root.dataset.interludeBili, undefined);
});

test('Douyin synchronizes the root, Semi UI and mounted shell without changing nested media', async t => {
  const {document, change, appearance} = openPage(t, 'https://www.douyin.com/', {
    dark:false,
    markup:'<html dark="true"><body theme-mode="dark"><div id="root"><div id="dark" class="header-ui">' +
      '<video class="isDark"></video><section id="light"></section></div></div></body></html>',
  });
  const root=document.documentElement;
  const body=document.body;
  const shell=body.querySelector('.header-ui');
  const video=shell.querySelector('video');
  function assertMode(mode) {
    assert.equal(root.hasAttribute('dark'),mode==='dark');
    assert.equal(body.getAttribute('theme-mode'),mode);
    assert.equal(shell.id,mode);
    assert.equal(video.className,'isDark');
    assert.equal(video.nextElementSibling.id,'light');
    assert.equal(video.getAttribute('style'),null);
  }
  assertMode('light');
  root.setAttribute('dark','false');
  body.setAttribute('theme-mode','dark');
  shell.id='dark';
  await Promise.resolve();
  assertMode('light');
  change(true);
  assertMode('dark');
  appearance('light');
  change(false);
  change(true);
  assertMode('light');
  appearance('original');
  assertMode('dark');
  assert.equal(root.getAttribute('dark'),'false');
  root.removeAttribute('dark');
  shell.id='light';
  body.setAttribute('theme-mode','light');
  await Promise.resolve();
  assertMode('light');
  appearance('auto');
  assertMode('dark');
  appearance('original');
  assertMode('light');
});

test('Douyin controls late mounts and releases replaced shells on opt-out', async t => {
  const {document,appearance} = openPage(t, 'https://www.douyin.com/', {dark:false});
  const mount = document.createElement('div');
  mount.id = 'root';
  document.body.append(mount);
  await Promise.resolve();
  const old = document.createElement('div');
  old.id='dark';
  mount.append(old);
  await Promise.resolve();
  assert.equal(old.id,'light');
  const next = document.createElement('div');
  next.id='dark';
  old.replaceWith(next);
  await Promise.resolve();
  assert.equal(old.id,'dark');
  assert.equal(next.id,'light');
  next.id='other-route';
  appearance('original');
  assert.equal(next.id,'other-route');
  assert.equal(document.body.hasAttribute('theme-mode'),false);
  assert.equal(document.documentElement.hasAttribute('dark'),false);
});

test('Douyin follows both themes on body creation, replacement and site resets', async t => {
  const {document, change} = openPage(t, 'https://www.douyin.com/', {empty:true});
  const root = document.createElement('html');
  document.append(root);
  await Promise.resolve();
  root.append(document.createElement('body'));
  await Promise.resolve();
  assert.equal(document.body.getAttribute('douyin-theme'), 'dark');
  document.body.setAttribute('douyin-theme', 'light');
  document.body.dataset.theme = 'light';
  await Promise.resolve();
  assert.equal(document.body.dataset.theme, 'dark');
  assert.equal(document.body.getAttribute('douyin-theme'), 'dark');
  document.body.replaceWith(document.createElement('body'));
  await Promise.resolve();
  assert.equal(document.body.style.backgroundColor, 'rgb(16, 17, 20)');
  change(false);
  assert.equal(document.body.getAttribute('douyin-theme'), 'light');
  assert.equal(document.body.style.backgroundColor, 'rgb(247, 248, 250)');
});

test('media stays untouched in light and dark modes, including live pages', t => {
  for (const host of ['www.bilibili.com', 'live.bilibili.com', 'www.douyin.com']) {
    const {document, change} = openPage(t, 'https://' + host, {dark:false});
    for (const dark of [false, true, false]) {
      change(dark);
      if (host.endsWith('bilibili.com')) assert.equal(document.documentElement.classList.contains('bili_dark'), dark);
      else assert.equal(document.body.dataset.theme, dark ? 'dark' : 'light');
      assert.equal(document.querySelectorAll('img[style],video[style]').length, 0);
    }
  }
});

test('Bilibili watch palette follows same-document navigation and theme switches without duplicates', t => {
  const {document, visit, change} = openPage(t, 'https://www.bilibili.com/video/BVexample/');
  const root = document.documentElement;
  const palette = () => document.querySelectorAll('#interlude-bili-palette');
  assert.equal(palette().length, 1);
  assert.match(palette()[0].textContent, /--bg1:#17181a!important/);
  assert.equal(root.dataset.interludeBili, 'dark');
  assert.ok(root.classList.contains('bili_dark'));
  change(false);
  assert.equal(root.dataset.interludeBili, undefined);
  assert.equal(palette().length, 0);
  assert.ok(!root.classList.contains('bili_dark'));
  change(true);
  assert.equal(palette().length, 1);
  visit('/');
  assert.equal(palette().length, 0);
  assert.ok(root.classList.contains('bili_dark'));
  visit('/bangumi/play/ep123');
  visit('/video/BVexample/');
  assert.equal(palette().length, 1);
  assert.equal(document.querySelectorAll('img[style],video[style]').length, 0);
});

test('space, search and feed pages get a palette without a link to light.css', t => {
  for (const host of ['space', 'search', 't', 'live']) {
    const {document, change} = openPage(t, 'https://' + host + '.bilibili.com/2');
    const palette = () => document.querySelectorAll('#interlude-bili-palette');
    assert.equal(palette().length, 1);
    assert.match(palette()[0].textContent, /--text1:#e7e9eb!important/);
    change(false);
    assert.equal(palette().length, 0);
    change(true);
    assert.equal(palette().length, 1);
  }
});

const { platformMenuItems } = require('../electron/services/platformMenu.cjs');

test('page menu uses the originating guest for copy and separates image bytes from URLs', () => {
  const actions = [];
  let closed = false;
  const guest = {
    isDestroyed: () => closed,
    copy: () => actions.push('copy'),
    copyImageAt: (x, y) => actions.push([x,y]),
  };
  const clipboard = {writeText: text => actions.push(text)};
  const menu = platformMenuItems(guest, {
    selectionText:'text', editFlags:{canCopy:true}, x:12, y:30,
    mediaType:'image', hasImageContents:true, srcURL:'https://example.com/a.jpg',
    linkURL:'https://example.com/page',
  }, clipboard);
  assert.deepEqual(menu.map(i => i.label), ['复制', '复制图片', '复制图片地址', '复制链接']);
  assert.deepEqual(actions, []);
  for (const item of menu) item.click();
  closed = true;
  for (const item of menu) item.click();
  assert.deepEqual(actions, ['copy', [12,30], 'https://example.com/a.jpg', 'https://example.com/page']);
});

test('context actions respect protected fields and do not offer unsupported URLs', () => {
  const options = params => platformMenuItems({}, params, {}).map(i => i.label);
  assert.deepEqual(options({selectionText:'secret', isEditable:true,
    editFlags:{canCopy:false,canCut:false,canPaste:true,canSelectAll:true}}), ['粘贴','全选']);
  assert.deepEqual(options({linkURL:'javascript:void(0)', mediaType:'image', srcURL:'data:image/png;base64,'}), []);
  assert.deepEqual(options({pageURL:'https://example.com/'}), ['复制页面地址']);
});

test('a comment gallery stays fitted in both themes, even after a head cleanup', async t => {
  const { document, change } = openPage(t, 'https://www.bilibili.com/video/BVexample/');
  const gallery = () => document.getElementById('interlude-bili-gallery');
  const palette = () => document.getElementById('interlude-bili-palette');
  gallery().remove();
  palette().remove();
  await Promise.resolve();
  assert.ok(palette());
  assert.match(gallery().textContent, /\.pswp--open:not\(\.pswp--zoomed-in\)/);
  change(false);
  await Promise.resolve();
  assert.equal(palette(), null);
  assert.equal(document.querySelectorAll('#interlude-bili-gallery').length, 1);
});

test('mouse-only paste protects the tab just like keyboard editing', () => {
  const events = [];
  const view = {isDestroyed:()=>false, paste:()=>events.push('paste')};
  const menu = platformMenuItems(view, {isEditable:true, editFlags:{canPaste:true}}, {}, () => events.push('protect'));
  menu[0].click();
  assert.deepEqual(events, ['paste','protect']);
});
