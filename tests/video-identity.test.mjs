import test from 'node:test';
import assert from 'node:assert/strict';
import { videoWorkKey, videoWorkMetadata } from '../electron/services/videoGrouping.mjs';
import { pickBestPlayableSource } from '../electron/services/bestSource.cjs';
import { searchSource } from '../electron/services/sourceEngine.cjs';
import { checkFavoritesUpdates } from '../electron/services/updater.cjs';

const key = (title, metadata) => videoWorkKey({ title, ...metadata });
const movie = { category: 'movie' };

test('video identity normalizes matching installments without merging seasons, parts or editions', () => {
  for (const suffix of ['第一季', ' Season 01', ' S01', 'Ｓ０１']) {
    assert.equal(key('样片' + suffix), key('样片', { category: 'anime' }));
  }
  for (const suffix of ['第二季', ' 第02季', 'S02', ' s2', ' Season 2', 'Ⅱ', ' II', ' 2']) {
    assert.equal(key('样片' + suffix), key('样片 第二季'));
  }
  assert.equal(key('样片 第二季第二部分'), key('样片 Season 2 Part 2'));
  assert.equal(key('样片 特别篇'), key('样片 SP'));
  assert.equal(key('剧场版 样片'), key('样片 電影版'));
  assert.notEqual(key('样片 OVA 2'), key('样片 第二季 OVA'));
  assert.ok(key('SP'));
  assert.notEqual(key('SP'), key('特别篇'));
  assert.equal(key('V字样片'), key('v字样片'));
  const versions = ['样片', '样片 第二季', '样片 第三季', '样片 第二部分', '样片 第二季第二部分',
    '样片 OVA', '样片 OAD', '样片 特别篇', '样片 总集篇', '样片 电影版', '样片 前篇', '样片 番外', '样片 重制版'];
  assert.equal(new Set(versions.map(title => key(title))).size, versions.length);
  assert.equal(videoWorkKey(null), '');
  assert.equal(key('　 '), '');
});

test('video identity separates media, release years and explicit formats but ignores status and episode counts', () => {
  const title = '样片';
  const current = key(title, { ...movie, year: 2024 });
  assert.notEqual(current, key(title, { category: 'anime', year: 2024 }));
  assert.notEqual(current, key(title, { ...movie, year: 1996 }));
  assert.notEqual(current, key(title, movie));
  assert.equal(current, key('样片（2024）', movie));
  assert.equal(current, key('样片 [2024]', movie));
  assert.equal(current, key(title, { ...movie, releaseYear: '2024' }));
  assert.equal(current, key(title, { ...movie, vod_year: '2024' }));
  assert.notEqual(current, key('样片（1996）', { ...movie, year: '2024' }));
  assert.ok(key('1917'));
  assert.notEqual(key('1917'), key('1984'));
  for (const remarks of ['更新至第2024集', '2024', '共2024期', '2024集全', '全12集', '1080P', '动漫 · 第2024集']) {
    assert.equal(key(title, { remarks }), key(title));
  }
  assert.equal(key(title, { year: '全2024集' }), key(title));
  assert.notEqual(key(title, { typeName: '剧场版' }), key(title));
  assert.equal(key(title, { ...movie, typeName: '剧情片' }), key(title, { ...movie, typeName: '爱情片' }));
  assert.notEqual(key(title, { ...movie, typeName: '剧情片' }), key(title, { ...movie, typeName: '电视剧' }));
  assert.deepEqual(videoWorkMetadata({ remarks: '1996 · 动作片 · HD' }), { year: '1996', typeName: '动作片' });
  assert.equal(key(title, { ...movie, remarks: '1996 · 动作片 · HD' }),
    key(title, { ...movie, year: '1996', typeName: '剧情片' }));
});

const source = id => ({
  ...movie, id, baseURL: 'https://fixture.invalid/', searchMode: 'api', searchApiConfig: {
    request: { url: 'https://fixture.invalid/search/' + id }, listPath: '$.list[*]',
    namePath: '$.vod_name', sourcePath: '$.vod_id', typePath: '$.type_name', remarksPath: '$.vod_remarks',
  },
  chapterMode: 'api', chapterApiConfig: {
    request: { url: 'https://fixture.invalid/chapter/' + id }, format: 'delimited',
    roadNamesPath: '$.road', roadEpisodesPath: '$.episodes',
  },
});
const raw = (vod_id, vod_year) => ({ vod_name: '样片', vod_id, vod_year, type_name: '动作片', vod_remarks: 'HD' });
const selected = Object.freeze({
  title: '样片', ...movie, sourceId: 'A', detailUrl: '1', year: '2024', typeName: '剧情片',
});

test('MacCMS search preserves valid release metadata without changing the provider title or remarks', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ list: [
    raw(1, 2024), raw(2, '全2024集'), raw(3, undefined), raw(4, '未知'), raw(5, [2024]),
  ] }));
  const { items } = await searchSource(source('A'), '样片');
  assert.deepEqual(items.map(row => row.year), ['2024', undefined, undefined, undefined, undefined]);
  assert.equal(items[0].title, '样片');
  assert.equal(items[0].typeName, '动作片');
  assert.equal(items[0].remarks, '动作片 · HD');
  assert.equal(videoWorkKey(items[0]), videoWorkKey(selected));
});

test('the main process rejects mixed categories, remakes and ambiguous candidate directories before probing', async t => {
  const urls = [];
  t.mock.method(globalThis, 'fetch', async url => { urls.push(url); return Response.json({}); });
  const sources = [source('A'), { ...source('B'), category: 'anime' }, source('C'), source('D')];
  const matchedSources = [
    { ...selected, sourceId: 'B' },
    { ...selected, sourceId: 'B', category: undefined },
    { ...selected, sourceId: 'C', year: 1996 },
    { ...selected, sourceId: 'C', typeName: '韩剧' },
    { ...selected, sourceId: 'D', detailUrl: '20' },
    { ...selected, sourceId: 'D', detailUrl: '21' },
  ];
  const pick = await pickBestPlayableSource({ sources, animeItem: selected, matchedSources, excludeSourceIds: ['A'] });
  assert.equal(pick.best, null);
  assert.deepEqual(pick.allSources, []);
  assert.deepEqual(urls, []);
});

test('discovery skips ambiguous directories, deduplicates repeats and probes only the matching release', async t => {
  const probes = [];
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/search/B')) return Response.json({ list: [raw(10, 2024), raw(11, 2024)] });
    if (url.endsWith('/search/C')) return Response.json({ list: [raw(20, 1996), raw(21, 2024), raw(21, '2024')] });
    probes.push(url);
    if (url.includes('/chapter/')) return Response.json({ road: '目录', episodes: '正片$https://media.invalid/file.mp4' });
    return new Response('video', { headers: { 'content-type': 'video/mp4' } });
  });
  const pick = await pickBestPlayableSource({
    sources: ['A', 'B', 'C'].map(source), animeItem: selected, excludeSourceIds: ['A'], discover: true,
  });
  assert.equal(pick.best?.sourceItem.detailUrl, '21');
  assert.deepEqual(pick.allSources.map(item => item.sourceId), ['C']);
  assert.deepEqual(probes, ['https://fixture.invalid/chapter/C', 'https://media.invalid/file.mp4']);
});

test('favorite checks respect a disabled original category and require one matching release before changing episode counts', async t => {
  let favorites = [{ ...selected, key: 'A::1', category: undefined, totalEpisodes: 1, latestEpisode: '第1集' }];
  const store = {
    getSettings: () => ({}),
    getSources: () => [
      { ...source('A'), enabled: false }, { ...source('B'), category: 'anime' }, source('C'),
    ],
    getHistory: () => [], getFavorites: () => favorites, saveFavorites: rows => { favorites = rows; },
  };
  const urls = [];
  let list;
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url);
    if (url.includes('/search/')) return Response.json({ list });
    return Response.json({ road: '目录', episodes: '第1集$https://media.invalid/1.mp4#第2集$https://media.invalid/2.mp4' });
  });
  for (list of [[raw(2, 1996)], [raw(2)], [{ ...raw(2, 2024), type_name: '电视剧' }], [raw(2, 2024), raw(3, 2024)]]) {
    const { failedCount, newCount } = await checkFavoritesUpdates(store);
    assert.equal(failedCount, 1);
    assert.equal(newCount, 0);
    assert.equal(favorites[0].totalEpisodes, 1);
    assert.deepEqual(urls.splice(0), ['https://fixture.invalid/search/C']);
  }
  list = [raw(2, 1996), raw(3, 2024)];
  const { fallbackCount, newCount } = await checkFavoritesUpdates(store);
  assert.equal(fallbackCount, 1);
  assert.equal(newCount, 1);
  assert.equal(favorites[0].sourceId, 'A');
  assert.equal(favorites[0].year, '2024');
  assert.equal(favorites[0].totalEpisodes, 2);
  assert.deepEqual(urls, ['https://fixture.invalid/search/C', 'https://fixture.invalid/chapter/C']);
});
