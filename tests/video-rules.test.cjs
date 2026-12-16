const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { AppStore } = require('../electron/services/store.cjs');
const { RuleUpdates, validatePack, parsePack, downloadPack } = require('../electron/services/ruleUpdates.cjs');
const { updateSourceBaseUrl, resolveDetailTarget, fetchSourceDetails, searchSource } = require('../electron/services/sourceEngine.cjs');
const { checkFavoritesUpdates } = require('../electron/services/updater.cjs');
const { pickBestPlayableSource } = require('../electron/services/bestSource.cjs');
const { fetchIndexCatalog, fetchDiscoverFeeds } = require('../electron/services/discoverFeeds.cjs');
const pack = require('../electron/rules/video.json');
const get = id => structuredClone(pack.sources.find(s => s.id === id));
const json = (...sources) => JSON.stringify({schema: 1, sources});
const oldDetail = 'https://www.moonci.com/anime/42.html';
const next = () => {
  const s = JSON.parse(JSON.stringify(get('moonci')).replaceAll('www.moonci.com','new.example.org'));
  s.version = '1.10';
  s.searchApiConfig.sourceTemplate = 'https://new.example.org/show/@source';
  s.chapterRoads = '//ul[@class="new-layout"]';
  s.chapterResult = './/a';
  return s;
};
function setup(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'box-rules-'));
  t.after(() => rmSync(dir, { recursive:true, force:true }));
  const store = new AppStore(dir);
  return {store, rules:new RuleUpdates(store)};
}
function mockFetch(t, impl) {
  const old = global.fetch;
  global.fetch = impl;
  t.after(() => { global.fetch = old; });
}
const page = count => '<ul class="new-layout">' + Array.from({length:count}, (_,i) =>
  '<li><a href="/episode/'+i+'">第'+(i+1)+'集</a></li>').join('') + '</ul>';

test('bundled catalogue is valid and unchanged rules do not prompt', async t => {
  const {rules} = setup(t);
  assert.equal(validatePack(pack).length,pack.sources.length);
  assert.deepEqual((await rules.check(JSON.stringify(pack))).changes, []);
});
test('preview, update, old favorite URL, revised layout and rollback after restart', async t => {
  const {store,rules} = setup(t);
  const orig = get('moonci');
  store.saveSources([{ ...orig, enabled:false, priority:88 }, { id:'mine', category:'anime' }]);
  const state = await rules.check(json(next()));
  assert.deepEqual(state.changes[0].hosts, ['new.example.org']);
  assert.equal(store.getSources()[0].version, orig.version);
  const [updated, custom] = rules.apply(state.token);
  assert.equal(custom.id,'mine');
  assert.equal(updated.enabled,false);
  assert.equal(updated.priority,88);
  const requests = [];
  mockFetch(t, async url => { requests.push(url); return new Response(page(3)); });
  const detail = await fetchSourceDetails(updated, {detailUrl:oldDetail});
  assert.equal(requests[0],'https://new.example.org/show/42');
  assert.equal(detail.roads[0].episodes.length,3);
  assert.equal(detail.roads[0].episodes[1].url,'https://new.example.org/episode/1');
  const reopened = new RuleUpdates(store);
  store.saveSources([{...updated,enabled:true}, custom]);
  assert.equal(reopened.status().canRollback,true);
  const [restored] = reopened.rollback();
  assert.equal(restored.version,orig.version);
  assert.equal(restored.enabled,true);
  assert.equal(reopened.status().canRollback,false);
});
test('user edits protected, stale previews rejected, no downgrade', async t => {
  const {store,rules} = setup(t);
  const preview = await rules.check(json(next()));
  store.saveSources([updateSourceBaseUrl(get('moonci'),'https://personal.example.org')]);
  assert.throws(() => rules.apply(preview.token), /重新检查/);
  assert.equal((await rules.check(json(next()))).skipped.length,1);
  store.saveSources([get('moonci')]);
  const [up] = rules.apply((await rules.check(json(next()))).token);
  assert.equal((await rules.check(json(get('moonci')))).changes.length,0);
  store.saveSources([{...up, chapterRoads:'//div'}]);
  assert.throws(() => rules.rollback());
});
test('two successive manual domain changes migrate old URLs, preserve unrelated hosts', () => {
  const first = updateSourceBaseUrl(get('moonci'),'https://second.example.org');
  const s = updateSourceBaseUrl(first,'https://third.example.org');
  assert.equal(new URL(s.searchApiConfig.request.url).hostname,'third.example.org');
  assert.equal(resolveDetailTarget(s,oldDetail),'https://third.example.org/anime/42.html');
  assert.equal(resolveDetailTarget(s,'https://elsewhere.example.org/a'),'https://elsewhere.example.org/a');
});
test('reject malformed, duplicate, unsafe or incompatible rules', () => {
  for (const text of ['<html>',json(),json(next(),next()),'x'.repeat(524289),
    json({...next(),script:'bad'}),json({...next(),baseURL:'https://127.0.0.1'}),
    json({...next(),chapterRoads:'//*['}),json({...next(),version:'1.0beta'}),
    json({...next(),searchApiConfig:{...next().searchApiConfig,request:{url:'file:///temp'}}})]) {
    assert.throws(()=>parsePack(text), /规则包无效/);
  }
});
test('remote channel has a fallback and never writes on a failed check', async t => {
  const {store, rules} = setup(t);
  const before = store.getSources();
  const calls = [];
  const data = await downloadPack(async url => {
    calls.push(url);
    return calls.length === 1 ? new Response('',{status:503}) : new Response(json(next()));
  });
  assert.equal(calls.length,2);
  assert.equal(data[0].version,'1.10');
  mockFetch(t, async () => new Response('',{status:404}));
  await assert.rejects(rules.check(),/尚未发布/);
  assert.deepEqual(store.getSources(),before);
});
test('optional daily checks preview only and do not repeatedly fetch', async t => {
  const {store,rules} = setup(t);
  let calls=0;
  mockFetch(t, async () => { calls++; return new Response(json(next())); });
  await rules.checkDue();
  assert.equal(calls,0);
  store.updateSettings({checkVideoRules:true});
  const result = await rules.checkDue();
  await rules.checkDue();
  assert.equal(calls,1);
  assert.equal(result.changes.length,1);
  assert.equal(store.getSources().find(s=>s.id==='moonci').version,'1.1');
});
test('catalogue and discovery follow updated API instead of hardcoded domain', async t => {
  const s = get('lzzy');
  s.searchApiConfig.request.url = 'https://moved.example.org/videos';
  const calls = [];
  mockFetch(t, async url => { calls.push(url); return Response.json({list:[{vod_name:'Movie',vod_id:44}]}); });
  const index = await fetchIndexCatalog({sources:[s], channel:'movie', genre:'动作片'});
  const feed = await fetchDiscoverFeeds({sources:[s],force:true});
  assert.equal(index.items[0].category,'movie');
  assert.equal(feed.movies[0].sourceId,'lzzy');
  assert.ok(calls.length>=3 && calls.every(url=>url.startsWith('https://moved.example.org/videos?')));
});
test('timeout and HTTP errors are distinguished from empty results',async t=>{
  mockFetch(t,async (url,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason))));
  assert.match((await searchSource(get('7sefun'),'movie',30)).error,/超时/);
  global.fetch = async () => new Response('no',{status:404});
  await assert.rejects(fetchSourceDetails(next(),{detailUrl:oldDetail}),/404/);
});
test('episode probe never silently picks the last episode on a shorter road',async t=>{
  mockFetch(t,async()=>new Response(page(2)));
  const item={sourceId:'moonci',title:'Demo',detailUrl:'https://new.example.org/show/42'};
  const opts={sources:[next()], animeItem:item};
  assert.equal((await pickBestPlayableSource({...opts,episodeIndex:2})).best,null);
  assert.equal((await pickBestPlayableSource({...opts,episodeIndex:1})).best.episodeIndex,1);
});
const fav = {key:'a',sourceId:'moonci',title:'Demo',detailUrl:'https://new.example.org/show/42',totalEpisodes:2};
test('empty and regressed lists preserve progress, recovery sets and keeps the new flag',async t=>{
  const {store} = setup(t);
  store.saveSources([next()]);
  store.saveFavorites([fav, {...fav,key:'novel',mediaType:'novel'}]);
  let length = 0;
  mockFetch(t,async()=>new Response(page(length)));
  for (length of [0,1]) {
    const r = await checkFavoritesUpdates(store);
    assert.equal(r.checkedCount,0);
    assert.equal(r.failedCount,1);
    assert.equal(r.favorites[0].totalEpisodes,2);
  }
  length = 3;
  const update = await checkFavoritesUpdates(store);
  assert.equal(update.newCount,1);
  assert.equal(update.favorites[0].checkError,'');
  const again = await checkFavoritesUpdates(store);
  assert.equal(again.newCount,0);
  assert.equal(again.favorites[0].hasNewEpisode,true);
});
test('alternate must match exact title, source identity stays intact',async t=>{
  const {store}=setup(t);
  store.saveSources([next()]);
  store.saveFavorites([{...fav,sourceId:'missing'}]);
  let name = 'Demo 第二季';
  mockFetch(t,async url=>url.includes('suggest') ? Response.json({list:[{id:42,name}]}) : new Response(page(4)));
  assert.equal((await checkFavoritesUpdates(store)).failedCount,1);
  name='Demo';
  const result=await checkFavoritesUpdates(store);
  assert.equal(result.fallbackCount,1);
  assert.equal(result.favorites[0].sourceId,'missing');
});
test('deletions during a check survive the merge',async t=>{
  const {store} = setup(t);
  store.saveFavorites([fav]);
  store.saveSources([next()]);
  mockFetch(t,async()=>{store.removeFavorite(fav.key);return new Response(page(4));});
  assert.equal((await checkFavoritesUpdates(store)).favorites.length,0);
  assert.deepEqual(store.getFavorites(),[]);
});
test('real loopback server changes layout and old favorite is still readable', async t => {
  const http = require('node:http');
  const server = http.createServer((req,res) => {
    if (req.url !== '/anime/42.html') { res.writeHead(404); return res.end(); }
    res.setHeader('content-type','text/html; charset=utf-8');
    res.end(page(4));
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const moved = updateSourceBaseUrl(get('moonci'),origin);
  const stale = await fetchSourceDetails(moved,{detailUrl:oldDetail});
  assert.equal(stale.roads.length,0);
  const fixed = {...moved,chapterRoads:next().chapterRoads,chapterResult:next().chapterResult};
  const res = await fetchSourceDetails(fixed,{detailUrl:oldDetail});
  assert.equal(res.roads[0].episodes.length,4);
  assert.equal(res.roads[0].episodes[2].url,origin+'/episode/2');
});
test('HTTP 200 with changed response schema is not a healthy source',async t=>{
  const {probeSourceConnectivity} = require('../electron/services/sourceEngine.cjs');
  mockFetch(t,async()=>Response.json({unknown:[]}));
  assert.equal((await probeSourceConnectivity(get('moonci'))).ok,false);
  global.fetch = async()=>Response.json({list:[]});
  assert.equal((await probeSourceConnectivity(get('moonci'))).ok,true);
});
