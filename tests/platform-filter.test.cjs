const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createPlatformFilter } = require('../electron/services/platformFilter.cjs');
const { configurePlatformWindows } = require('../electron/services/platformWindows.cjs');

const ad = 'https://cdn.doubleclick.net/banner.js?private=123';
const offer = 'https://s.click.taobao.com/deal';
function fixture() {
  let before, urls;
  const session = { webRequest: { onBeforeRequest(filter, handler) {
    urls = filter.urls;
    before = handler;
  } } };
  const reports = [];
  const sites = [{ id:'首页' }, { id:'b', filter:'off' }];
  const settings = { adBlockEnabled:true, customBlockDomains:[] };
  const filter = createPlatformFilter(session, { getJsonList:() => sites, networkSettings:settings },
    (...args) => reports.push(args));
  function create(id, site = '首页', start = true) {
    const view = Object.assign(new EventEmitter(), {
      id, session, ipc:new EventEmitter(), mainFrame:{}, messages:[], tabs:[],
      getURL:() => 'https://www.example.com/', isDestroyed:() => false,
      send:(channel, value) => view.messages.push([channel, value]),
      hostWebContents:{ isDestroyed:() => false, send:(channel, value) => view.tabs.push([channel, value]) },
      setWindowOpenHandler:fn => { view.open = (url, extra) => fn({ url, ...extra }); },
    });
    configurePlatformWindows(view, filter.attach(view));
    view.receive = (name, data) => view.ipc.emit('platforms:' + name, { senderFrame:view.mainFrame }, data);
    view.start = () => view.receive('filter-init', 's-' + encodeURIComponent(site));
    if (start) view.start();
    return view;
  }
  const request = (id, options) => new Promise(resolve => before({
    webContentsId:id, url:ad, method:'GET', resourceType:'script', ...options,
  }, response => resolve(!!response.cancel)));
  return { create, request, reports, sites, settings, refresh:filter.refresh, urls:() => urls };
}

test('resource filtering is per tab and host, never based on link fragments or media paths', async () => {
  const { create, request, reports, settings, refresh, urls } = fixture();
  const a = create(1);
  create(2, 'b');
  assert.ok(await request(1));
  assert.deepEqual(reports, [['network','https://cdn.doubleclick.net','分栏广告域名']]);
  for (const id of [2, 3, undefined]) assert.equal(await request(id), false);
  for (const resourceType of ['mainFrame','media','xhr','webSocket','other']) {
    assert.equal(await request(1, { resourceType }), false);
  }
  for (const url of ['https://news.example/ads/popup', 'https://notdoubleclick.net/',
    'https://doubleclick.net.example/', 'https://example.org/?ad=doubleclick.net']) {
    assert.equal(await request(1, { url }), false);
  }
  assert.equal(await request(1, { method:'POST' }), false);
  a.getURL = () => 'https://app.doubleclick.net/';
  assert.equal(await request(1), false);
  settings.customBlockDomains = ['AdS.acme.example', '*', 'example.org/ads', ''];
  refresh();
  assert.ok(urls().includes('*://*.ads.acme.example/*'));
  assert.ok(!urls().includes('*://*.*/*'));
  assert.ok(await request(1, { url:'https://x.ads.acme.example/a' }));
  assert.equal(await request(1, { url:'https://ads.acme.example.invalid/a' }), false);
});

test('trusted links are single-use, while sign-in, normal tabs and post forms retain their existing behavior', () => {
  const { create, reports, sites, refresh } = fixture();
  const a = create(4);
  a.open(ad);
  a.open(offer);
  assert.equal(a.tabs.length, 0);
  assert.equal(reports.length, 2);
  assert.equal(a.open('https://passport.example.com/login').action, 'allow');
  assert.equal(a.open('about:blank').action, 'allow');
  assert.equal(a.open(ad, { postBody:{} }).action, 'allow');
  a.open('https://www.bilibili.com/video/abc');
  a.open('https://shop.example.com/item/123');
  assert.equal(a.tabs.length, 2);
  a.ipc.emit('platforms:link', { senderFrame:{} }, new URL(offer).hostname);
  a.open(offer);
  assert.equal(a.tabs.length, 2);
  a.receive('link', new URL(offer).hostname);
  a.open(offer);
  a.open(offer);
  assert.equal(a.tabs.length, 3);
  sites[0].filter = 'basic';
  refresh();
  a.open(offer);
  a.open(ad);
  assert.equal(a.tabs.length, 4);
});

test('settings reach all open tabs for the same bookmark including reloads, and the global switch takes precedence', async () => {
  const { create, request, sites, settings, refresh } = fixture();
  const a = create(6), child = create(7), b = create(8, 'b');
  sites[0].filter = 'basic';
  refresh();
  settings.adBlockEnabled = false;
  refresh();
  assert.equal(await request(7), false);
  settings.adBlockEnabled = true;
  refresh();
  assert.ok(await request(7));
  for (const view of [a, child]) {
    view.start();
    assert.deepEqual(view.messages.map(([,mode]) => mode), ['smart','basic','off','basic','basic']);
  }
  assert.deepEqual(b.messages, [['platforms:filter','off']]);
  a.emit('destroyed');
  assert.equal(await request(6), false);
  assert.equal(await request(7), true);
});

test('speculative ad requests wait for policy, then complete even if the preload never runs', async () => {
  const { create, request } = fixture();
  const a = create(9, '首页', false), b = create(10, 'b', false);
  const pending = [request(9), request(10)];
  a.start();
  b.start();
  assert.deepEqual(await Promise.all(pending), [true, false]);
  const gone = create(11, '首页', false);
  const closed = request(11);
  gone.emit('destroyed');
  assert.equal(await closed, false);
  create(12, '首页', false);
  assert.equal(await request(12), false);
});
