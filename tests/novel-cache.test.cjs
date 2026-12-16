const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {createNovelCache} = require('../electron/services/novelCache.cjs');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'interlude-read-'));
  t.after(() => fs.rmSync(dir,{force:true,recursive:true}));
  return dir;
}
const chapters = Array.from({length:5}, (_,i) => ({url:'https://book.invalid/' + i, name:'第' + i + '章'}));
const toc = () => ({title:'样本', chapters, cover:'http://127.0.0.1:1/temp'});
const page = () => ({ok:true,text:'段落正文'});
const offline = () => { throw Error('offline'); };
const book = ['demo','https://book.invalid/1'];

test('after restart, cached TOC and body are usable offline, uncached chapters do not replace progress',async t => {
  const dir=fixture(t);
  let cache=createNovelCache(dir);
  assert.equal((await cache.details(...book,toc)).cacheState,'saved');
  await cache.chapter(...book,chapters[1],page);
  cache=createNovelCache(dir);
  let requests=0;
  const fail=()=>{requests++;offline();};
  const detail=await cache.details(...book,fail);
  assert.equal(detail.cover,undefined);
  assert.equal(detail.cacheState,'local');
  assert.equal((await cache.chapter(...book,chapters[1],fail)).text,'段落正文');
  assert.equal(requests,0);
  assert.deepEqual(await cache.cached(...book,chapters),[1]);
  await assert.rejects(cache.chapter(...book,chapters[2],offline),/offline/);
  await assert.rejects(cache.chapter('other',book[1],chapters[1],offline),/offline/);
  await assert.rejects(cache.chapter('demo','another',chapters[1],offline),/offline/);
  await assert.rejects(cache.chapter(...book,{...chapters[1],name:'另一章'},offline),/offline/);
});

test('expired TOC, manual refresh and a temporary partial or empty catalog preserve the last complete copy', async t => {
  let time=1;
  const cache=createNovelCache(fixture(t),{now:()=>time});
  await cache.details(...book,toc);
  time+=3600000;
  assert.equal((await cache.details(...book,offline)).cacheState,'fallback');
  assert.equal((await cache.details(...book,()=>({chapters:[]}))).cacheState,'fallback');
  assert.equal((await cache.details(...book,()=>({chapters:chapters.slice(0,1)}))).cacheState,'incomplete');
  assert.deepEqual((await cache.details(...book,offline)).chapters,chapters);
  await cache.details(...book,toc);
  assert.equal((await cache.details(...book,offline,true)).cacheState,'fallback');
  const extended=[...chapters,{url:'new',name:'更新'}];
  await cache.details(...book,()=>({chapters:extended}),true);
  assert.deepEqual((await cache.details(...book,offline)).chapters,extended);
});

test('prefetch is shared, per-book clear invalidates pending writes and leaves other books intact',async t => {
  const cache=createNovelCache(fixture(t));
  await cache.chapter('demo','other',chapters[0],page);
  await cache.details(...book,toc);
  let release;
  const first=cache.chapter(...book,chapters[0],()=>new Promise(r=>{release=r;}));
  const second=cache.chapter(...book,chapters[0],offline);
  assert.equal(second,first);
  await cache.clear(...book);
  release(page());
  assert.equal((await first).cacheState,'unsaved');
  await assert.rejects(cache.details(...book,offline),/offline/);
  assert.deepEqual(await cache.cached(...book,chapters),[]);
  assert.deepEqual(await cache.cached('demo','other',chapters),[0]);
});

test('entry and byte budgets retain the current directory and recent chapters',async t => {
  const dir=fixture(t);
  const cache=createNovelCache(dir,{maxFiles:3,maxBytes:2400});
  await cache.details(...book,toc);
  for(const chapter of chapters)await cache.chapter(...book,chapter,page);
  assert.deepEqual(await cache.cached(...book,chapters),[3,4]);
  assert.equal((await cache.details(...book,offline)).cacheState,'local');
  const big=()=>({ok:true,text:'x'.repeat(1620)});
  await cache.chapter(...book,chapters[0],big);
  assert.deepEqual(await cache.cached(...book,chapters),[0]);
  const root=path.join(dir,'novel-cache-v1');
  assert.ok(fs.readdirSync(root).reduce((sum,n)=>sum+fs.statSync(path.join(root,n)).size,0)<=2400);
});

test('invalid body, damaged cache and unwritable cache cannot prevent live reading',async t => {
  const dir=fixture(t), cache=createNovelCache(dir);
  await assert.rejects(cache.chapter(...book,chapters[0],()=>({ok:true,text:' '})),/暂无/);
  await cache.chapter(...book,chapters[0],page);
  const folder=path.join(dir,'novel-cache-v1');
  fs.writeFileSync(path.join(folder,fs.readdirSync(folder)[0]),'bad');
  assert.equal((await cache.chapter(...book,chapters[0],page)).cacheState,'saved');
  const file=path.join(dir,'file');
  fs.writeFileSync(file,'occupied');
  const bad=createNovelCache(file);
  assert.equal((await bad.details(...book,toc)).cacheState,'unsaved');
  assert.equal((await bad.chapter(...book,chapters[0],page)).text,'段落正文');
});
