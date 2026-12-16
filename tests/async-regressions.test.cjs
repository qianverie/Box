const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const { AppStore } = require('../electron/services/store.cjs');

function fixture(t) {
  const parent=fs.realpathSync(os.tmpdir());
  const dir=fs.mkdtempSync(path.join(parent,'box-p7-case-'));
  t.after(()=>{
    assert.equal(path.dirname(fs.realpathSync(dir)),parent);
    fs.rmSync(dir,{recursive:true,force:true});
  });
  const store=new AppStore(dir);
  store.updateSettings({downloadDir:path.join(dir,'out')});
  return store;
}

function deferred(){
  let resolve;
  const promise=new Promise(r=>{resolve=r});
  return {promise,resolve};
}

// Load each service with isolated, offline dependencies.
function service(file, mocks) {
  const src=fs.readFileSync(require.resolve(file),'utf8');
  const mod={exports:{}};
  const localRequire=require('node:module').createRequire(require.resolve(file));
  new Function('require','module','exports',src)(id=>mocks[id]??localRequire(id),mod,mod.exports);
  return mod.exports;
}

function routes(store,engine) {
  const table={};
  service('../electron/ipc/music.cjs',{'../services/musicEngine.cjs':engine})
    .register((name,fn)=>{table[name]=fn},{store});
  return table;
}

test('late profile and QR responses cannot reauthorize after logout or cancellation',async t=>{
  const store=fixture(t), profile=deferred(), check=deferred(), cleared=[];
  const api=routes(store,{
    getNeteaseAccountProfile:()=>profile.promise,
    createNeteaseQrLogin:async()=>({unikey:'test'}),
    checkNeteaseQrLogin:()=>check.promise,
    cancelNeteaseQr:k=>cleared.push(k),
  });
  store.saveNeteaseAuth({cookie:'test-only',updatedAt:1});
  const refresh=api['music:neteaseStatus']();
  api['music:neteaseLogout']();
  profile.resolve({userId:1});
  assert.equal((await refresh).loggedIn,false);
  assert.equal(store.getNeteaseAuth(),null);
  await api['music:neteaseQrCreate']();
  const pending=api['music:neteaseQrCheck']('test');
  api['music:neteaseQrCancel']('test');
  check.resolve({status:'authorized',cookie:'test-only',profile:{userId:1}});
  assert.equal((await pending).status,'expired');
  assert.deepEqual(cleared,['test']);
  assert.equal(store.getNeteaseAuth(),null);
});

test('playlist edits use the latest imported list, not the old popup copy',t=>{
  const store=fixture(t);
  const api=routes(store,{});
  api['music:playlistsSave']([{id:'old',name:'old'}]);
  store.importBackup({...store.exportBackup(),musicPlaylists:[{id:'restored',name:'restored'}]},{fromFile:true});
  const list=api['music:editPlaylist']({action:'add',name:'new'});
  assert.deepEqual(list.map(i=>i.name),['restored','new']);
  assert.deepEqual(api['music:editPlaylist']({action:'remove',id:'old'}),list);
});

test('reading and export do not silently substitute a missing source',t=>{
  const store=fixture(t);
  for(const [type,channels] of [['comic',['comic:details','comic:pages','downloads:comicChapter']],
    ['novel',['novel:details','novel:chapterContent','downloads:novelExport']]]){
    const table={};
    require('../electron/ipc/'+type+'.cjs').register((name,fn)=>{table[name]=fn},{store});
    for(const ch of channels)assert.throws(()=>table[ch]({sourceId:'gone'}),/移除/);
  }
});

test('watching the final episode during a check wins over the stale starting position',async t=>{
  const store=fixture(t), hold=deferred();
  const updater=service('../electron/services/updater.cjs',{'./sourceEngine.cjs':{fetchSourceDetails:()=>hold.promise}});
  const row={key:'a',sourceId:'fixture',mediaType:'video',totalEpisodes:1};
  store.saveSources([{id:'fixture',category:'anime'}]);
  store.upsertFavorite(row);
  store.upsertHistory({...row,episodeIndex:0});
  const job=updater.checkFavoritesUpdates(store);
  store.upsertHistory({...row,episodeIndex:1});
  hold.resolve({roads:[{episodes:[{name:'1'},{name:'2'}]}]});
  const checked=await job;
  assert.equal(checked.checkedCount,1);
  assert.equal(checked.favorites[0].hasNewEpisode,false);
});

function downloads(store,stubs={}){
  const {DownloadManager}=service('../electron/services/downloader.cjs',{
    './comicEngine.cjs':stubs, './novelEngine.cjs':stubs,
    child_process:{execSync:()=>''}
  });
  return new DownloadManager(store,{},{});
}

test('reject empty, HTML and split error pages without leaving files, allow valid binary content',async t=>{
  const store=fixture(t), dm=downloads(store);
  const dest=path.join(store.dataDir,'sample.mp4');
  const signal=new AbortController().signal;
  for(const resp of [new Response(''),new Response('bad',{headers:{'content-type':'text/html'}}),
    {headers:new Headers(),body:[Buffer.from('<ht'),Buffer.from('ml>oops</html>')]}]){
    await assert.rejects(dm._writeResponse('none',resp,dest,signal),/内容为空|返回了网页/);
    assert.ok(!fs.existsSync(dest)&&!fs.existsSync(dest+'.part'));
  }
  const media=Buffer.alloc(1024,0xa0);
  await dm._writeResponse('none',new Response(media),dest,signal);
  assert.deepEqual(fs.readFileSync(dest),media);
});

test('one missing chapter fails the export and does not create a placeholder file',async t=>{
  const store=fixture(t);
  const dm=downloads(store,{fetchNovelChapterContent:async(_,ch)=>({ok:!!ch.ok,text:ch.ok?'正文':''})});
  const args={novelTitle:'book',source:{},format:'txt',chapters:[{name:'A',ok:true},{name:'B'}]};
  const task=await dm.enqueueNovelExport(args);
  await Promise.all([...dm.pending]);
  assert.equal(task.status,'failed');
  assert.match(task.error,/1\/2.*B/);
  assert.deepEqual(fs.readdirSync(path.join(store.getSettings().downloadDir,'Novels')),[]);
  const retry=await dm.enqueueNovelExport({...args,chapters:args.chapters.slice(0,1)});
  await Promise.all([...dm.pending]);
  assert.equal(retry.status,'completed');
  assert.match(fs.readFileSync(retry.filePath,'utf8'),/正文/);
});

test('comic first failure aborts sibling requests, waits for cleanup and never fetches more pages',async t=>{
  const store=fixture(t), started=[], aborted=[];
  const dm=downloads(store,{fetchComicPages:async()=>({rawUrls:Array.from({length:12},(_,i)=>String(i))})});
  t.mock.method(global,'fetch',async(url,{signal})=>{
    started.push(url);
    if(url==='0')return new Response(null,{status:503});
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>resolve(new Response('late')),200);
      signal.addEventListener('abort',()=>{aborted.push(url);clearTimeout(timer);reject(signal.reason)},{once:true});
    });
  });
  const task=await dm.enqueueComicChapter({comicTitle:'demo',source:{},chapter:{name:'one'}});
  await Promise.all([...dm.pending]);
  assert.equal(task.status,'failed');
  assert.deepEqual(started,['0','1','2','3']);
  assert.equal(aborted.length,3);
  assert.equal(dm.activeControllers.size,0);
});

test('playback and downloads only receive their own window events and cancel independently',async t=>{
  const observers=new Set();
  let id=0;
  class Win extends EventEmitter {
    constructor(){super();this.webContents={id:++id,setAudioMuted(){},setUserAgent(){}}}
    async loadURL(){}
    isDestroyed(){return !!this.dead}
    destroy(){this.dead=true;this.emit('closed')}
  }
  const {resolveEpisodeStream,cancelActiveSniff}=service('../electron/services/sniffer.cjs',{
    electron:{BrowserWindow:Win,session:{fromPartition:()=>({})}},
    './sourceEngine.cjs':{getEffectiveSource:s=>s,detectChallengePage:()=>false},
    './domSanitizer.cjs':{attachWebContentsSanitizer(){}},
    './adBlocker.cjs':{isAdUrl:()=>false,addSniffObservers(_,__,observer){observers.add(observer);return ()=>observers.delete(observer)}},
  });
  t.after(()=>cancelActiveSniff());
  t.mock.method(global,'fetch',async()=>new Response('<body/>'));
  const run=owner=>resolveEpisodeStream({owner,episode:{url:'https://fixture.invalid/details'},source:{},timeoutMs:1500});
  const playback=run('player'),download=run('download');
  await new Promise(r=>setImmediate(r));
  assert.equal(observers.size,2);
  for(const o of [...observers])o.onRequest({webContentsId:1,url:'https://fixture.invalid/play.mp4'});
  assert.equal((await playback).streamUrl,'https://fixture.invalid/play.mp4');
  const second=run('player');
  await new Promise(r=>setImmediate(r));
  cancelActiveSniff('player');
  assert.equal((await second).ok,false);
  assert.equal(observers.size,1);
  for(const o of [...observers])o.onRequest({webContentsId:2,url:'https://fixture.invalid/download.mp4'});
  assert.equal((await download).streamUrl,'https://fixture.invalid/download.mp4');
  assert.equal(observers.size,0);
});
