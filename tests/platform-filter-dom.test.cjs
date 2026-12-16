const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { JSDOM } = require('jsdom');
const preload = readFileSync(require.resolve('../electron/platformFilter.cjs'), 'utf8');
const site = 'site%2F%E7%BA%A2%E6%9E%9C%3D1';

function open(t, { url = 'https://hongguoduanju.com/', main = true,
  argv = ['electron', '--interlude-site=' + site], initial } = {}) {
  const { window } = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url, runScripts: 'outside-only',
  });
  t.after(() => window.close());
  const { document } = window;
  const sent = [];
  const styles = new Map();
  const actions = [];
  const handlers = new Map();
  const ipcRenderer = new EventEmitter();
  const filter = value => ipcRenderer.emit('platforms:filter', {}, value);
  ipcRenderer.send = (channel, value) => {
    sent.push([channel, value]);
    if (channel === 'platforms:filter-init' && initial) filter(initial);
  };
  const webFrame = {
    insertCSS(css, options) {
      assert.equal(options.cssOrigin, 'author');
      const el = document.createElement('style');
      el.textContent = css;
      document.head.append(el);
      const key = 'style-' + actions.length;
      styles.set(key, el);
      actions.push(['insert', key]);
      return key;
    },
    removeInsertedCSS(key) {
      assert.ok(styles.has(key));
      styles.get(key).remove();
      styles.delete(key);
      actions.push(['remove', key]);
    },
  };
  window.process = { isMainFrame: main, argv };
  window.require = name => {
    assert.equal(name, 'electron');
    return { ipcRenderer, webFrame };
  };
  const add = window.addEventListener.bind(window);
  const remove = window.removeEventListener.bind(window);
  window.addEventListener = (type, listener, options) => {
    if (type === 'click' || type === 'auxclick') {
      assert.ok(options.capture && options.passive);
      handlers.set(type, listener);
    }
    add(type, listener, options);
  };
  window.removeEventListener = (type, listener, options) => {
    if (handlers.get(type) === listener) handlers.delete(type);
    remove(type, listener, options);
  };
  window.eval(preload);
  const hidden = id => window.getComputedStyle(document.getElementById(id)).display === 'none';
  const activate = (target, type = 'click', button = 0, isTrusted = true) => {
    handlers.get(type)?.({ type, button, isTrusted, composedPath: () => [target, target.parentElement, window] });
  };
  return { document, window, filter, hidden, actions, sent, activate, handlers };
}

test('async init preserves the encoded bookmark, defaults to off and only runs for platform top frames', t => {
  const page = open(t);
  assert.deepEqual(page.sent, [['platforms:filter-init', site]]);
  assert.deepEqual(page.actions, []);
  assert.equal(page.handlers.size, 0);
  for (const opts of [{ main: false }, { url: 'about:blank' }, { url: 'file:///test' },
    { argv: [] }, { argv: ['--interlude-site='] }]) {
    const other = open(t, opts);
    other.filter('smart');
    assert.deepEqual(other.sent, []);
    assert.deepEqual(other.actions, []);
    assert.equal(other.handlers.size, 0);
  }
  assert.equal(open(t, { initial: 'smart' }).actions.length, 1);
});

test('smart CSS hides explicit placements including late additions, then removes only its own stylesheet', t => {
  const { document, filter, hidden, actions } = open(t);
  document.body.innerHTML = `
    <div id="product" class="product-ad-card" style="color:green">promotion</div>
    <aside id="goods" data-ad-type="goods"></aside>
    <ins id="ad" class="adsbygoogle"></ins>
    <div id="div-gpt-ad-123"></div>
    <iframe id="google_ads_iframe_slot"></iframe>
    <iframe id="baidu" src="https://pos.baidu.com/a"></iframe>
    <iframe id="safe" src="https://tpc.googlesyndication.com/safeframe/1"></iframe>
    <div id="popup" class="promotion-popup"></div>
  `;
  const original = document.body.innerHTML;
  const ids = ['product', 'goods', 'ad', 'div-gpt-ad-123', 'google_ads_iframe_slot', 'baidu', 'safe', 'popup'];
  filter('basic');
  for (const id of ids) assert.equal(hidden(id), false, id);
  filter('smart');
  filter('smart');
  filter('unsupported');
  for (const id of ids) assert.equal(hidden(id), true, id);
  assert.equal(document.body.innerHTML, original);
  document.body.insertAdjacentHTML('beforeend', '<div class="ad-popup" id="late"></div>');
  assert.equal(hidden('late'), true);
  filter('basic');
  for (const id of [...ids, 'late']) assert.equal(hidden(id), false, id);
  filter('smart');
  assert.equal(hidden('late'), true);
  filter('off');
  assert.equal(hidden('late'), false);
  assert.deepEqual(actions, [['insert', 'style-0'], ['remove', 'style-0'], ['insert', 'style-2'], ['remove', 'style-2']]);
});

test('normal content, players, episode selection, account flows and download links stay available', t => {
  const { document, hidden } = open(t, { initial: 'smart' });
  document.body.innerHTML = `
    <div id="catalog" class="product-card">商品</div>
    <aside id="shop" class="goods-popup">商品详情</aside>
    <div id="episodes" class="pc-page-cover-VU5nAs">选集</div>
    <div id="player" class="promotion-popup"><video></video></div>
    <div id="embedded" class="ad-popup"><iframe src="https://example.org/player"></iframe></div>
    <div id="login" class="promo-popup"><form><input></form></div>
    <div id="qr" class="ad-modal"><img alt="登录二维码"></div>
    <div id="payment" role="dialog" class="modal">购买</div>
    <dialog id="native" open class="ad-popup">对话框</dialog>
    <a id="download" class="pc-guide-desc-l8TLuQ" href="/download.apk">下载</a>
    <iframe id="other" src="https://pos.baidu.com.example.org/"></iframe>
  `;
  for (const el of document.body.children) assert.equal(hidden(el.id), false, el.id);
});

test('Hongguo only hides a dedicated guide overlay with a download link on its own site', t => {
  for (const host of ['hongguoduanju.com', 'www.hongguoduanju.com', 'hongguoduanju.com.example.org']) {
    const { document, hidden, filter } = open(t, { url: 'https://' + host, initial: 'smart' });
    document.body.innerHTML = `
      <div id="promo" class="extra pc-guide-popup-ab"><a class="pc-guide-desc-l8TLuQ">下载</a></div>
      <div id="plain" class="pc-guide-modal-ab"><button>选集</button></div>
      <div id="nav"><a class="pc-guide-desc-l8TLuQ">下载</a></div>
      <div id="sign" class="pc-guide-mask-ab"><a class="pc-guide-desc-l8TLuQ">下载</a><canvas></canvas></div>
    `;
    assert.equal(hidden('promo'), !host.endsWith('example.org'), host);
    for (const id of ['plain', 'nav', 'sign']) assert.equal(hidden(id), false, id);
    filter('off');
    assert.equal(hidden('promo'), false);
  }
});

test('only trusted primary and middle clicks on external web links report a hostname', t => {
  const { document, filter, sent, activate, handlers, window } = open(t);
  document.body.innerHTML = '<a id="anchor" href="https://shop.example:8443/p?id=private#token"><span></span></a>';
  const link = document.getElementById('anchor');
  const child = link.firstChild;
  activate(child);
  filter('basic');
  activate(child, 'click', 0, false);
  activate(child, 'auxclick', 2);
  activate(document.createElement('button'));
  const synthetic = new window.MouseEvent('click', { bubbles: true, cancelable: true });
  assert.ok(child.dispatchEvent(synthetic));
  assert.equal(synthetic.defaultPrevented, false);
  assert.equal(sent.length, 1);
  activate(child);
  filter('smart');
  activate(link, 'auxclick', 1);
  for (const href of ['/local', 'http://hongguoduanju.com:8080/path', 'javascript:void(0)', 'mailto:me@shop.example']) {
    link.href = href;
    activate(link);
  }
  link.removeAttribute('href');
  activate(link);
  filter('off');
  assert.equal(handlers.size, 0);
  assert.deepEqual(sent.slice(1), [['platforms:link', 'shop.example'], ['platforms:link', 'shop.example']]);
});
