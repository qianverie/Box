import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createRegistry } from '../src/core/registry.mjs';
import { configuredRegistry } from '../src/core/modulePolicy.mjs';
import { initialRoute, navigate, searchReducer } from '../src/core/navigation.mjs';

const root = new URL('../src/modules/', import.meta.url);
const manifests = readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()).map(dir => {
  const m = JSON.parse(readFileSync(new URL(dir.name + '/module.json', root), 'utf8'));
  assert.equal(m.id, dir.name);
  assert.ok(existsSync(new URL(dir.name + '/Entry.jsx', root)));
  return m;
});
const loaders = Object.fromEntries(manifests.map(m => [m.id, () => assert.fail('unexpected eager load')]));
const registry = createRegistry(manifests, loaders);
const go = (state, ...args) => navigate(registry, state, ...args);

test('the music library owns the download centre without duplicating the playback shelf', () => {
  const music = registry.list.find(mod => mod.id === 'music');
  assert.deepEqual(music.tabs.map(tab=>tab.id), ['flow','discover','search','library']);
  assert.deepEqual(music.tabs[3].subpages, ['downloads']);
  assert.equal(go(initialRoute,'music','downloads').pages.music,'downloads');
  assert.equal(go(initialRoute, 'music', 'library').pages.music, 'library');
});

test('every searchable module exposes exactly one search tab and opens that page', () => {
  for (const mod of registry.list) {
    assert.equal(mod.tabs.filter(t => t.id === 'search').length, mod.search ? 1 : 0, mod.id);
    if (mod.search) assert.equal(go(initialRoute, mod.id, 'search').pages[mod.id], 'search');
  }
});

test('clearing a query ignores late results and keeps the scope and other modules intact', () => {
  const token = Symbol();
  const before = searchReducer({ comic: { draft:'test' } },
    { type:'start', id:'video', token, query:'样本', scope:'movie' });
  const reset = searchReducer(before, {type:'reset', id:'video'});
  assert.equal(reset.video.draft, '');
  assert.equal(reset.video.query, '');
  assert.equal(reset.video.scope, 'movie');
  assert.equal(reset.video.loading, false);
  assert.equal(reset.comic, before.comic);
  assert.equal(searchReducer(reset, {type:'finish', id:'video', token, results:[1]}), reset);
});

test('module discovery does not execute entries and preserves the default and search adapters', () => {
  assert.equal(registry.preferred.id, 'video');
  assert.equal(registry.searchTarget('welcome').search.provider, 'anime');
  assert.equal(registry.searchTarget('platforms').id, 'video');
  assert.deepEqual(registry.searchTarget('music').search, { provider: 'music', scoped: false });
  for (const mod of registry.list) {
    assert.equal(mod.accepts('sources'), Boolean(mod.sourceLabel));
    for (const tab of mod.tabs) assert.ok(mod.accepts(tab.id));
  }
});

test('invalid manifests cannot silently replace another entry', () => {
  const [m] = manifests;
  assert.throws(() => createRegistry([m,m], loaders));
  assert.throws(() => createRegistry([{...m, tabs: []}], loaders));
  assert.throws(() => createRegistry([m], {}));
  const reduced = createRegistry(manifests.map(x => x === m ? {...x, enabled: false} : x), loaders);
  assert.equal(reduced.get(m.id), undefined);
  assert.equal(navigate(reduced, initialRoute, m.id), initialRoute);
});

test('legacy IPTV preferences and routes open the sites tab', () => {
  const configured = configuredRegistry(registry.list, [], {
    order: [], disabled: [], hidden: [], preferred: 'platforms', landing: { platforms: 'iptv' },
  });
  assert.deepEqual(configured.preferred.tabs, [{ id: 'webview', label: '站点' }]);
  assert.equal(configured.preferred.landing, 'webview');
  assert.equal(navigate(configured, initialRoute, 'platforms', 'iptv').pages.platforms, 'webview');
  const saved = { ...initialRoute, pages: { platforms: 'iptv' } };
  assert.equal(navigate(configured, saved, 'platforms').pages.platforms, 'webview');
});

test('each module keeps its own page, with detail and stage cleared on exit', () => {
  let route = go(initialRoute, 'platforms', 'webview');
  route = go(route, 'video', 'search');
  route = go(route, 'video', null, { item: { title: 'sample' } });
  assert.equal(route.detail.item.title, 'sample');
  route = go(route, 'music', null, {stage: true});
  assert.equal(route.pages.music, 'flow');
  assert.equal(go(route, 'music', 'discover').pages.music, 'discover');
  route = go(route, 'video');
  assert.equal(route.detail, null);
  assert.equal(route.pages.video, 'search');
  assert.equal(go(route, 'platforms').pages.platforms, 'webview');
  assert.equal(go(route, 'comic', 'webview').pages.comic, 'discover');
  assert.equal(go(route, 'missing'), route);
});

test('search state is independent, stale responses and pre-update results are discarded', () => {
  let state = {};
  const send = (id, type, token) => {
    state = searchReducer(state, { id, type, token, query: String(token), scope: 'all', results: [token] });
  };
  send('comic','start',1);
  send('video','start',2);
  send('video','start',3);
  send('video','finish',2);
  assert.equal(state.video.loading, true);
  send('comic','finish',1);
  send('video','finish',3);
  assert.deepEqual(state.video.results,[3]);
  assert.equal(state.comic.query,'1');
  send('video','clear');
  send('video','finish',3);
  assert.deepEqual(state.video.results,[]);
});

test('late audio resolution and rejection cannot replace a newer song', async () => {
  const { resolveLatest } = await import('../src/core/resolveLatest.mjs');
  const request = { current: 0 };
  const results = [];
  const publish = item => results.push(item);
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const a = resolveLatest(request, () => first.promise, publish);
  const b = resolveLatest(request, () => second.promise, publish);
  const track = { ok: true, playUrl: 'current' };
  await resolveLatest(request, () => track, publish);
  first.resolve({ ok: true, playUrl: 'old' });
  second.reject(new Error('late'));
  await Promise.all([a,b]);
  assert.deepEqual(results, [track]);
});
