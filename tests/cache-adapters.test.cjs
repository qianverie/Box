const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppStore } = require('../electron/services/store.cjs');
const { createCacheAdapters } = require('../electron/services/cacheAdapters.cjs');
const { createImageDisk } = require('../electron/services/imageDisk.cjs');
const { StreamProxyServer } = require('../electron/services/streamProxy.cjs');
const { getNovelCache } = require('../electron/services/novelCache.cjs');
const { fetchWeeklyCalendar } = require('../electron/services/bangumi.cjs');
const { fetchDiscoverFeeds, fetchIndexCatalog } = require('../electron/services/discoverFeeds.cjs');
const { fetchMusicDiscover } = require('../electron/services/musicEngine.cjs');
const { searchComicsAll } = require('../electron/services/comicEngine.cjs');

const empty = {bytes:0,memoryBytes:0,diskBytes:0};
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lmcAAAAASUVORK5CYII=', 'base64');
const page = () => ({ok:true,text:'正文'});
const offline = () => { throw Error('offline'); };
const book = ['source','https://books.invalid/path/'];
const chapter = {url:'ch1',name:'一'};

function runtime(store) {
  const proxy = new StreamProxyServer({imageDisk:createImageDisk(store.dataDir)});
  proxy.port = 24242;
  const caches = createCacheAdapters({store,streamProxy:proxy});
  const image = async (id, target = 'https://fixture.invalid/cover.png') => {
    const url = new URL((id ? proxy.forModule(id) : proxy).buildImageProxyUrl(target));
    const result = {};
    await proxy._handleImageProxy({}, {
      writeHead(status,headers) { Object.assign(result,{status,headers}); },
      end(body) { result.body=body; },
    },url);
    return result;
  };
  return {proxy,caches,image};
}

function fixture(t) {
  const tmp = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(tmp,'interlude-adapters-'));
  const store = new AppStore(dir);
  const app = runtime(store);
  t.after(async () => {
    for (const cache of Object.values(app.caches)) {
      cache.setEnabled(true);
      await cache.clear().catch(()=>{});
    }
    assert.equal(path.dirname(fs.realpathSync(dir)),tmp);
    assert.match(path.basename(dir),/^interlude-adapters-/);
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  return {store,...app};
}

function delayResponse() {
  let start, finish;
  const started = new Promise(resolve=>{start=resolve;});
  const pending = new Promise(resolve=>{finish=resolve;});
  return {started,finish,load(){start();return pending;}};
}

test('scoped image entries survive restarts, clear independently and do not leave Chromium copies',async t=>{
  const {store,caches,image} = fixture(t);
  const fetch = t.mock.method(globalThis,'fetch',async ()=>new Response(png));
  for (const id of ['comic','novel','music','video',null]) {
    const result = await image(id);
    assert.equal(result.headers['Cache-Control'],'no-store');
    assert.deepEqual(result.body,png);
    const stats = await caches[id || 'shared'].stats();
    assert.equal(stats.memoryBytes,png.length);
    assert.ok(stats.diskBytes>png.length);
    assert.equal(stats.bytes,stats.memoryBytes+stats.diskBytes);
  }
  assert.equal(fetch.mock.callCount(),5);
  const restarted = runtime(store);
  await restarted.caches.comic.clear();
  for (const id of ['novel','music','video',null]) {
    assert.deepEqual((await restarted.image(id)).body,png);
  }
  assert.equal(fetch.mock.callCount(),5);
  assert.deepEqual(await restarted.caches.comic.stats(),empty);
  restarted.caches.comic.setEnabled(false);
  await restarted.image('comic');
  await restarted.image('comic');
  assert.equal(fetch.mock.callCount(),7);
  assert.deepEqual(await restarted.caches.comic.stats(),empty);
});

test('public NetEase artwork survives a cold start, CDN rotation and smaller resizes',async t=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const {store,image,caches}=fixture(t);
  const cdn='https://p3.music.126.net/IgEk93D5NgesQbxl3Zlo9g==/109951165808911480.jpg';
  const calls=t.mock.method(globalThis,'fetch',async()=>new Response(png,{headers:{'Cache-Control':'max-age=31536000'}}));
  await image('music',cdn+'?param=400y400');
  const one=(await caches.music.stats()).diskBytes;
  assert.ok(one>png.length);
  await image('music',cdn+'?param=1024y1024');
  assert.equal((await caches.music.stats()).diskBytes,one,'a better rendition replaces the smaller file');
  assert.equal(calls.mock.callCount(),2);
  now+=29*86400000;
  const cold=runtime(store);
  cold.caches.music.setEnabled(false);
  const small=await cold.image('music',cdn.replace('p3.','p4.')+'?param=160y160');
  assert.deepEqual(small.body,png);
  assert.equal(calls.mock.callCount(),2,'a saved cover should not need upstream access');
  assert.equal((await cold.caches.music.stats()).memoryBytes,0);
  now+=86400001;
  const expired=runtime(store);
  await expired.image('music',cdn+'?param=320y320');
  assert.equal(calls.mock.callCount(),3);
  // Writes and clears are serialized by the current app instance.
  await expired.caches.music.clear();
  assert.deepEqual(await expired.caches.music.stats(),empty);
});

test('private, transformed, expired or short-lived music images cannot seed shared cover variants',async t=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const {store,image,caches}=fixture(t);
  const cdn='https://p1.music.126.net/abc_9==/112.jpg';
  let headers={'Cache-Control':'public, max-age=999999'};
  const calls=t.mock.method(globalThis,'fetch',async()=>new Response(png,{headers}));
  await image('music',cdn+'?param=800y800&token=secret');
  await image('music',cdn+'?param=800y800&crop=1');
  await image('music',cdn+'?param=800y400');
  headers={'Cache-Control':'private'};
  await image('music',cdn+'?param=1024y1024');
  headers={'Cache-Control':'max-age=10',Age:'5'};
  await image('music',cdn+'?param=540y540');
  assert.equal(calls.mock.callCount(),5);
  await caches.music.stats();
  now+=6000;
  const expired=runtime(store);
  await expired.image('music',cdn+'?param=320y320');
  await expired.caches.music.stats();
  assert.equal(calls.mock.callCount(),6);
});

test('proxy excludes sensitive links and non-reusable responses and obeys explicit TTLs',async t=>{
  let now = Date.now();
  t.mock.method(Date,'now',()=>now);
  const {caches,image} = fixture(t);
  let headers;
  t.mock.method(globalThis,'fetch',async ()=>new Response(png,{headers}));
  for (const value of ['no-store','private','no-cache','max-age=0','max-age=60, no-store']) {
    headers={'Cache-Control':value};
    await image('comic','https://fixture.invalid/'+encodeURIComponent(value));
  }
  for (const header of [{'Set-Cookie':'x=y'},{Vary:'Authorization'},{Pragma:'no-cache'},{'Cache-Control':'max-age=10',Age:'11'}]) {
    headers = header;
    await image('comic','https://fixture.invalid/'+Object.keys(header)[0]);
  }
  assert.deepEqual(await caches.comic.stats(),empty);
  headers = {};
  await image('comic','https://fixture.invalid/path?access_token=test');
  await image('comic','https://fixture.invalid/path?X-Amz-Signature=test');
  assert.equal((await caches.comic.stats()).diskBytes,0);
  headers = {'Cache-Control':'public, max-age=75',Age:'10'};
  await image('novel');
  assert.ok((await caches.novel.stats()).diskBytes>0);
  const before = globalThis.fetch.mock.callCount();
  now += 64000;
  await image('novel');
  assert.equal(globalThis.fetch.mock.callCount(),before);
  now += 2000;
  const next = await image('novel');
  assert.equal(next.status,200);
  assert.equal(globalThis.fetch.mock.callCount(),before+1);
});

test('clearing while loading still displays the requested image and drops late positive and negative writes',async t=>{
  const {caches,image,proxy} = fixture(t);
  let pending;
  t.mock.method(globalThis,'fetch',()=>pending.load());
  for (const status of [200,500]) {
    pending = delayResponse();
    const request = image('comic');
    await pending.started;
    await caches.comic.clear();
    pending.finish(new Response(png,{status}));
    const response = await request;
    assert.equal(response.status,status);
    assert.equal(response.headers['Cache-Control'],'no-store');
    if (status===200) assert.deepEqual(response.body,png);
    assert.deepEqual(await caches.comic.stats(),empty);
    assert.equal(proxy.imageCacheBytes,0);
    assert.equal(proxy.negativeImageCache.size,0);
  }
});

test('disk faults never hide valid images and legacy NetEase covers remain in the music bucket',async t=>{
  const {proxy,caches,image} = fixture(t);
  t.mock.method(globalThis,'fetch',async ()=>new Response(png));
  t.mock.method(proxy.imageDisk,'read',async ()=>{throw Error('unavailable');});
  t.mock.method(proxy.imageDisk,'write',async ()=>{throw Error('full');});
  const result = await image(null,'https://p1.music.126.net/cover.png');
  assert.deepEqual(result.body,png);
  assert.equal((await caches.music.stats()).memoryBytes,png.length);
  assert.deepEqual(await caches.shared.stats(),empty);
  await caches.music.clear();
  assert.equal(proxy.imageCacheBytes,0);
});

test('a pending image from before a disable and re-enable cannot restore the old entry',async t=>{
  const {caches,image} = fixture(t);
  const pending = delayResponse();
  t.mock.method(globalThis,'fetch',pending.load);
  const request = image('novel');
  await pending.started;
  caches.novel.setEnabled(false);
  caches.novel.setEnabled(true);
  pending.finish(new Response(png));
  assert.equal((await request).status,200);
  assert.deepEqual(await caches.novel.stats(),empty);
});

test('global novel clear shares the reader queue, cancels only storage, and preserves unrelated data',async t=>{
  const {store,caches} = fixture(t);
  const cache = getNovelCache(store);
  await cache.chapter(...book,chapter,page);
  await cache.details(...book,()=>({chapters:[chapter]}));
  const initial = await caches.novel.stats();
  assert.ok(initial.diskBytes>0);
  caches.novel.setEnabled(false);
  assert.equal((await cache.chapter(...book,chapter,offline)).cacheState,'local');
  assert.equal((await cache.chapter(...book,{url:'2'},page)).cacheState,'disabled');
  assert.deepEqual(await caches.novel.stats(),initial);
  caches.novel.setEnabled(true);
  const root = path.join(store.dataDir,'novel-cache-v1');
  const preserved = [
    ...['settings','favorites','history','neteaseAuth','downloads','animePrefs'].map(k=>store.files[k]),
    path.join(root,'my-backup.json'), path.join(root,'a'.repeat(64)+'-toc.json'),
    path.join(root,'download.epub'), path.join(root,'download.cbz'),
  ];
  for (const file of preserved) fs.writeFileSync(file,'other'.repeat(50));
  const hardLink = path.join(root,'b'.repeat(64)+'-toc.json');
  fs.linkSync(preserved[0],hardLink);
  const pending = delayResponse();
  const saving = cache.chapter(...book,{url:'3'},pending.load);
  await pending.started;
  await caches.novel.clear();
  pending.finish(page());
  assert.equal((await saving).cacheState,'unsaved');
  assert.deepEqual(await caches.novel.stats(),empty);
  assert.deepEqual(await cache.cached(...book,[chapter]),[]);
  for (const file of [...preserved,hardLink]) assert.equal(fs.readFileSync(file,'utf8'),'other'.repeat(50));
});

test('novel directory junctions and linked calendars are never followed or deleted',async t=>{
  const {store,caches} = fixture(t);
  const cache = getNovelCache(store);
  await cache.chapter(...book,chapter,page);
  const root = path.join(store.dataDir,'novel-cache-v1');
  const other = path.join(store.dataDir,'not-cache');
  fs.renameSync(root,other);
  fs.symlinkSync(other,root,'junction');
  await assert.rejects(caches.novel.clear());
  assert.equal((await cache.chapter(...book,{url:'4'},page)).cacheState,'unsaved');
  assert.equal(fs.readdirSync(other).length,1);
  assert.ok(fs.lstatSync(root).isSymbolicLink());
  fs.linkSync(store.files.favorites,store.files.calendar);
  await assert.rejects(caches.video.clear());
  assert.equal(fs.statSync(store.files.favorites).nlink,2);
});

test('clearing video invalidates pending calendar, catalogue and discovery writes',async t=>{
  const {store,caches} = fixture(t);
  const pending = delayResponse();
  const query = {
    includeMovies:false,
    sources:[{id:'huazidm',searchApiConfig:{request:{url:'https://fixture.invalid/catalog'}}}],
  };
  t.mock.method(globalThis,'fetch',async url=>{
    await pending.load();
    return Response.json(String(url).includes('/calendar') ? [{items:[]}] : {list:[{vodId:1,vodName:'影视'}]});
  });
  const all = () => Promise.all([fetchWeeklyCalendar(store),fetchDiscoverFeeds(query),fetchIndexCatalog(query)]);
  const first = all();
  await pending.started;
  await caches.video.clear();
  pending.finish();
  await first;
  assert.deepEqual(await caches.video.stats(),empty);
  await all();
  const stats = await caches.video.stats();
  assert.ok(stats.memoryBytes>0 && stats.diskBytes>0);
  caches.video.setEnabled(false);
  assert.equal((await fetchWeeklyCalendar(store,true)).cacheState,'disabled');
  assert.equal((await caches.video.stats()).diskBytes,stats.diskBytes);
  await caches.video.clear();
  await all();
  assert.deepEqual(await caches.video.stats(),empty);
});

test('comic host metadata and music recommendations use independent policies',async t=>{
  const {caches,proxy} = fixture(t);
  t.mock.method(globalThis,'fetch',async url=>{
    const route = new URL(url).pathname;
    if (route.includes('network2')) return Response.json({results:{api:['fixture.invalid']}});
    if (route.includes('/search/comic')) return Response.json({results:{list:[{name:'示例',path_word:'abc',cover:'https://fixture.invalid/a.jpg'}]}});
    return Response.json({playlist:{tracks:[{name:'public',id:9}]}});
  });
  const comic = () => searchComicsAll([{id:'fixture',mode:'copymanga'}],'test',{streamProxy:proxy.forModule('comic')});
  const music = () => fetchMusicDiscover(proxy.forModule('music'));
  const [results] = await comic();
  assert.equal(new URL(results.items[0].cover).searchParams.get('module'),'comic');
  await music();
  const musicStats = await caches.music.stats();
  assert.ok(musicStats.memoryBytes>0);
  assert.ok((await caches.comic.stats()).memoryBytes>0);
  await caches.comic.clear();
  assert.deepEqual(await caches.comic.stats(),empty);
  assert.deepEqual(await caches.music.stats(),musicStats);
  caches.music.setEnabled(false);
  caches.comic.setEnabled(false);
  await Promise.all([comic(),music()]);
  assert.deepEqual(await caches.music.stats(),empty);
  assert.deepEqual(await caches.comic.stats(),empty);
});
