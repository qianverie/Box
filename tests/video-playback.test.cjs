const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const { transformSync } = require('esbuild');
const { JSDOM } = require('jsdom');
const React = require('react');
const { act } = React;
const { createRoot } = require('react-dom/client');
const { checkFavoritesUpdates } = require('../electron/services/updater.cjs');

const item = sourceId => ({
  sourceId, sourceName: '源' + sourceId, detailUrl: 'https://fixture.invalid/' + sourceId, title: '样片',
});
const a = item('A'), b = item('B');
const firstKey = a.sourceId + '::' + a.detailUrl;
const favourite = { ...a, key: firstKey, latestEpisode: '第2集', totalEpisodes: 2, hasNewEpisode: true, updatedAt: 5 };
const context = { roadName: '线路一', episodeName: '第2集', episodeIndex: 1, currentTime: 600 };
const road = (name, ...labels) => ({
  name, episodes: labels.map((label, i) => ({ name: label, url: 'https://fixture.invalid/' + name + '/' + i })),
});
const first = road('线路一', '第1集', '第2集');
const shifted = road('线路二', '第1集', '预告', 'EP02');
const ambiguous = road('重复', '第1集', '第2集', '02');
const renamed = road('改名', '第1集', '第2集预告');
const detail = (...roads) => ({ title: a.title, roads });
const playable = ep => ({ ok: true, playUrl: ep.url + '.mp4', format: 'mp4' });

// Use the real JSX components and IPC library handlers with in-memory state.
// Only replace unrelated navigation/UI, the media device and remote providers.
function compileModule(path, mocks = {}) {
  const file = require.resolve('../src/' + path);
  const { code } = transformSync(fs.readFileSync(file, 'utf8'), { loader: 'jsx', format: 'cjs' });
  const local = createRequire(file);
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, id => mocks[id] || local(id));
  return mod.exports;
}
let PlayerDetailView;
test.before(async () => {
  const VideoPlayer = compileModule('components/VideoPlayer.jsx', { 'hls.js': { isSupported: () => false } });
  PlayerDetailView = compileModule('components/PlayerDetailView.jsx', {
    './SecondsField': compileModule('components/SecondsField.jsx'),
    '../core/useWorkspace': { useHandoff: () => null },
    '../../electron/services/videoGrouping.mjs': await import('../electron/services/videoGrouping.mjs'),
    '../../electron/services/videoEpisodes.mjs': await import('../electron/services/videoEpisodes.mjs'),
    './VideoPlayer.jsx': VideoPlayer,
    './CrossMediaBar.jsx': () => null,
  }).default;
});

const source = id => ({
  id, baseURL: 'https://fixture.invalid/', chapterMode: 'api',
  chapterApiConfig: {
    request: { url: 'https://fixture.invalid/' + id }, format: 'delimited',
    roadNamesPath: '$.road', roadEpisodesPath: '$.episodes',
  },
});
const directory = (...labels) => Response.json({
  road: '线路一',
  episodes: labels.map((label, i) => label + '$https://media.invalid/' + i + '.mp4').join('#'),
});
function library() {
  let favorites = [{ ...favourite }], history = [];
  const store = {
    getSettings: () => ({ autoSelectBestSource: false }),
    getSources: () => [source('A'), source('B')],
    getFavorites: () => favorites, saveFavorites: rows => (favorites = rows),
    getHistory: () => history, upsertHistory: row => (history = [row]),
  };
  const api = {};
  require('../electron/ipc/library.cjs').register((name, fn) => { api[name] = fn; }, { store, filterClean: v => v });
  return { store, api };
}

async function mount(t, options = {}) {
  const dom = new JSDOM('<main></main>');
  const { window } = dom;
  Object.assign(global, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { store, api } = library();
  const calls = [], probes = [], saves = [], details = [];
  const selected = { ...a, ...options.selected };
  const sources = options.sources || (options.single ? [selected] : [selected, options.other || b]);
  const media = window.HTMLMediaElement.prototype;
  media.play = async function () { this.started = true; };
  media.pause = function () { this.started = false; };
  Object.defineProperty(media, 'paused', { get() { return !this.started; } });
  Object.defineProperty(media, 'duration', { get() { return 1200; } });
  window.animeBox = {
    animePrefs: { get: async () => null },
    anime: {
      details: async id => {
        details.push(id);
        return options.details ? options.details(id) : options[id] || detail(first);
      },
      resolveStream: async (id, ep) => {
        calls.push([id, ep.name]);
        return options.resolve ? options.resolve(id, ep) : playable(ep);
      },
      pickBestSource: async payload => {
        probes.push(payload);
        return options.pick?.(payload) || null;
      },
      cancelSniff: async () => {},
    },
  };
  function Stage() {
    const [[animeItem, initialPlayContext], switchTo] = React.useState([
      { ...selected, matchedSources: sources }, options.context === undefined ? context : options.context,
    ]);
    const [favorites, setFavorites] = React.useState(store.getFavorites);
    return React.createElement(PlayerDetailView, {
      key: animeItem.sourceId, animeItem, initialPlayContext, favorites,
      settings: { autoSelectBestSource: !!options.auto, skipIntroSec: options.intro || 0 },
      onSwitchAnimeSource: (target, ctx) => switchTo([target, ctx]),
      onSaveHistory: row => { saves.push(row); return api['history:upsert'](row); },
      onToggleFavorite: (patch, force) => {
        assert.equal(force, true);
        setFavorites(api['favorites:upsert'](patch));
      },
    });
  }
  const root = createRoot(document.querySelector('main'));
  t.after(async () => {
    await act(async () => root.unmount());
    window.close();
    delete global.window;
    delete global.document;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  await act(async () => root.render(React.createElement(Stage)));
  const video = () => document.querySelector('video');
  async function event(type, time) {
    await act(async () => {
      const element = video();
      if (time != null) element.currentTime = time;
      element.dispatchEvent(new window.Event(type));
    });
  }
  async function click(text) {
    const button = [...document.querySelectorAll('button')].find(el => el.textContent.trim() === text);
    assert.ok(button, 'missing button ' + text);
    await act(async () => button.click());
  }
  const selector = () => document.querySelector('select[aria-label="播放方式"]');
  async function choose(index) {
    const control = selector();
    assert.ok(control?.options[index], 'missing choice ' + index);
    await act(async () => {
      control.value = String(index);
      control.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
  }
  return { store, calls, details, probes, saves, click, video, event, selector, choose };
}

test('the seconds control keeps long per-title skips and Space does not toggle playback', async t => {
  const p = await mount(t, { intro: 360 });
  window.animeBox.animePrefs.set = async (_id, patch) => patch;
  await p.click('片头/片尾');
  const minus = document.querySelector('[aria-label="跳过片头减少一秒"]');
  const space = () => new window.KeyboardEvent('keydown', {code:'Space',key:' ',bubbles:true,cancelable:true});
  minus.focus();
  const wasPaused = p.video().paused;
  assert.equal(minus.dispatchEvent(space()), true);
  assert.equal(p.video().paused, wasPaused);
  await act(async () => minus.click());
  assert.equal(document.querySelector('.il-seconds input').valueAsNumber, 359);
  minus.blur();
  assert.equal(document.body.dispatchEvent(space()), false);
  assert.equal(p.video().paused, !wasPaused);
});

test('manual switches match a shifted episode, pause on ambiguity and retain the requested position', async t => {
  const p = await mount(t, { A: detail(first, ambiguous, shifted, renamed), B: detail(shifted) });
  await p.event('loadedmetadata');
  assert.equal(p.video().currentTime, 600);
  await p.event('playing');
  await p.event('timeupdate', 601);
  await p.event('timeupdate', 603);
  const old = p.video();
  await p.choose(1);
  assert.equal(old.paused, true);
  assert.equal(p.video().src, '');
  assert.match(document.body.textContent, /手动选集/);
  await p.choose(3);
  assert.equal(p.calls.length, 1);
  await p.choose(2);
  await p.event('loadedmetadata');
  assert.equal(p.video().currentTime, 603);
  await p.choose(4);
  await p.event('loadedmetadata');
  assert.equal(p.video().currentTime, 603);
  assert.deepEqual(p.calls, [['A', '第2集'], ['A', 'EP02'], ['B', 'EP02']]);
});

test('an uncertain manual source requires a fresh explicit selection', async t => {
  const p = await mount(t, { B: detail(renamed) });
  await p.choose(1);
  assert.deepEqual(p.calls, [['A', '第2集']]);
  await p.click('第2集预告');
  await p.event('loadedmetadata');
  assert.equal(p.video().currentTime, 0);
  assert.deepEqual(p.calls.at(-1), ['B', '第2集预告']);
});

test('same episode number on a different season cannot inherit a playhead', async t => {
  const p = await mount(t, { other: { ...b, title: '样片 第二季' } });
  assert.equal(p.selector(), null);
  assert.deepEqual(p.calls, [['A', '第2集']]);
});

test('a failed original never hands its playhead to another category, release or ambiguous directory', async t => {
  const selected = { ...a, category: 'movie', year: '2024', typeName: '爱情片' };
  const alternate = { ...selected, ...b };
  const sources = [
    selected,
    { ...alternate, category: 'anime' },
    { ...alternate, year: '1996' },
    { ...alternate, typeName: '国产剧' },
    alternate, { ...alternate, detailUrl: b.detailUrl + '/another' },
  ];
  const p = await mount(t, { selected, sources, auto: true, A: detail(), pick: () => ({
    best: { sourceItem: { ...alternate, year: '1996' }, detail: detail(shifted), roadIndex: 0 },
  }) });
  assert.deepEqual(p.details, ['A']);
  assert.deepEqual(p.calls, []);
  assert.deepEqual(p.probes[0].matchedSources.map(row => row.sourceId), ['A']);
  assert.match(document.body.textContent, /暂时无法加载剧集/);
});

test('a matching release keeps both the original tracking key and the playable edition in history', async t => {
  const selected = { ...a, category: 'movie', year: '2024', typeName: '爱情片' };
  const other = { ...b, category: 'movie', year: 2024, typeName: '剧情片' };
  const p = await mount(t, { selected, other, auto: true, A: detail(), B: detail(shifted) });
  assert.deepEqual(p.calls, [['B', 'EP02']]);
  await p.event('loadedmetadata');
  await p.event('playing');
  await p.event('timeupdate', 604);
  assert.equal(p.saves[0].trackingKey, firstKey);
  assert.equal(p.saves[0].key, 'B::' + b.detailUrl);
  assert.equal(p.saves[0].year, '2024');
  assert.equal(p.saves[0].typeName, '剧情片');
});

test('duplicate labels at the original index cannot auto-resume from history', async t => {
  const p = await mount(t, { A: detail(ambiguous) });
  assert.equal(p.calls.length, 0);
  assert.match(document.body.textContent, /手动选集/);
  await p.click('第2集');
  await p.event('loadedmetadata');
  assert.equal(p.video().currentTime, 0);
  await p.event('playing');
  await p.event('timeupdate', 7);
  await p.choose(1);
  assert.deepEqual(p.calls, [['A', '第2集']]);
  assert.match(document.body.textContent, /手动选集/);
});

test('a previous resolver cannot restart playback after the new road failed identity checks', async t => {
  let finish;
  const p = await mount(t, { A: detail(first, renamed), resolve: () => new Promise(resolve => { finish = resolve; }) });
  await p.choose(1);
  await act(async () => finish(playable(first.episodes[1])));
  assert.equal(p.video().src, '');
  assert.match(document.body.textContent, /手动选集/);
  assert.equal(p.store.getFavorites()[0].hasNewEpisode, true);
});

test('a real stream failure uses the latest unthrottled position on the matching alternate road', async t => {
  const p = await mount(t, { A: detail(first, shifted), auto: true });
  await p.event('loadedmetadata');
  await p.event('playing');
  await p.event('timeupdate', 601);
  await p.event('timeupdate', 603);
  await p.event('error');
  assert.deepEqual(p.calls, [['A', '第2集'], ['A', 'EP02']]);
  await p.event('loadedmetadata');
  assert.equal(p.video().currentTime, 603);
});

test('automatic fallback skips changed and duplicate labels on roads, then resumes on another source', async t => {
  const p = await mount(t, { A: detail(first, renamed, ambiguous, shifted), B: detail(shifted),
    auto: true, resolve: (id, ep) => id === 'A' ? { ok: false } : playable(ep) });
  assert.deepEqual(p.calls, [['A', '第2集'], ['A', 'EP02'], ['B', 'EP02']]);
  await p.event('loadedmetadata');
  assert.equal(p.video().currentTime, 600);
  assert.equal(p.store.getFavorites()[0].hasNewEpisode, true);
  await p.event('playing');
  await p.event('timeupdate', 601);
  assert.deepEqual(p.store.getFavorites(), [{ ...favourite, hasNewEpisode: false }]);
  assert.equal(p.saves[0].episodeIndex, 2);
});

test('a failed stream, metadata seek, pause and unplayed end never save history or dismiss an update', async t => {
  let fail = true;
  const p = await mount(t, { resolve: (_, ep) => fail ? { ok: false } : playable(ep) });
  assert.equal(p.store.getFavorites()[0].hasNewEpisode, true);
  fail = false;
  await p.click('重试');
  await p.event('loadedmetadata');
  await p.event('timeupdate', 600);
  await p.event('playing');
  await p.event('seeking');
  await p.event('timeupdate', 700);
  await p.event('seeked');
  await p.event('timeupdate', 700);
  await p.event('pause');
  await p.event('ended');
  await p.event('error');
  assert.deepEqual(p.saves, []);
  assert.equal(p.store.getFavorites()[0].hasNewEpisode, true);
});

test('an intro skip alone is not progress and playing an earlier episode leaves the reminder intact', async t => {
  const p = await mount(t, { context: null, intro: 80 });
  await p.event('loadedmetadata');
  assert.equal(p.video().currentTime, 80);
  await p.event('timeupdate');
  assert.deepEqual(p.saves, []);
  await p.event('playing');
  await p.event('timeupdate', 81);
  assert.equal(p.store.getFavorites()[0].hasNewEpisode, true);
  await p.click('第2集');
  await p.event('loadedmetadata');
  await p.event('playing');
  await p.event('timeupdate', 81);
  assert.deepEqual(p.saves.map(row => row.episodeName), ['第1集', '第2集']);
  assert.equal(p.store.getFavorites()[0].hasNewEpisode, false);
});

test('automatic selection preserves identity even if a result carries a stale index', async t => {
  const p = await mount(t, { auto: true, context: { ...context, roadName: undefined },
    pick: () => ({ best: { sourceItem: b, detail: detail(shifted), roadIndex: 0, episodeIndex: 1 }, allSources: [a, b] }) });
  assert.equal(p.probes[0].episodeName, '第2集');
  await p.event('loadedmetadata');
  assert.equal(p.video().currentTime, 600);
  assert.equal(p.probes.length, 1);
  assert.deepEqual(p.calls, [['B', 'EP02']]);
  assert.deepEqual(p.details, []);
  assert.equal(p.selector(), null);
  assert.doesNotMatch(document.body.textContent, /源A|源B|自动优选|线路|验证|原站|嗅探/);
});

test('a delayed fallback cannot overwrite a later manual selection', async t => {
  let finish;
  const p = await mount(t, { auto: true, single: true,
    resolve: (_, ep) => ep.name === '第2集' ? { ok: false } : playable(ep),
    pick: () => new Promise(resolve => { finish = resolve; }) });
  assert.equal(p.probes[0].discover, true);
  await p.click('第1集');
  await act(async () => finish({ best: { sourceItem: b, detail: detail(shifted), roadIndex: 0 } }));
  assert.deepEqual(p.calls, [['A', '第2集'], ['A', '第1集']]);
});

for (const [kind, broken] of [
  ['blocked', () => ({ blocked: true, reason: '源A 需要验证' })],
  ['empty', () => detail(road('空'))],
  ['rejected', () => { throw Error('源A 请求超时'); }],
]) {
  test('a ' + kind + ' directory resumes the same episode using existing matches', async t => {
    const p = await mount(t, { auto: true, details: id => id === 'A' ? broken() : detail(shifted) });
    assert.deepEqual(p.details, ['A', 'B']);
    assert.equal(p.probes.length, 0);
    assert.deepEqual(p.calls, [['B', 'EP02']]);
    await p.event('loadedmetadata');
    assert.equal(p.video().currentTime, 600);
    assert.equal(p.selector(), null);
    assert.doesNotMatch(document.body.textContent, /源A|源B|验证|超时|换源|线路/);
    await p.event('playing');
    await p.event('timeupdate', 604);
    assert.equal(p.saves[0].trackingKey, firstKey);
  });
}

test('a single healthy item opens without discovery or a preliminary probe', async t => {
  const p = await mount(t, { auto: true, context: null, single: true });
  assert.deepEqual(p.details, ['A']);
  assert.deepEqual(p.calls, [['A', '第1集']]);
  assert.equal(p.probes.length, 0);
});

test('favorites resume the last working episode while preserving the original choice in manual mode', async t => {
  const { useVideo } = compileModule('modules/video/useVideo.js', {
    '../../../electron/services/videoGrouping.mjs': await import('../electron/services/videoGrouping.mjs'),
  });
  const dom = new JSDOM('<main></main>');
  Object.assign(global, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const opened = [];
  const history = [
    { ...b, key: 'C::1996', trackingKey: firstKey, year: '1996', episodeName: 'EP01', currentTime: 88 },
    { ...b, key: 'D::movie', trackingKey: firstKey, category: 'movie', episodeName: 'EP03', currentTime: 77 },
    { ...b, key: 'B::' + b.detailUrl, trackingKey: firstKey, episodeName: 'EP02', currentTime: 630 },
    { ...favourite, episodeName: '第1集', currentTime: 18 },
  ];
  const root = createRoot(document.querySelector('main'));
  function Stage({ auto }) {
    const { handleOpenFavorite } = useVideo({
      enabled: true, needsHome: false, history, settings: { autoSelectBestSource: auto },
      openItem: (_, item, ctx) => opened.push({ item, ctx }),
    });
    return React.createElement('button', { onClick: () => handleOpenFavorite(favourite) });
  }
  t.after(async () => {
    await act(async () => root.unmount());
    dom.window.close();
    delete global.window;
    delete global.document;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  for (const auto of [true, false]) {
    await act(async () => root.render(React.createElement(Stage, { auto })));
    await act(async () => document.querySelector('button').click());
    const { item, ctx } = opened.at(-1);
    assert.equal(item.sourceId, auto ? 'B' : 'A');
    assert.deepEqual(item.matchedSources.map(row => row.sourceId), ['A', 'B']);
    assert.equal(ctx.trackingKey, firstKey);
    assert.equal(ctx.episodeName, 'EP02');
    assert.equal(ctx.currentTime, 630);
  }
});

test('a quick favorite keeps the selected release and ignores another remake linked by stale history', async t => {
  const { useVideo } = compileModule('modules/video/useVideo.js', {
    '../../../electron/services/videoGrouping.mjs': await import('../electron/services/videoGrouping.mjs'),
  });
  const dom = new JSDOM('<main></main>');
  Object.assign(global, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.querySelector('main'));
  t.after(async () => {
    await act(async () => root.unmount());
    dom.window.close();
    delete global.window;
    delete global.document;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  const history = [{ ...b, category: 'movie', typeName: '剧情片', year: '1996',
    trackingKey: firstKey, key: 'B::' + b.detailUrl, episodeName: '正片', currentTime: 901 }];
  let saved, opened, actions;
  function Stage() {
    actions = useVideo({
      enabled: true, needsHome: false, history, settings: {},
      handleToggleFavorite: row => { saved = row; },
      openItem: (_, item, ctx) => { opened = { item, ctx }; },
    });
    return null;
  }
  await act(async () => root.render(React.createElement(Stage)));
  actions.handleAddFavoriteQuick({ ...a, category: 'movie', remarks: '2024 · 爱情片 · HD' });
  assert.equal(saved.key, firstKey);
  assert.equal(saved.year, '2024');
  actions.handleOpenFavorite(saved);
  assert.equal(opened.item.sourceId, 'A');
  assert.equal(opened.item.year, '2024');
  assert.equal(opened.item.typeName, '爱情片');
  assert.equal(opened.ctx, null);
});

test('a single broken item attempts discovery once and preserves the episode and position', async t => {
  const p = await mount(t, { auto: true, single: true, A: detail(),
    pick: () => ({ best: { sourceItem: b, detail: detail(shifted), roadIndex: 0 }, allSources: [b] }) });
  assert.deepEqual(p.details, ['A']);
  assert.equal(p.probes.length, 1);
  assert.equal(p.probes[0].discover, true);
  assert.deepEqual(p.probes[0].excludeSourceIds, ['A']);
  assert.equal(p.probes[0].episodeName, '第2集');
  assert.deepEqual(p.calls, [['B', 'EP02']]);
  await p.event('loadedmetadata');
  assert.equal(p.video().currentTime, 600);
});

test('a fresh result from the wrong season cannot replace the requested item', async t => {
  const p = await mount(t, { auto: true, single: true, A: detail(),
    pick: () => ({ best: { sourceItem: { ...b, title: '样片第二季' }, detail: detail(shifted), roadIndex: 0 } }) });
  assert.equal(p.calls.length, 0);
  assert.match(document.body.textContent, /暂时无法加载剧集/);
});

test('disabled auto-selection retries only the chosen item and hides provider errors', async t => {
  let fail = true;
  const p = await mount(t, { details: () => fail ? { blocked: true, reason: '源A 需要验证' } : detail(first) });
  assert.deepEqual(p.details, ['A']);
  assert.doesNotMatch(document.body.textContent, /源A|源B|验证|超时|换源|线路/);
  assert.match(document.body.textContent, /重试/);
  fail = false;
  await p.click('重试');
  assert.deepEqual(p.details, ['A', 'A']);
  assert.equal(p.probes.length, 0);
  assert.deepEqual(p.calls, [['A', '第2集']]);
});

test('failed playback offers retry and an embedded-only option for an episode page', async t => {
  const p = await mount(t, { resolve: () => ({ ok: false, reason: '源A 需要验证' }) });
  assert.doesNotMatch(document.body.textContent, /源A|源B|验证|原站|嗅探|线路/);
  await p.click('兼容播放');
  assert.equal(document.querySelector('webview').getAttribute('src'), first.episodes[1].url);
  await p.click('返回播放器');
  assert.match(document.body.textContent, /重试/);
});

test('the IPC probe checks only the unique direct URL for the requested episode', async t => {
  const { store } = library(), api = {}, probes = [];
  require('../electron/ipc/video.cjs').register((name, fn) => { api[name] = fn; }, { store });
  t.mock.method(global, 'fetch', async url => {
    if (url.startsWith('https://media.invalid/')) {
      probes.push(url);
      return new Response('video', { headers: { 'content-type': 'video/mp4' } });
    }
    return url.endsWith('/A') ? directory('第1集', '第2集', 'EP02') : directory('第1集', '预告', '02');
  });
  const pick = await api['anime:pickBestSource']({
    animeItem: a, matchedSources: [a, b], episodeIndex: 1, episodeName: '第2集',
  });
  assert.deepEqual(probes, ['https://media.invalid/2.mp4']);
  assert.equal(pick.best.sourceItem.sourceId, 'B');
  assert.equal(pick.best.episodeIndex, 2);
});

test('known choices reuse the search and the first playable match need not wait for its peers', async t => {
  const { store } = library(), api = {}, urls = [];
  require('../electron/ipc/video.cjs').register((name, fn) => { api[name] = fn; }, { store });
  let release, timer;
  t.mock.method(global, 'fetch', async url => {
    urls.push(url);
    if (url.endsWith('/A')) return new Promise(resolve => { release = resolve; });
    if (url.endsWith('/B')) return directory('第1集', 'EP02');
    return new Response('video', { headers: { 'content-type': 'video/mp4' } });
  });
  try {
    const pick = await Promise.race([
      api['anime:pickBestSource']({
        animeItem: { ...a, title: '样片 第二季' },
        matchedSources: [{ ...b, title: '样片 Season 2' }], episodeName: '第2集',
      }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(Error('waited on a slow peer')), 1500); }),
    ]);
    assert.equal(pick.best.sourceItem.sourceId, 'B');
    assert.equal(urls.length, 3);
  } finally {
    clearTimeout(timer);
    release?.(directory('第1集'));
  }
});

test('discovery is opt-in, bounded and skips excluded, disabled, private and unrelated providers', async t => {
  const { store } = library(), api = {}, urls = [];
  store.getSources = () => ['A','X','Y','Z','B','C','D','E'].map(id => ({
    ...source(id), enabled: id !== 'X', category: id === 'Y' ? 'nsfw' : id === 'Z' ? 'movie' : 'anime',
    searchMode: 'api', searchApiConfig: {
      request: { url: 'https://fixture.invalid/search/' + id },
      listPath: '$.list[*]', namePath: '$.title', sourcePath: '$.id',
    },
  }));
  require('../electron/ipc/video.cjs').register((name, fn) => { api[name] = fn; }, { store });
  t.mock.method(global, 'fetch', async url => {
    urls.push(url);
    if (url.includes('/search/')) {
      return Response.json({ list: [{ title: url.endsWith('/D') ? '样片' : '样片 第二季', id: url }] });
    }
    if (url.startsWith('https://media.invalid/')) return new Response('v', { headers:{ 'content-type':'video/mp4' } });
    return directory('第1集', 'EP02');
  });
  const payload = { animeItem: a, episodeName: '第2集', excludeSourceIds: ['A'] };
  assert.equal((await api['anime:pickBestSource'](payload)).best, null);
  assert.equal(urls.length, 0);
  const picked = await api['anime:pickBestSource']({ ...payload, discover: true });
  assert.equal(picked.best?.sourceItem.sourceId, 'D');
  assert.deepEqual(urls.filter(url => url.includes('/search/')).map(url => url.at(-1)), ['B', 'C', 'D']);
  assert.deepEqual(urls.filter(url => !url.includes('/search/')), ['https://fixture.invalid/D', 'https://media.invalid/1.mp4']);
});

test('polling keeps reminders on zero or mismatched progress, and a concurrent confirmation cannot erase a newer release', async t => {
  const { store, api } = library();
  let release;
  t.mock.method(global, 'fetch', () => new Promise(resolve => { release = resolve; }));
  const played = { ...context, key: firstKey, title: a.title };
  for (const patch of [{ currentTime: 0 }, { episodeName: '预告' }]) {
    store.upsertHistory({ ...played, ...patch });
    const check = checkFavoritesUpdates(store);
    release(directory('第1集', '第2集'));
    assert.equal((await check).favorites[0].hasNewEpisode, true);
  }
  store.upsertHistory(played);
  const ambiguousCheck = checkFavoritesUpdates(store);
  release(directory('EP02', '第2集'));
  assert.equal((await ambiguousCheck).favorites[0].hasNewEpisode, true);
  const check = checkFavoritesUpdates(store);
  store.upsertHistory(played);
  const confirm = () => api['favorites:upsert']({ key: firstKey, watchedEpisode: {
    historyKey: firstKey, episodeName: played.episodeName, latestEpisode: '第2集', totalEpisodes: 2, updatedAt: 5,
  } });
  assert.equal(confirm()[0].hasNewEpisode, false);
  release(directory('第1集', '第2集', '第3集'));
  assert.equal((await check).favorites[0].hasNewEpisode, true);
  assert.equal(confirm()[0].latestEpisode, '第3集');
  assert.equal(confirm()[0].hasNewEpisode, true);
  store.saveFavorites([]);
  assert.deepEqual(confirm(), []);
});
