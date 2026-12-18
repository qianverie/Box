const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const {CacheManager} = require('../electron/services/cacheManager.cjs');
const {createImageDisk} = require('../electron/services/imageDisk.cjs');
const {createCacheAdapters} = require('../electron/services/cacheAdapters.cjs');
const {StreamProxyServer} = require('../electron/services/streamProxy.cjs');
const {AppStore} = require('../electron/services/store.cjs');

const day = 86400000;
const image = {buf:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),contentType:'image/png'};
function directory(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'interlude-cache-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return root;
}
function fixture(t) {
  const dataDir=directory(t);
  let now=5000, locked=false;
  const clean=[], prefs={}, notify=[];
  const web=id=>({
    getCacheSize:async()=>180, clearCache:async()=>{clean.push(id);},
    clearStorageData(){assert.fail('Never clear user storage');},
  });
  const session={defaultSession:web('default'),fromPartition:web};
  const adapters={};
  for(const id of ['video','novel','comic','music','shared']) {
    adapters[id]={
      setEnabled:value=>{prefs[id]=value;},
      clear:async()=>{clean.push(id); if(locked && id==='novel')throw Error('locked');},
      stats:async()=>({diskBytes:5,memoryBytes:15}),
    };
  }
  const create=()=>new CacheManager({dataDir,session,adapters,now:()=>now,notify:event=>notify.push(event)});
  return {dataDir,create,prefs,notify,clean,advance:ms=>{now+=ms;},lock:value=>{locked=value;}};
}

test('only opted-in modules are cleared on schedule, missed cycles run once, manual clear resets the clock',async t=>{
  const x=fixture(t);
  const first=x.create();
  await first.sweep(true);
  assert.deepEqual(x.clean,[]);
  assert.ok((await first.status()).every(r=>r.period===0));
  await first.update({id:'comic',enabled:false,period:7});
  await first.update({id:'platforms',period:-1});
  await first.update({id:'music',period:30});
  x.advance(6*day);
  await first.sweep();
  assert.deepEqual(x.clean,[]);
  const manager=x.create();
  assert.equal(x.prefs.comic,false);
  assert.equal(manager.enabled('comic'),false);
  assert.equal(manager.enabled('novel'),true);
  await manager.sweep(true);
  assert.deepEqual(x.clean,['persist:media-platforms']);
  x.advance(day);
  await Promise.all([manager.sweep(),manager.sweep()]);
  assert.deepEqual(x.clean,['persist:media-platforms','comic']);
  x.advance(5*day);
  await manager.clear('comic');
  x.advance(2*day);
  await manager.sweep();
  assert.equal(x.clean.length,3);
  await manager.update({id:'comic',period:0});
  x.advance(60*day);
  await x.create().sweep(true);
  assert.deepEqual(x.clean.slice(3),['music','persist:netease-login','persist:media-platforms']);
  assert.deepEqual(x.notify.at(-1),{cleared:['music','platforms']});
});

test('cache IPC cannot name arbitrary paths, corrupt schedules default to manual and partial failures can be retried',async t=>{
  const x=fixture(t);
  const cfg=path.join(x.dataDir,'cache-policy-v1.json');
  fs.writeFileSync(cfg,'not json');
  const manager=x.create();
  manager.start();
  manager.start();
  manager.stop();
  for(const id of ['../','__proto__','toString',null,['all'],undefined]) await assert.rejects(manager.clear(id));
  for(const change of [{id:'platforms',enabled:false},{id:'music',period:0.1},{id:'video',enabled:'yes'},{id:'__proto__',period:1}]){
    await assert.rejects(manager.update(change));
  }
  assert.deepEqual(x.clean,[]);
  x.lock(true);
  const {failed,items}=await manager.clear('all');
  assert.deepEqual(failed,['novel']);
  assert.equal(items.find(r=>r.id==='novel').lastClear,0);
  assert.equal(items.find(r=>r.id==='video').httpBytes,180);
  assert.equal(items.find(r=>r.id==='shared').memoryBytes,15);
  assert.equal(items.find(r=>r.id==='comic').httpBytes,0);
  assert.ok(x.clean.includes('default'));
  assert.ok(x.clean.includes('persist:anime-browser'));
  x.lock(false);
  assert.deepEqual((await manager.clear('novel')).failed,[]);
  assert.equal((await x.create().status()).find(r=>r.id==='novel').failed,false);
});

test('public images survive restart within quota and expire; disabling stops new writes but leaves existing copies',async t=>{
  const dir=directory(t);
  let now=10000;
  const create=()=>createImageDisk(dir,{now:()=>now,maxFiles:2});
  const disk=create();
  const key='https://image.invalid/key?test=not-stored';
  await disk.write('music',key,{...image,maxAgeSeconds:30});
  const reboot=create();
  assert.deepEqual((await reboot.read('music',key)).buf,image.buf);
  assert.equal(await reboot.read('novel',key),null);
  assert.equal((await reboot.read('music',key)).maxAgeSeconds,30);
  const folder=path.join(dir,'image-cache-v1/music');
  const file=path.join(folder,fs.readdirSync(folder)[0]);
  assert.ok(!fs.readFileSync(file).includes(key));
  const music=reboot.forModule('music');
  music.setEnabled(false);
  assert.deepEqual((await reboot.read('music',key)).buf,image.buf);
  await reboot.write('music','other',image);
  assert.equal(await reboot.read('music','other'),null);
  now+=30001;
  assert.equal(await reboot.read('music',key),null);
  assert.equal((await music.stats()).diskBytes,0);
  music.setEnabled(true);
  await reboot.write('music','html',{buf:Buffer.from('<html>error response</html>')});
  await reboot.write('music','svg',{buf:Buffer.from('<svg xmlns="x">example</svg>')});
  await reboot.write('music','unknown',{buf:Buffer.alloc(100)});
  assert.equal((await music.stats()).diskBytes,0);
  for(const id of ['one','two','three']) await reboot.write('music',id,image);
  assert.equal(await reboot.read('music','one'),null);
  assert.deepEqual((await reboot.read('music','three')).buf,image.buf);
  assert.equal(fs.readdirSync(folder).length,2);
});

test('a late thumbnail cannot downgrade a large cover or evict an unrelated file',async t=>{
  const dir=directory(t);
  const create=()=>createImageDisk(dir,{maxFiles:2,limitBytes:2*(16+image.buf.length)});
  const disk=create();
  await disk.write('music','B',{...image,pixels:320});
  await disk.write('music','A',{...image,pixels:160});
  const large={...image, pixels:1024};
  await Promise.all([disk.write('music','A',large),disk.write('music','A',{...image,pixels:400})]);
  const cold=create();
  assert.ok(await cold.read('music','A',1024));
  assert.ok(await cold.read('music','B',160));
  assert.equal(await cold.read('music','B',800),null);
  assert.equal((await cold.forModule('music').stats()).diskBytes,2*(image.buf.length+16));
  await Promise.all([cold.write('music','C',large),cold.forModule('music').clear()]);
  assert.equal((await create().forModule('music').stats()).diskBytes,0);
});

test('music grows beyond 1800 entries and evicts only the excess at 4 GiB',async t=>{
  const dir=directory(t);
  const folder=path.join(dir,'image-cache-v1','music');
  // 2048 virtual files, including their headers, fill the budget exactly.
  // Reading or writing a multi-gigabyte fixture would dwarf the actual test.
  const files=new Map(Array.from({length:2048},(_,i)=>
    [path.join(folder,i.toString(16).padStart(64,'0')+'-800.ilimg'), i]));
  const removed=[];
  const fsp=fs.promises;
  const {readdir,lstat,open,unlink}=fsp;
  t.mock.method(fsp,'readdir',async (p,...options)=>p===folder
    ? [...files.keys()].map(f=>path.basename(f)) : readdir(p,...options));
  t.mock.method(fsp,'lstat',async (p,...options)=>files.has(p)
    ? {isFile:()=>true,isSymbolicLink:()=>false,nlink:1,mtimeMs:files.get(p),size:2*1024**2}
    : lstat(p,...options));
  t.mock.method(fsp,'open',async (p,...options)=>files.has(p)
    ? {read:async buf=>buf.write('ILI1'),close:async()=>{}} : open(p,...options));
  t.mock.method(fsp,'unlink',async p=>files.has(p)?removed.push(files.get(p)):unlink(p));
  const music=createImageDisk(dir).forModule('music');
  await music.write('newest',{...image,pixels:400});
  assert.deepEqual(removed,[0]);
  assert.deepEqual((await music.read('newest',160)).buf,image.buf);
});

test('cold music lookup verifies only the requested file and the next write still enforces quota',async t=>{
  const dir=directory(t);
  const disk=createImageDisk(dir);
  for (const key of ['one','two','three']) await disk.write('music',key,{...image,pixels:800});
  const fsp=fs.promises;
  const stats=t.mock.method(fsp,'lstat');
  const opens=t.mock.method(fsp,'open');
  const cold=createImageDisk(dir,{maxFiles:3});
  assert.ok(await cold.read('music','one',160));
  assert.equal(await cold.read('music','absent',160),null);
  assert.equal(stats.mock.calls.filter(c=>c.arguments[0].endsWith('.ilimg')).length,1);
  assert.equal(opens.mock.callCount(),0);
  await cold.write('music','four',{...image,pixels:800});
  assert.ok(await cold.read('music','one',320),'the cold hit should still be in the LRU');
  assert.equal((await cold.forModule('music').stats()).diskBytes,3*(image.buf.length+16));
  assert.ok(await cold.read('music','four',400));
});

test('scoped clear invalidates pending writes and ignores unrelated files, links and foreign headers',async t=>{
  const dir=directory(t),disk=createImageDisk(dir);
  const comic=disk.forModule('comic');
  await disk.write('novel','same',image);
  await disk.write('comic','same',image);
  const folder=path.join(dir,'image-cache-v1/comic');
  const foreign='a'.repeat(64)+'.ilimg';
  const original=path.join(folder,'do-not-touch');
  fs.writeFileSync(path.join(folder,foreign),'unrelated');
  fs.writeFileSync(original,'ILI1 personal');
  fs.linkSync(original,path.join(folder,'b'.repeat(64)+'.ilimg'));
  assert.equal((await comic.stats()).diskBytes,image.buf.length+16);
  await Promise.all([disk.write('comic','pending',image),comic.clear()]);
  assert.equal((await comic.stats()).diskBytes,0);
  assert.equal(await disk.read('comic','pending'),null);
  assert.equal(fs.readdirSync(folder).length,3);
  assert.equal(fs.readFileSync(path.join(folder,foreign),'utf8'),'unrelated');
  assert.ok(await disk.read('novel','same'));
  const link=path.join(dir,'image-cache-v1/music');
  fs.symlinkSync(path.join(dir,'image-cache-v1/novel'),link,process.platform==='win32'?'junction':'dir');
  await assert.rejects(disk.forModule('music').clear());
  assert.ok(await disk.read('novel','same'));
});

test('full cleanup operates only on generated content even when downloads are beside it',async t=>{
  const dir=directory(t);
  const store=new AppStore(dir);
  const {dataDir}=store;
  const disk=createImageDisk(dataDir);
  const streamProxy=new StreamProxyServer({imageDisk:disk});
  const manager=new CacheManager({dataDir,adapters:createCacheAdapters({store,streamProxy})});
  const names=['downloads.json','episode.mp4','book.txt','chapter.cbz','netease-auth.json','favorites.json','history.json','musicPlaylists.json','platforms.json'];
  for(const name of names) fs.writeFileSync(path.join(dataDir,name),'["preserve"]');
  await disk.write('novel','one',image);
  await disk.write('music','two',image);
  await manager.clear('novel');
  assert.ok(await disk.read('music','two'));
  assert.equal(await disk.read('novel','one'),null);
  const result=await manager.clear('all');
  assert.deepEqual(result.failed,[]);
  assert.equal(await disk.read('music','two'),null);
  for(const name of names) assert.equal(fs.readFileSync(path.join(dataDir,name),'utf8'),'["preserve"]');
});
