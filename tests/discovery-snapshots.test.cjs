const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {mountIpc} = require('../electron/ipc/index.cjs');
const {createCacheAdapters} = require('../electron/services/cacheAdapters.cjs');
const {createDiscoveryStore} = require('../electron/services/novelCache.cjs');
const {StreamProxyServer} = require('../electron/services/streamProxy.cjs');

function temporary(t) {
  const base = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(base, 'interlude-shelves-'));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(dir)), base);
    assert.match(path.basename(dir), /^interlude-shelves-/);
    fs.rmSync(dir, {recursive:true, force:true, maxRetries:3});
  });
  return dir;
}

function runtime(t, dataDir, port) {
  const store = {dataDir};
  const streamProxy = new StreamProxyServer();
  streamProxy.port = port;
  const handlers = new Map();
  const disabled = new Set();
  const modules = {enabled:id => !disabled.has(id)};
  const providers = [require('../electron/ipc/comic.cjs'), require('../electron/ipc/novel.cjs')];
  t.after(mountIpc({handle:(id, fn) => handlers.set(id, fn), removeHandler:id => handlers.delete(id)},
    {store, streamProxy, modules}, providers));
  return {
    caches:createCacheAdapters({store, streamProxy}), disabled,
    peek:id => handlers.get(id + ':peekDiscovery')({}),
    discover:(id, force) => handlers.get(id + ':discover')({}, force),
  };
}

function fixture(url) {
  const page = url.includes('quanben') ?
    '<div class="list2"><img src="/a.png"><h3><a href="/n/a/">书</a></h3></div>' :
    url.includes('xmanhua') ?
    '<div class="mh-item"><img src="/b.png"><div class="title"><a href="/123xm/">画</a></div></div>' :
    '<div class="mh-item"><div class="mh-cover" style="background:url(/c.png?token=private)"></div>' +
    '<div class="title"><a href="/comic/">画二</a></div></div>';
  return new Response(page);
}

test('read-only reader warmup skips the network and directory scans, rebinds covers, and expires at five minutes', async t => {
  const dir = temporary(t);
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const fetch = t.mock.method(globalThis, 'fetch', async url => fixture(url));
  const first = runtime(t, dir, 9000);
  for (const id of ['comic', 'novel']) assert.equal(await first.peek(id), null);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(fetch.mock.callCount(), 0);
  for (const id of ['comic', 'novel']) {
    const live = await first.discover(id);
    assert.equal(live.items.length, id === 'comic' ? 2 : 1);
    assert.equal(live.stale, false);
    assert.ok((await first.caches[id].stats()).diskBytes > 0);
  }
  assert.equal(fetch.mock.callCount(), 3);
  const next = runtime(t, dir, 9100);
  const scan = t.mock.method(fs.promises, 'readdir');
  for (const id of ['comic', 'novel']) {
    const warm = await next.peek(id);
    assert.equal(warm.stale, false);
    assert.equal(warm.items.length, id === 'comic' ? 2 : 1);
    const cover = new URL(warm.items.find(item => item.cover).cover);
    assert.equal(cover.port, '9100');
    assert.equal(cover.searchParams.get('module'), id);
    if (id === 'comic') assert.equal(warm.items.find(row => row.sourceId === 'manhuaren').cover, '');
    const folder = path.join(dir, id === 'comic' ? 'comic-discovery-v1' : 'novel-cache-v1');
    const [name] = fs.readdirSync(folder);
    assert.doesNotMatch(fs.readFileSync(path.join(folder, name), 'utf8'), /127\.0\.0\.1|token=private/);
  }
  now += 300_000;
  for (const id of ['comic', 'novel']) assert.equal((await next.peek(id)).stale, true);
  assert.equal(scan.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 3);
  for (const id of ['comic', 'novel']) {
    assert.equal((await next.discover(id)).stale, true);
    assert.equal((await next.discover(id, true)).stale, false);
    assert.equal((await next.peek(id)).stale, false);
  }
  assert.equal(fetch.mock.callCount(), 6);
});

test('disabled readers never warm up and clearing one shelf cannot affect the other', async t => {
  const dir = temporary(t);
  const app = runtime(t, dir, 9200);
  const fetch = t.mock.method(globalThis, 'fetch', async url => fixture(url));
  for (const id of ['novel','comic']) {
    await app.discover(id);
    app.disabled.add(id);
    assert.throws(() => app.peek(id), /停用/);
    app.disabled.delete(id);
    app.caches[id].setEnabled(false);
    assert.equal(await app.peek(id), null);
    app.caches[id].setEnabled(true);
    assert.ok(await app.peek(id));
  }
  await app.caches.comic.clear();
  assert.equal(await app.peek('comic'), null);
  assert.ok(await app.peek('novel'));
  assert.equal((await app.caches.comic.stats()).diskBytes, 0);
  const root = path.join(dir, 'novel-cache-v1');
  const file = path.join(root, fs.readdirSync(root)[0]);
  const record = JSON.parse(fs.readFileSync(file));
  record.value.items[0].cover = 'http://127.0.0.1:9200/private';
  fs.writeFileSync(file, JSON.stringify(record));
  assert.equal(await app.peek('novel'), null);
  assert.equal(fetch.mock.callCount(), 3);
});

test('failed and late refreshes do not replace or restore a cleared discovery snapshot', async t => {
  const dir = temporary(t);
  const options = {folder:'fixture', key:'home', valid:data => data?.items?.length === 1};
  const shelf = createDiscoveryStore(dir, options);
  const item = {items:[{signature:'test'}]};
  await shelf.discovery(() => item, true);
  assert.equal((await shelf.discovery(() => ({items:[]}), true)).cacheState, 'fallback');
  assert.deepEqual(await shelf.peekDiscovery(), {...item, stale:false});
  let release, start;
  const started = new Promise(resolve => { start = resolve; });
  const pending = shelf.discovery(() => new Promise(resolve => { release = resolve; start(); }), true);
  await started;
  assert.deepEqual(await shelf.peekDiscovery(), {...item, stale:false});
  await shelf.clearAll();
  release(item);
  await pending;
  assert.equal(await createDiscoveryStore(dir, options).peekDiscovery(), null);
  shelf.setEnabled(false);
  assert.equal((await shelf.discovery(() => item, true)).cacheState, 'disabled');
  assert.equal((await shelf.stats()).diskBytes, 0);
});

test('consecutive independent saves are ordered with reads, disabling and clearing', async t => {
  const dir = temporary(t);
  const options = {folder:'fixture', key:'home', valid:data => data?.items?.length === 1};
  const shelf = createDiscoveryStore(dir, options);
  const a = {items:[{signature:'a'}]}, b = {items:[{signature:'b'}]};
  const first = shelf.saveDiscovery(a);
  const second = shelf.saveDiscovery(b);
  assert.deepEqual(await shelf.peekDiscovery(), {...b, stale:false});
  assert.deepEqual(await Promise.all([first, second]), [true,true]);
  assert.equal(await shelf.saveDiscovery({items:[]}), false);
  const pending = shelf.saveDiscovery(a);
  shelf.setEnabled(false);
  shelf.setEnabled(true);
  assert.equal(await pending, false);
  assert.deepEqual(await shelf.peekDiscovery(), {...b, stale:false});
  const late = shelf.saveDiscovery(a);
  await shelf.clearAll();
  assert.equal(await late, false);
  assert.equal(await createDiscoveryStore(dir, options).peekDiscovery(), null);
});
