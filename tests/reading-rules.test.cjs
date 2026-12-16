const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppStore } = require('../electron/services/store.cjs');

const pack = (domain, ...sources) => ({ schema: 1, domain, sources });
const legacy = {
  bookSourceName: '小说样本', bookSourceUrl: 'https://old.invalid',
  searchUrl: 'https://old.invalid/find/{{key}}',
  ruleSearch: { bookList: 'article', name: 'a@text', bookUrl: 'a@href' },
  ruleToc: { chapterList: '.before a', chapterName: 'text', chapterUrl: 'href' },
  ruleContent: { content: '#before@text' },
};
const comic = {
  id: 'comic-custom-1', name: '漫画样本', baseURL: 'https://old.invalid', mode: 'custom',
  category: 'comic', searchURL: 'https://old.invalid/search?q=@keyword', referer: 'https://old.invalid/m/',
  searchList: '.old', chapterSelector: '.old a', imageSelector: '.old img', priority: 15, enabled: true,
};
function fixture(t, fetchPage = () => { throw new Error('Unexpected fetch'); }) {
  const parent = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(parent, 'interlude-reading-rules-'));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(dir)), parent);
    fs.rmSync(dir, { force: true, recursive: true });
  });
  const store = new AppStore(dir);
  const fetch = t.mock.method(global, 'fetch', async (url, options) => new Response(fetchPage(url, options)));
  const file = path.join(dir, 'local.json');
  let canceled = false;
  const sender = {};
  const register = () => {
    const api = {};
    const echo = data => data;
    for (const type of ['novel', 'comic']) {
      require('../electron/ipc/' + type + '.cjs').register((channel, fn) => { api[channel] = fn; }, {
        store, getWindow: echo, downloadManager: { enqueueComicChapter: echo, enqueueNovelExport: echo },
        dialog: { showOpenDialog(owner, options) {
          assert.equal(owner, sender);
          assert.deepEqual(options.filters[0].extensions, ['json']);
          return { canceled, filePaths: [file] };
        } },
      });
    }
    return api;
  };
  const api = register();
  const open = (domain, data) => {
    canceled = data === null;
    fs.writeFileSync(file, typeof data === 'string' ? data : '\uFEFF' + JSON.stringify(data));
    return api[domain + ':rulesOpen'](null, sender);
  };
  const novelSources = api['novel:importLegado'](legacy).sources;
  const novel = novelSources.find(s => s.mode === 'legado');
  api['novel:sourcesSave'](novelSources.map(s => ({ ...s, enabled: s.id === novel.id })));
  api['comic:sourcesSave']([...api['comic:sourcesList']().map(s => ({ ...s, enabled: false })), comic]);
  return { store, api, novel, fetch, open, register };
}

test('ordinary Legado re-import revalidates the same cached URL and keeps the previous text until the site recovers', async t => {
  let offline = false;
  const { api, novel, register, fetch } = fixture(t, url => {
    if (offline) throw new DOMException('offline', 'AbortError');
    if (url.endsWith('/book')) return '<div class="before"><a href="/one">第一章</a></div>';
    return '<article id="before">旧正文</article><article id="fixed">修复后的正文</article>';
  });
  const sourceId = novel.id, bookUrl = 'https://old.invalid/book';
  const detail = { sourceId, novelItem: { detailUrl: bookUrl } };
  const [chapter] = (await api['novel:details'](detail)).chapters;
  const read = { sourceId, bookUrl, chapter };
  assert.equal((await api['novel:chapterContent'](read)).text, '旧正文');
  const fixed = { ...legacy, ruleContent: { content: '#fixed@text' } };
  const result = api['novel:importLegado'](JSON.stringify(fixed));
  const updated = result.sources.find(s => s.id === sourceId);
  assert.equal(updated._readingVersion, undefined);
  assert.equal(updated.legado.ruleContent.content, '#fixed@text');
  offline = true;
  const reopened = register();
  assert.equal((await reopened['novel:details'](detail)).cacheState, 'fallback');
  const previous = await reopened['novel:chapterContent'](read);
  assert.equal(previous.cacheState, 'fallback');
  assert.equal(previous.text, '旧正文');
  offline = false;
  assert.equal((await reopened['novel:details'](detail)).cacheState, 'saved');
  const fresh = await reopened['novel:chapterContent'](read);
  assert.equal(fresh.cacheState, 'saved');
  assert.equal(fresh.text, '修复后的正文');
  const count = fetch.mock.callCount();
  reopened['novel:importLegado']([fixed]);
  assert.equal((await reopened['novel:chapterContent'](read)).cacheState, 'local');
  assert.equal(fetch.mock.callCount(), count);
});

test('Legado domain and selector updates keep shelf URLs, revalidate cached text, and remain reversible offline', async t => {
  let offline = false;
  const { api, store, open, novel, register, fetch } = fixture(t, url => {
    if (offline) throw new DOMException('Offline', 'AbortError');
    const page = new URL(url);
    const live = page.hostname === 'new.invalid';
    if (page.pathname === '/find/sample') return '<section><a href="/book">示例</a></section>';
    if (page.pathname === '/book') return '<div class="' + (live ? 'after' : 'before') + '"><a href="/one">第一章</a></div>';
    return live ? '<p id="after">新正文</p>' : '<p id="before">原正文</p>';
  });
  const sourceId = novel.id;
  const detailUrl = 'https://old.invalid/book';
  const novelItem = { sourceId, detailUrl, title: '示例', key: 'novel::' + sourceId + '::' + detailUrl, mediaType: 'novel' };
  const detail = { sourceId, novelItem };
  const shelf = store.upsertFavorite(novelItem);
  const history = store.upsertHistory({ ...novelItem, chapterIndex: 0, scrollRatio: 0.4 });
  const { chapters } = await api['novel:details'](detail);
  const read = { sourceId, bookUrl: detailUrl, chapter: chapters[0] };
  assert.equal((await api['novel:chapterContent'](read)).text, '原正文');
  const preview = await open('novel', pack('novel', {
    id: sourceId, version: '1.9', baseURL: 'https://new.invalid',
    ruleSearch: { bookList: 'section' }, ruleToc: { chapterList: '.after a' }, ruleContent: { content: '#after@text' },
  }));
  assert.deepEqual(preview.changes[0].hosts, ['new.invalid']);
  assert.equal(preview.changes[0].diff.find(d => d.field === 'searchUrl').after, 'https://new.invalid/find/{{key}}');
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(api['novel:sourcesList']().find(s => s.id === sourceId).baseURL, novel.baseURL);
  const changed = api['novel:rulesApply'](preview.token).find(s => s.id === sourceId);
  assert.equal(changed.legado.bookSourceUrl, 'https://new.invalid');
  assert.equal(changed.legado.ruleSearch.name, 'a@text');
  assert.throws(() => api['novel:importLegado'](legacy), /已换域名/);
  offline = true;
  assert.equal((await api['novel:details'](detail)).cacheState, 'fallback');
  assert.equal((await api['novel:chapterContent'](read)).text, '原正文');
  offline = false;
  const [group] = await api['novel:searchAll']({ keyword: 'sample' });
  assert.equal(group.items[0].detailUrl, detailUrl);
  const fresh = await api['novel:details'](detail);
  assert.equal(fresh.cacheState, 'saved');
  assert.deepEqual(fresh.chapters, chapters);
  assert.equal((await api['novel:chapterContent'](read)).text, '新正文');
  assert.equal((await api['novel:chapterContent'](read)).cacheState, 'local');
  assert.equal(api['downloads:novelExport']({ sourceId, chapters }).chapters[0].url, 'https://new.invalid/one');
  assert.deepEqual(store.getFavorites(), shelf);
  assert.deepEqual(store.getHistory(), history);
  const next = register();
  const token = next['novel:rulesStatus']().rollbackToken;
  assert.ok(token);
  next['novel:rulesRollback'](token);
  assert.equal((await next['novel:chapterContent'](read)).text, '原正文');
  assert.equal(next['novel:rulesStatus']().rollbackToken, null);
});

test('custom comic search, directory, page parsing and cache download use the live host and stable identity', async t => {
  const { api, open, fetch } = fixture(t, url => {
    if (url === 'https://m.invalid/find?q=demo') {
      return '<article><span>作品</span><a href="/book"></a><img src="/cover.jpg"></article>';
    }
    if (url === 'https://m.invalid/book') return '<section><a href="/chapter">第一话</a></section>';
    if (url === 'https://m.invalid/chapter') return '<div><img src="/image.jpg"></div>';
    throw Error('Unknown URL');
  });
  const sourceId = comic.id;
  const preview = await open('comic', pack('comic', {
    id: sourceId, version: '1', baseURL: 'https://m.invalid', searchURL: 'https://m.invalid/find?q=@keyword',
    titleSelector: 'span', searchList: 'article', chapterSelector: 'section a', imageSelector: 'div img',
  }));
  assert.equal(fetch.mock.callCount(), 0);
  const updated = api['comic:rulesApply'](preview.token).find(s => s.id === sourceId);
  assert.equal(updated.referer, 'https://m.invalid/m/');
  const [group] = await api['comic:searchAll']({ keyword: 'demo' });
  const comicItem = group.items[0];
  assert.equal(comicItem.title, '作品');
  assert.equal(comicItem.detailUrl, 'https://old.invalid/book');
  const { chapters: [chapter] } = await api['comic:details']({ sourceId, comicItem });
  assert.equal(chapter.url, 'https://old.invalid/chapter');
  const pages = await api['comic:pages']({ sourceId, chapter });
  assert.equal(pages.pages[0].url, 'https://m.invalid/image.jpg');
  assert.equal(fetch.mock.calls.at(-1).arguments[1].headers.Referer, 'https://m.invalid/m/');
  assert.equal(api['downloads:comicChapter']({ sourceId, chapter }).chapter.url, 'https://m.invalid/chapter');
  const list = api['comic:sourcesList']().map(s => s.id === sourceId ? { ...s, priority: 2, enabled: false } : s);
  const other = { ...comic, id: 'untouched' };
  api['comic:sourcesSave']([...list, other]);
  const restored = api['comic:rulesRollback'](api['comic:rulesStatus']().rollbackToken);
  assert.deepEqual(restored.find(s => s.id === sourceId), { ...comic, priority: 2, enabled: false });
  assert.deepEqual(restored.find(s => s.id === other.id), other);
});

test('stale previews, local rule edits, a newer backup and a re-import are protected', async t => {
  const { api, novel, open } = fixture(t);
  const plan = version => open('novel', pack('novel', {
    id: novel.id, version, ruleContent: { content: version === '1.9' ? 'main@text' : 'article@text' },
  }));
  const stale = await plan('1.9');
  api['novel:importLegado']({ ...legacy, bookSourceUrl: 'https://other.invalid' });
  assert.throws(() => api['novel:rulesApply'](stale.token), /重新选择/);
  const first = await plan('1.9');
  api['novel:rulesApply'](first.token);
  const backup = api['novel:rulesStatus']().rollbackToken;
  assert.deepEqual((await plan('1.8')).skipped, [novel.name]);
  const second = await plan('1.10');
  api['novel:rulesApply'](second.token);
  assert.throws(() => api['novel:rulesRollback'](backup), /保留本地修改/);
  const latest = api['novel:rulesStatus']().rollbackToken;
  api['novel:importLegado']({ ...legacy, ruleContent: { content: '#mine@text' } });
  assert.throws(() => api['novel:rulesRollback'](latest), /保留本地修改/);
  assert.equal(api['novel:rulesStatus']().protected, true);
  assert.equal(api['novel:sourcesList']().find(s => s.id === novel.id).legado.ruleContent.content, '#mine@text');
});

test('unsupported engines, unsafe URLs, scripts, preferences and malformed rules never reach storage', async t => {
  const { api, novel, open, fetch } = fixture(t);
  const before = api['novel:sourcesList']();
  const entry = { id: novel.id, version: '1', baseURL: 'https://example.invalid' };
  for (const data of [
    'not JSON', 'x'.repeat(512 * 1024 + 1), pack('comic', entry), pack('novel', entry, entry),
    ...[
      { enabled: true }, { priority: 1 }, { mode: 'custom' }, { version: '-1' }, { id: 'quanben' },
      { id: 'biqugetv', searchUrl: '/q?key={{key}}' }, { id: 'unknown' }, { baseURL: 'http://example.invalid' },
      { baseURL: 'https://user:pass@example.invalid' }, { baseURL: 'https://127.0.0.1' },
      { searchUrl: 'javascript:alert({{key}})' }, { searchUrl: '//localhost/?q=@keyword' },
      { ruleContent: { content: '@js:run()' } }, { ruleContent: { content: 'main@text##.*' } },
      { ruleToc: { chapterList: '[' } }, { ruleSearch: { js: 'eval()' } },
    ].map(patch => pack('novel', { ...entry, ...patch })),
  ]) await assert.rejects(open('novel', data), /规则包无效/);
  for (const id of ['xmanhua', 'manhuaren', 'dm5', 'copymanga']) {
    await assert.rejects(open('comic', pack('comic', { ...entry, id })), /不支持更新/);
  }
  assert.equal(await open('comic', null), null);
  assert.deepEqual(api['novel:sourcesList'](), before);
  assert.equal(api['novel:rulesStatus']().rollbackToken, null);
  assert.equal(fetch.mock.callCount(), 0);
});

test('built-in domain updates use the new host, and failed transactions keep the previous backup', async t => {
  const { api, open, fetch, store } = fixture(t, () => '<div id="list"><dd><a href="/one.html">1</a></dd></div>');
  const entry = { id: 'biqugetv', version: '1', baseURL: 'https://book.invalid' };
  const preview = await open('novel', pack('novel', entry, { ...entry, id: 'linovelib' }));
  assert.equal(preview.changes.length, 2);
  api['novel:rulesApply'](preview.token);
  const first = api['novel:rulesStatus']().rollbackToken;
  const detail = await api['novel:details']({ sourceId: entry.id, novelItem: { detailUrl: 'https://www.biquge.tv/story/' } });
  assert.equal(fetch.mock.calls[0].arguments[0], 'https://book.invalid/story/');
  assert.equal(detail.chapters[0].url, 'https://www.biquge.tv/one.html');
  const update = await open('novel', pack('novel', { ...entry, version: '2', baseURL: 'https://other.invalid' }));
  const write = store._writeJson.bind(store);
  t.mock.method(store, '_writeJson', (file, value) => {
    if (file === store.files.novelSources) throw Error('disk full');
    write(file, value);
  });
  assert.throws(() => api['novel:rulesApply'](update.token), /disk full/);
  assert.equal(api['novel:rulesStatus']().rollbackToken, first);
  assert.equal(api['novel:sourcesList']().find(s => s.id === entry.id).baseURL, entry.baseURL);
});

test('a domain move cannot absorb another Legado import, and fresh rules retain the original ID', async t => {
  const { api, novel, open } = fixture(t);
  const other = { ...legacy, bookSourceUrl: 'https://other.invalid' };
  api['novel:importLegado']([other]);
  const change = (baseURL, version) => open('novel', pack('novel', { id: novel.id, baseURL, version }));
  await assert.rejects(change('https://OTHER.invalid/', '1'), /地址.*冲突/);
  api['novel:rulesApply']((await change('https://live.invalid', '1')).token);
  const update = { ...legacy, bookSourceUrl: 'https://live.invalid', searchUrl: '/new?q={{key}}' };
  const result = api['novel:importLegado']([update, other]);
  assert.equal(result.sources.filter(s => s.mode === 'legado').length, 2);
  assert.equal(result.sources.find(s => s.id === novel.id).legado.searchUrl, update.searchUrl);
  assert.equal(api['novel:rulesStatus']().protected, true);
  api['novel:rulesApply']((await change(legacy.bookSourceUrl, '2')).token);
  assert.doesNotThrow(() => api['novel:importLegado'](legacy));
});

test('rollback cannot reclaim an intermediate domain that now belongs to another Legado source', async t => {
  const { api, novel, open, register } = fixture(t);
  const move = async (baseURL, version) => {
    const preview = await open('novel', pack('novel', { id: novel.id, version, baseURL }));
    api['novel:rulesApply'](preview.token);
  };
  await move('https://b.invalid', '1');
  await move('https://c.invalid', '2');
  const token = api['novel:rulesStatus']().rollbackToken;
  assert.ok(token);
  const other = { ...legacy, bookSourceName: 'B', bookSourceUrl: 'https://B.invalid:443/' };
  const before = api['novel:importLegado'](other).sources;
  const reopened = register();
  assert.equal(reopened['novel:rulesStatus']().rollbackToken, null);
  assert.equal(reopened['novel:rulesStatus']().protected, true);
  assert.throws(() => api['novel:rulesRollback'](token), /保留本地修改/);
  assert.deepEqual(api['novel:sourcesList'](), before);
  const { sources } = reopened['novel:importLegado']({ ...other, bookSourceName: 'newB' });
  assert.equal(sources.filter(s => s.name === 'newB').length, 1);
  assert.equal(sources.find(s => s.id === novel.id).baseURL, 'https://c.invalid');
  assert.equal(sources.find(s => s.id === novel.id).name, novel.name);
  reopened['novel:sourcesSave'](sources.filter(s => s.name !== 'newB'));
  const restored = reopened['novel:rulesRollback'](reopened['novel:rulesStatus']().rollbackToken);
  assert.equal(restored.find(s => s.id === novel.id).baseURL, 'https://b.invalid');
});

test('an already ambiguous Legado address cannot update two unrelated IDs in one import', async t => {
  const { api, novel, open } = fixture(t);
  const baseURL = 'https://b.invalid';
  const preview = await open('novel', pack('novel', { id: novel.id, version: '1', baseURL }));
  const moved = api['novel:rulesApply'](preview.token);
  const other = { ...legacy, bookSourceName: 'B', bookSourceUrl: baseURL + '/' };
  const independent = { ...novel, id: 'independent', baseURL, legado: other, name: other.bookSourceName };
  const before = api['novel:sourcesSave']([...moved, independent]);
  assert.throws(() => api['novel:importLegado']([
    { ...legacy, bookSourceUrl: 'https://new.invalid' }, { ...other, bookSourceName: 'newB' },
  ]), /地址.*冲突/);
  assert.deepEqual(api['novel:sourcesList'](), before);
});

test('a delayed response from a previous rule cannot replace a freshly cached chapter', async t => {
  const { store } = fixture(t);
  const cache = require('../electron/services/novelCache.cjs').createNovelCache(store.dataDir);
  const args = ['source', 'book', { url: 'page', name: 'chapter' }];
  let release, start;
  const ready = new Promise(resolve => { start = resolve; });
  const slow = cache.chapter(...args, () => new Promise(resolve => { release = resolve; start(); }));
  await ready;
  const fresh = () => ({ ok: true, text: '新版' });
  assert.equal((await cache.chapter(...args, fresh, 'revision')).cacheState, 'saved');
  release({ ok: true, text: '旧版' });
  assert.equal((await slow).cacheState, 'unsaved');
  const hit = await cache.chapter(...args, () => { throw Error('offline'); }, 'revision');
  assert.equal(hit.cacheState, 'local');
  assert.equal(hit.text, '新版');
});

test('source panel shows the changed fields before apply and requires explicit rollback confirmation', async t => {
  const { api, open } = fixture(t);
  const { JSDOM } = require('jsdom');
  const { window } = new JSDOM('<main></main>');
  const { document } = window;
  const globals = { window, document, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = Object.getOwnPropertyDescriptors(global);
  Object.assign(global, globals);
  t.after(() => {
    window.close();
    for (const key of Object.keys(globals)) {
      if (previous[key]) Object.defineProperty(global, key, previous[key]);
      else delete global[key];
    }
  });
  const React = require('react');
  const { act } = React;
  const { createRoot } = require('react-dom/client');
  const source = fs.readFileSync(require.resolve('../src/components/ReadingRuleUpdates.jsx'), 'utf8');
  const { code } = require('esbuild').transformSync(source, { loader: 'jsx', format: 'cjs' });
  const mod = { exports: {} };
  new Function('require', 'module', code)(require, mod);
  const entry = { id: comic.id, version: '2', imageSelector: '#live img' };
  let opening;
  window.animeBox = { comic: {
    rulesStatus: async () => api['comic:rulesStatus'](),
    rulesOpen: () => (opening = open('comic', pack('comic', entry))),
    rulesApply: async token => api['comic:rulesApply'](token),
    rulesRollback: async token => api['comic:rulesRollback'](token),
  } };
  const root = createRoot(document.querySelector('main'));
  const button = name => [...document.querySelectorAll('button')].find(b => b.textContent.includes(name));
  const changed = [];
  try {
    await act(async () => root.render(React.createElement(mod.exports.default, {
      domain: 'comic', sources: api['comic:sourcesList'](), onChanged: list => changed.push(list),
    })));
    assert.match(document.body.textContent, /自定义图源/);
    assert.match(document.body.textContent, /comic-custom-1/);
    await act(async () => { button('本地规则包').click(); await opening; });
    assert.match(document.body.textContent, /\.old img → #live img/);
    assert.equal(changed.length, 0);
    await act(async () => button('备份并应用').click());
    assert.equal(changed[0].find(s => s.id === comic.id).imageSelector, entry.imageSelector);
    await act(async () => button('回退上次更新').click());
    assert.equal(changed.length, 1);
    await act(async () => button('确认回退').click());
    assert.equal(changed[1].find(s => s.id === comic.id).imageSelector, comic.imageSelector);
  } finally {
    await act(async () => root.unmount());
  }
});
