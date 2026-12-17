const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppStore } = require('../electron/services/store.cjs');
const { DownloadManager } = require('../electron/services/downloader.cjs');
const { parseLegadoBookSources } = require('../electron/services/novelEngine.cjs');

function fixture(t) {
  const parent = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(parent, 'interlude-reading-'));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(dir)), parent);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const store = new AppStore(dir);
  store.updateSettings({ downloadDir: path.join(dir, 'out') });
  return store;
}

function routes(type, store, downloadManager) {
  const handlers = {};
  require('../electron/ipc/' + type + '.cjs').register((name, fn) => {
    handlers[name] = fn;
  }, { store, downloadManager });
  return handlers;
}

function rule(bookSourceUrl, bookSourceName) {
  return { bookSourceUrl, bookSourceName, searchUrl: '/search?q={{key}}', ruleContent: { content: '#body@text' } };
}

test('Legado IDs survive separate imports, reordering and repeated addresses within a batch', t => {
  const api = routes('novel', fixture(t));
  const load = data => api['novel:importLegado'](JSON.stringify(data));
  const a = rule('https://a.invalid', 'A');
  const b = rule('https://b.invalid', 'B');
  const c = rule('https://b.invalid/list', 'C');
  const d = rule('https://b.invalid/list?q=2', 'D');
  const ids = parseLegadoBookSources([a, b, c, d]).map(s => s.id);
  assert.equal(new Set(ids).size, 4);
  assert.deepEqual(parseLegadoBookSources([d, c, b, a]).map(s => s.id), [...ids].reverse());
  load(a);
  load(b);
  const result = load([d, c, b, a, rule(' HTTPS://A.INVALID:443/ ', 'A2')]);
  assert.equal(result.importedCount, 4);
  const sources = result.sources.filter(s => s.mode === 'legado');
  assert.equal(sources.length, 4);
  assert.deepEqual(ids.map(id => sources.find(s => s.id === id).name), ['A2', 'B', 'C', 'D']);
  assert.ok(result.sources.some(s => s.id === 'quanben'));
  assert.throws(() => load([null, rule('  ', 'bad')]), /有效 Legado/);
  assert.deepEqual(api['novel:sourcesList'](), result.sources);
});

test('a rule update preserves legacy source IDs, settings, shelf and history while revalidating cached text', async t => {
  const store = fixture(t);
  const api = routes('novel', store);
  const sourceId = 'legado-6874747073-0';
  const detailUrl = 'https://books.invalid/work';
  const original = rule('https://books.invalid/', 'Original');
  const old = { ...parseLegadoBookSources(original)[0], id: sourceId, priority: 7, enabled: false };
  const second = { ...old, id: 'legado-6874747073-3' };
  api['novel:sourcesSave']([old, second]);
  const item = { key: 'novel::' + sourceId + '::' + detailUrl, sourceId, detailUrl, mediaType: 'novel', title: '示例' };
  const favorites = store.upsertFavorite(item);
  const history = store.upsertHistory({ ...item, chapterIndex: 1, scrollRatio: 0.6 });
  const chapter = { name: '章一', url: detailUrl + '/1' };
  const read = { sourceId, chapter, bookUrl: detailUrl };
  const fetch = t.mock.method(global, 'fetch', async () => new Response('<p id="body">甲</p><p id="new">乙</p>'));
  assert.equal((await api['novel:chapterContent'](read)).text, '甲');
  api['novel:importLegado'](rule('https://other.invalid', 'Other'));
  const updated = { ...rule('https://BOOKS.invalid', 'Updated'), ruleContent: { content: '#new@text' } };
  const { sources } = api['novel:importLegado']([updated]);
  const legado = sources.filter(s => s.mode === 'legado');
  assert.equal(legado.length, 3);
  for (const id of [sourceId, second.id]) {
    const src = legado.find(s => s.id === id);
    assert.equal(src.name, 'Updated');
    assert.equal(src.enabled, false);
    assert.equal(src.priority, 7);
  }
  assert.deepEqual(store.getFavorites(), favorites);
  assert.deepEqual(store.getHistory(), history);
  const reopened = routes('novel', store);
  assert.equal((await reopened['novel:chapterContent'](read)).text, '乙');
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal((await reopened['novel:chapterContent'](read)).cacheState, 'local');
  const next = { name: '章二', url: detailUrl + '/2' };
  assert.equal((await reopened['novel:chapterContent']({ ...read, chapter: next })).text, '乙');
});

const chapter = { name: '第一话', url: 'https://comic.invalid/m1/' };
const query = { sourceId: 'xmanhua', chapter };
const imageUrl = number => 'https://images.invalid/' + number + '.jpg';

// Exercise production HTML parsing, batch decoding and IPC without contacting any hosts.
function comicFixture(t, count, batch) {
  const pages = [], images = [];
  t.mock.method(global, 'fetch', async url => {
    const target = new URL(url);
    if (target.hostname === 'comic.invalid') {
      const cid = target.pathname.split('/')[1].slice(1);
      return new Response('XMANHUA_CID=' + cid + ';XMANHUA_IMAGE_COUNT=' + count + ';');
    }
    if (target.pathname.endsWith('/chapterimage.ashx')) {
      const page = Number(target.searchParams.get('page'));
      pages.push(page);
      const data = batch(page, target.searchParams.get('cid'));
      if (typeof data === 'string') return new Response(data);
      const code = 'var d=' + JSON.stringify(data.map(imageUrl)) + ';';
      return new Response('eval(' + JSON.stringify(code) + ');');
    }
    images.push(url);
    return new Response(Buffer.from([0xff, 0xd8, 0xff, 0xd9]), { headers: { 'content-type': 'image/jpeg' } });
  });
  return { pages, images };
}

test('empty, undecodable or duplicate batches never produce a readable partial chapter', async t => {
  const api = routes('comic', fixture(t));
  let second;
  const requests = comicFixture(t, 20, page => page === 1 ? [1, 2] : second);
  for (const batch of [[], 'eval(broken', [1, 2]]) {
    second = batch;
    const response = await api['comic:pages'](query);
    assert.equal(response.ok, false);
    assert.deepEqual(response.pages, []);
    assert.deepEqual(response.rawUrls, []);
    assert.match(response.errorReason, /2 \/ 20 页.*重试/);
  }
  assert.deepEqual(requests.pages, [1, 3, 1, 3, 1, 3]);
});

test('XManhua requires valid metadata but accepts a single page, other sources need no declared count', async t => {
  const api = routes('comic', fixture(t));
  let count = 0;
  t.mock.method(global, 'fetch', async url => {
    if (url === chapter.url) return new Response('XMANHUA_CID=1;XMANHUA_IMAGE_COUNT="' + count + '";');
    if (url.endsWith('/custom')) return new Response('<img src="/image.jpg">');
    return new Response('eval(\'var d=["https://images.invalid/1.jpg"];\');');
  });
  assert.equal((await api['comic:pages'](query)).ok, false);
  count = 1;
  const single = await api['comic:pages'](query);
  assert.equal(single.ok, true);
  assert.deepEqual(single.rawUrls, [imageUrl(1)]);
  api['comic:sourcesSave']([{ id: 'other', mode: 'custom', baseURL: 'https://comic.invalid' }]);
  const other = await api['comic:pages']({ sourceId: 'other', chapter: { url: 'https://comic.invalid/custom' } });
  assert.equal(other.ok, true);
  assert.deepEqual(other.rawUrls, ['https://comic.invalid/image.jpg']);
});

test('the declared page count survives the old 250-page ceiling and overlapping final batches', async t => {
  const api = routes('comic', fixture(t));
  let complete = false;
  const requests = comicFixture(t, 251, page => page === 1
    ? Array.from({ length: 250 }, (_, i) => i + 1) : complete ? [250, 251] : []);
  assert.match((await api['comic:pages'](query)).errorReason, /250 \/ 251/);
  complete = true;
  const result = await api['comic:pages'](query);
  assert.equal(result.ok, true);
  assert.equal(result.pages.length, 251);
  assert.equal(result.pages.at(-1).url, imageUrl(251));
  assert.deepEqual(requests.pages, [1, 251, 1, 251]);
});

test('incomplete downloads fail before fetching images or writing files, retry creates a complete CBZ', async t => {
  const store = fixture(t);
  t.mock.method(require('node:child_process'), 'execSync', () => '');
  const manager = new DownloadManager(store, null, {});
  const api = routes('comic', store, manager);
  let complete = false;
  const requests = comicFixture(t, 3, page => page === 1 ? [1, 2] : complete ? [2, 3] : []);
  async function download(format) {
    const task = await api['downloads:comicChapter']({ ...query, comicTitle: '示例', format });
    await Promise.all([...manager.pending]);
    return task;
  }
  for (const format of ['cbz', 'folder']) {
    const task = await download(format);
    assert.equal(task.status, 'failed');
    assert.match(task.error, /2 \/ 3 页.*重试/);
    assert.equal(task.filePath, '');
  }
  assert.deepEqual(requests.images, []);
  assert.deepEqual(fs.readdirSync(path.join(store.getSettings().downloadDir, 'Comics')), []);
  complete = true;
  const retry = await download('cbz');
  assert.equal(retry.status, 'completed');
  assert.deepEqual(requests.images, [1, 2, 3].map(imageUrl));
  const archive = fs.readFileSync(retry.filePath);
  assert.equal(archive.readUInt16LE(archive.length - 12), 3);
  for (const name of ['0001.jpg', '0002.jpg', '0003.jpg']) assert.ok(archive.includes(name));
});

test('the reader holds position on missing pages, retries in place and ignores incomplete prefetches', async t => {
  const { JSDOM } = require('jsdom');
  const { window } = new JSDOM('<main></main>');
  const { document } = window;
  const globals = { window, document, Image: window.Image, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = Object.getOwnPropertyDescriptors(global);
  Object.assign(global, globals);
  t.after(() => {
    window.close();
    for (const key of Object.keys(globals)) {
      if (previous[key]) Object.defineProperty(global, key, previous[key]);
      else delete global[key];
    }
  });

  // Mount the actual reader with its normal IPC page loader. The application shell
  // and unrelated navigation controls aren't needed for this interaction.
  const React = require('react');
  const { act } = React;
  const { createRoot } = require('react-dom/client');
  const source = fs.readFileSync(require.resolve('../src/components/ComicReader.jsx'), 'utf8');
  const { code } = require('esbuild').transformSync(source, { loader: 'jsx', format: 'cjs' });
  const mod = { exports: {} };
  const stubs = {
    '../core/useWorkspace': { useHandoff: () => null },
    '../core/readingWorks.mjs': await import('../src/core/readingWorks.mjs'),
    './CrossMediaBar.jsx': () => null,
    './ChapterTickRail.jsx': () => null,
    './ReaderPanel.jsx': (() => {
      const module = {exports:{}};
      const jsx = fs.readFileSync(require.resolve('../src/components/ReaderPanel.jsx'),'utf8');
      new Function('require','module',require('esbuild').transformSync(jsx,{loader:'jsx',format:'cjs'}).code)(require,module);
      return module.exports;
    })(),
  };
  new Function('require', 'module', code)(id => stubs[id] || require(id), mod);
  const api = routes('comic', fixture(t));
  const complete = new Set();
  const requests = comicFixture(t, 3, (page, cid) => page === 1 ? [1, 2] : complete.has(cid) ? [3] : []);
  const next = { name: '第二话', url: 'https://comic.invalid/m2/' };
  window.animeBox = { comic: {
    details: async () => ({ chapters: [chapter, next] }),
    pages: (sourceId, chapter) => api['comic:pages']({ sourceId, chapter }),
  } };
  const history = [];
  const root = createRoot(document.querySelector('main'));
  const button = name => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === name);
  try {
    await act(async () => root.render(React.createElement(mod.exports.default, {
      comicItem: { sourceId: 'xmanhua', title: '示例', detailUrl: 'https://comic.invalid/' },
      settings: { comicReadMode: 'page' }, favorites: [],
      initialContext: { chapterIndex: 0, pageIndex: 1 },
      onSaveHistory: row => history.push(row),
    })));
    assert.match(document.querySelector('[role=alert]').textContent, /2 \/ 3 页/);
    assert.equal(document.querySelectorAll('img').length, 0);
    assert.equal(button('缓存 CBZ').disabled, true);
    await act(async () => window.dispatchEvent(new window.KeyboardEvent('keydown', { key: ' ' })));
    assert.deepEqual(requests.pages, [1, 3]);
    assert.deepEqual(history, []);
    complete.add('1');
    await act(async () => button('重试本话').click());
    assert.equal(button('缓存 CBZ').disabled, false);
    assert.equal(document.querySelector('img').src, imageUrl(2));
    assert.equal(history.at(-1).pageIndex, 1);
    assert.equal(history.at(-1).duration, 3);
    assert.deepEqual(requests.pages, [1, 3, 1, 3, 1, 3]);
    complete.add('2');
    await act(async () => button('下一话').click());
    assert.equal(history.at(-1).episodeName, next.name);
    assert.equal(history.at(-1).duration, 3);
    assert.equal(document.querySelector('img').src, imageUrl(1));
    assert.equal(requests.pages.length, 8);
  } finally {
    await act(async () => root.unmount());
  }
});
