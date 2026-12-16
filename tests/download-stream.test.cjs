const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { orderedParts, writeDownload } = require('../electron/services/downloadStream.cjs');
const { DownloadManager } = require('../electron/services/downloader.cjs');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'interlude-stream-'));
  t.after(() => fs.rmSync(dir, {recursive:true,force:true}));
  const saves = [];
  const store = {
    dataDir:dir, getSettings:() => ({ downloadDir:dir }), getDownloads:() => [],
    saveDownloads:tasks => saves.push(structuredClone(tasks)),
  };
  const manager = new DownloadManager(store, null, {});
  manager.ffmpegPath = null;
  return {manager, dir, saves};
}

test('a stalled first part bounds both queued work and completed buffers', async () => {
  const ids = Array.from({length:50}, (_,i) => i);
  const started = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const input = orderedParts(ids, async i => {
    started.push(i);
    if (!i) await gate;
    return i;
  }, new AbortController().signal);
  const first = input.next();
  await delay(20);
  assert.deepEqual(started,[0,1,2,3,4]);
  release();
  const result = [(await first).value];
  for await (const value of input) result.push(value);
  assert.deepEqual(result,ids);
});

test('a later failure aborts sibling requests and removes only its own stage file', async t => {
  const {dir} = fixture(t);
  const file = path.join(dir,'fail.ts');
  let cancelled = 0;
  const request = async (i,signal) => {
    if (i === 2) throw Error('offline');
    try { await delay(3000,null,{signal}); }
    catch (error) { cancelled++; throw error; }
  };
  await assert.rejects(writeDownload(file, ({signal}) => orderedParts([0,1,2,3],request,signal),
    new AbortController().signal), /offline/);
  assert.equal(cancelled,3);
  assert.deepEqual(fs.readdirSync(dir),[]);
  fs.writeFileSync(file+'.part','other');
  await assert.rejects(writeDownload(file,[Buffer.from('new')],new AbortController().signal),/EEXIST/);
  assert.equal(fs.readFileSync(file+'.part','utf8'),'other');
});

test('HLS with variable latency retries a transient error and writes in playlist order', async t => {
  const {manager,dir} = fixture(t);
  const ids = Array.from({length:23}, (_,i) => i);
  const attempts = {};
  t.mock.method(global,'fetch',async url => {
    if (url.endsWith('.m3u8')) return new Response('#EXTM3U\n'+ids.join('\n'));
    const id = Number(new URL(url).pathname.slice(1));
    attempts[id] = (attempts[id] || 0) + 1;
    if (id === 2 && attempts[id] === 1) return new Response(null,{status:503});
    if (id % 5 === 0) await delay(5);
    return new Response(Buffer.from([id]));
  });
  await manager._downloadHls('id','test',dir,'https://fixture.invalid/sample.m3u8','','',new AbortController());
  assert.equal(attempts[2],2);
  assert.deepEqual(fs.readFileSync(path.join(dir,'test.ts')),Buffer.from(ids));
  assert.deepEqual(fs.readdirSync(dir),['test.ts']);
});

test('direct downloads stream bytes and handle cancellation and interrupted bodies', async t => {
  const {manager,dir} = fixture(t);
  const file = path.join(dir,'sample.mp4');
  const ok = new AbortController();
  assert.equal(await manager._writeResponse('id',new Response('valid data'),file,ok.signal),10);
  assert.equal(fs.readFileSync(file,'utf8'),'valid data');
  for (const abort of [true,false]) {
    const controller = new AbortController();
    async function* body() {
      yield Buffer.alloc(20000);
      if (abort) controller.abort();
      else throw Error('broken body');
    }
    await assert.rejects(manager._writeResponse('id',{headers:new Headers(),body:body()},
      path.join(dir,'other.mp4'),controller.signal),abort ? /abort/i : /broken body/);
    assert.deepEqual(fs.readdirSync(dir),['sample.mp4']);
  }
});

test('progress checkpoints are throttled but terminal state is durable and cannot be overwritten', t => {
  const {manager,saves} = fixture(t);
  manager.tasks = [{id:'id',status:'resolving'}];
  manager._updateTask('id',{status:'downloading'});
  const count = saves.length;
  for (let i=0;i<2000;i++) manager._updateTask('id',{downloadedBytes:i});
  assert.equal(saves.length,count);
  assert.equal(manager.list()[0].downloadedBytes,1999);
  manager.cancel('id');
  manager._updateTask('id',{status:'completed',percent:100},true);
  assert.equal(saves.at(-1)[0].status,'cancelled');
  assert.equal(manager.list()[0].status,'cancelled');
  assert.equal(saves.length,count+1);
});

test('shutdown waits for the file to be released and blocks new work', async t => {
  const {manager,dir}=fixture(t);
  let started;
  const ready = new Promise(resolve => {started=resolve;});
  t.mock.method(global,'fetch',async (url,{signal}) => {
    if (url.endsWith('.m3u8')) return new Response('#EXTM3U\none\ntwo\nthree');
    if (url.endsWith('/one')) return new Response(Buffer.alloc(2000));
    started();
    await delay(5000,null,{signal});
    throw Error('unexpected');
  });
  const task = {animeTitle:'sample',episode:{name:'test'},source:{},
    streamInfo:{ok:true,rawStreamUrl:'https://fixture.invalid/movie.m3u8'}};
  await manager.enqueue(task);
  await ready;
  assert.equal(manager.activeControllers.size,1);
  await manager.shutdown();
  assert.equal(manager.activeControllers.size,0);
  assert.equal(manager.list()[0].status,'cancelled');
  assert.deepEqual(fs.readdirSync(dir),[]);
  await assert.rejects(manager.enqueue(task),/正在退出/);
});

test('poster and comic image caches evict by byte size, entry count and recency', async () => {
  const {StreamProxyServer} = require('../electron/services/streamProxy.cjs');
  const proxy=new StreamProxyServer();
  assert.equal(proxy.maxImageCacheBytes,64*1024*1024);
  proxy.maxImageCacheBytes=10;
  proxy.maxImageCacheEntries=3;
  const add=(key,len)=>proxy._cacheImage('https://fixture.invalid/'+key+'::',Buffer.alloc(len),'image/jpeg');
  add('a',4);add('b',4);
  const url=new URL('http://localhost/proxy-image?url=https://fixture.invalid/a');
  const res={writeHead:code=>assert.equal(code,200),end:buf=>assert.equal(buf.length,4)};
  await proxy._handleImageProxy({},res,url);
  add('c',5);
  assert.equal(proxy.imageCacheBytes,9);
  assert.ok(proxy.imageCache.has('https://fixture.invalid/a::'));
  assert.ok(!proxy.imageCache.has('https://fixture.invalid/b::'));
  add('c',3);add('d',1);add('e',1);
  assert.equal(proxy.imageCacheBytes,5);
  assert.equal(proxy.imageCache.size,3);
  add('large',30);
  assert.equal(proxy.imageCacheBytes,5);
  for (let i=0;i<20;i++) proxy._cacheFailure(String(i),{at:Date.now()});
  assert.equal(proxy.negativeImageCache.size,3);
  proxy.stop();
  assert.equal(proxy.imageCacheBytes,0);
  assert.equal(proxy.negativeImageCache.size,0);
});
