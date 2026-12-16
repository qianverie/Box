import test from 'node:test';
import assert from 'node:assert/strict';
import { createDiscoveryCache } from '../src/core/discoveryCache.mjs';
import { createNovelCache } from '../electron/services/novelCache.cjs';
import { fetchNovelDiscover } from '../electron/services/novelEngine.cjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('reader navigation reuses in-flight and fresh requests but never mixes domains', async () => {
  let now = 0, calls = 0;
  const shelf = createDiscoveryCache(async domain => {
    calls++;
    if (calls > 2) throw Error('offline');
    return { items: [{ title:domain }, null, {}, { title:' ' }] };
  }, () => now);
  const novel = shelf('novel');
  const first = novel.load();
  assert.equal(first, shelf('novel').load());
  await first;
  await shelf('comic').load();
  await shelf('novel').load();
  assert.equal(calls, 2);
  assert.deepEqual(novel.read(), { loading:false, items:[{ title:'novel' }] });
  now += 6 * 60_000;
  const retry = novel.load();
  assert.equal(novel.read().loading, false);
  await retry;
  assert.equal(calls, 3);
  assert.equal(novel.read().items[0].title, 'novel');
});

test('empty results permit retry and stale disk data renders before the refresh finishes', async () => {
  let retry = false, finish;
  const shelf = createDiscoveryCache(async (_, refresh) => {
    if (!retry) return { items: [] };
    if (refresh) return new Promise(resolve => { finish = resolve; });
    return { stale:true, items:[{ title:'cached' }] };
  })('novel');
  await shelf.load();
  assert.deepEqual(shelf.read(), { items:[], loading:false });
  retry = true;
  const loading = shelf.load();
  await Promise.resolve();
  assert.equal(shelf.read().items[0].title, 'cached');
  finish({ items:[{ title:'updated' }] });
  await loading;
  assert.equal(shelf.read().items[0].title, 'updated');
});

test('novel cards beat duplicate links, preserve matching authors, and survive proxy port changes', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'interlude-discovery-'));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  const html = `
    <p><a href="/n/a">先出现的链接</a><a href="/n/fallback/">候补</a></p>
    <div class="list2"><img src="//img.c0m.io/a.jpg"><h3><a href="/n/a/?x=1">第一本</a></h3>
      <span itemprop="author">作者甲</span></div>
    <div class="list2"><img data-src="/b.jpg"><h3><a href="/n/b/">第二本</a></h3></div>
    <div><img src="/bad.jpg"><a href="/n/last/">未配图</a></div>
    <a href="https://other.invalid/n/bad/">其他</a><a href="/n/a/chapter.html">章节</a>`;
  let now = 0, calls = 0;
  const cache = () => createNovelCache(dir, {now:() => now});
  const proxy = port => ({buildImageProxyUrl: url => 'http://127.0.0.1:' + port + '/?url=' + url});
  t.mock.method(globalThis, 'fetch', async () => new Response(++calls === 1 ? html : ''));
  const result = await fetchNovelDiscover(proxy(1), cache());
  assert.deepEqual(result.items.map(i => i.title), ['第一本','第二本','候补','未配图']);
  assert.equal(result.items[0].author, '作者甲');
  assert.equal(result.items[1].cover, 'http://127.0.0.1:1/?url=https://www.quanben.io/b.jpg');
  assert.equal(result.items[3].cover, '');
  const again = await fetchNovelDiscover(proxy(2), cache());
  assert.equal(again.items[0].cover, 'http://127.0.0.1:2/?url=https://img.c0m.io/a.jpg');
  now += 16 * 60_000;
  const stale = await fetchNovelDiscover(proxy(2), cache());
  assert.equal(stale.stale, true);
  assert.equal(calls, 1);
  const offline = await fetchNovelDiscover(proxy(2), cache(), true);
  assert.equal(calls, 2);
  assert.deepEqual(offline.items, again.items);
});
