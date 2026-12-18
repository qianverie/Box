const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {LocalMusic}=require('../electron/services/localMusic.cjs');
const {register}=require('../electron/ipc/localMusic.cjs');
const {StreamProxyServer}=require('../electron/services/streamProxy.cjs');
const {editLocalPlaylist,presentPlaylists}=require('../electron/services/musicPlaylists.cjs');
const {AppStore}=require('../electron/services/store.cjs');

function clip() {
  const wav=Buffer.alloc(44+8000*2,128);
  wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(8000,28);
  wav.writeUInt16LE(1,32);wav.writeUInt16LE(8,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
  return wav;
}
async function fixture(t) {
  const base=fs.realpathSync(os.tmpdir());
  const dir=fs.mkdtempSync(path.join(base,'interlude-local-audio-'));
  const store=new AppStore(dir);
  const folder=path.join(dir,'sample');
  const file=path.join(folder,'private','歌手 - 第一首.WAV');
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,clip());
  fs.writeFileSync(file.slice(0,-4)+'.lrc','[00:00]测试字幕');
  let enabled=true;
  const create=()=>new LocalMusic(store.dataDir,()=>proxy.port,()=>enabled);
  const local=create();
  const proxy=new StreamProxyServer({localMusic:local});
  await proxy.start();
  t.after(()=>{
    proxy.stop();
    assert.equal(path.dirname(fs.realpathSync(dir)),base);
    assert.match(path.basename(dir),/^interlude-local-audio-/);
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:4});
  });
  return {local,create,folder,file,dir,store,disable:()=>{enabled=false}};
}
test('local imports use system selections, deduplicate and never expose file paths or copy files', async t=>{
  const {local,folder,file,create}=await fixture(t);
  const routes=new Map();
  let picked={canceled:true};
  register((id,fn)=>routes.set(id,fn),{localMusic:local,getWindow:()=>null,dialog:{showOpenDialog:async()=>picked}});
  const choose=routes.get('localMusic:pick');
  assert.deepEqual(await choose('files'),{cancelled:true});
  await assert.rejects(choose(file),/选择/);
  picked={filePaths:[file,file]};
  const result=await choose('files');
  assert.equal(result.added,1);
  assert.equal(result.tracks[0].artist,'歌手');
  assert.equal(result.tracks[0].title,'第一首');
  assert.equal(result.tracks[0].durationSec,2);
  assert.doesNotMatch(JSON.stringify(result),/private|file:|local-music\//);
  fs.writeFileSync(path.join(folder,'bad.mp3'),'not music');
  fs.writeFileSync(path.join(folder,'ignore.txt'),'private');
  picked={filePaths:[folder]};
  const scan=await choose('folder');
  assert.equal(scan.added,0);
  assert.equal(scan.skipped,1);
  assert.equal(scan.folderCount,1);
  const cold=create();
  assert.deepEqual(cold.list(),{tracks:result.tracks,folderCount:1});
  const second=path.join(folder,'second.wav');
  fs.writeFileSync(second,clip());
  assert.equal((await cold.rescan()).added,1);
  const id=result.tracks[0].id;
  assert.throws(()=>cold.remove(['unknown']),/已变更/);
  cold.remove([id]);
  assert.deepEqual(fs.readFileSync(file),clip());
  assert.equal((await cold.rescan()).tracks.length,1);
  assert.equal((await cold.resolve(id)).ok,false);
  assert.equal((await cold.importPaths([file],false)).added,1);
  assert.ok(cold.lookup(id));
});
test('the local player serves only registered audio, with seek, lyric, HEAD and revoked access',async t=>{
  const {local,file,disable}=await fixture(t);
  const {tracks:[row]}=await local.importPaths([file],false);
  assert.match(row.id,/^local-[a-f0-9]{64}$/);
  const media=await local.resolve(row.id);
  assert.equal(media.ok,true);
  assert.match(media.lyric,/测试字幕/);
  assert.match(media.playUrl,/^http:\/\/127\.0\.0\.1:\d+\/local-music\/[a-f0-9]{48}$/);
  assert.equal((await local.resolve(file)).ok,false);
  const head=await fetch(media.playUrl,{method:'HEAD'});
  assert.equal(head.status,200);
  assert.equal(head.headers.get('content-length'),String(clip().length));
  const part=await fetch(media.playUrl,{headers:{Range:'bytes=2-80',Origin:'null'}});
  assert.equal(part.status,206);
  assert.equal(part.headers.get('content-range'),'bytes 2-80/'+clip().length);
  assert.equal(part.headers.get('access-control-allow-origin'),'null');
  assert.deepEqual(Buffer.from(await part.arrayBuffer()),clip().subarray(2,81));
  const suffix=await fetch(media.playUrl,{headers:{Range:'bytes=-13'}});
  assert.deepEqual(Buffer.from(await suffix.arrayBuffer()),clip().subarray(-13));
  assert.equal((await fetch(media.playUrl,{headers:{Range:'bytes=144444-'}})).status,416);
  assert.equal((await fetch(media.playUrl,{headers:{Origin:'https://example.invalid'}})).status,403);
  assert.equal((await fetch(media.playUrl+'a')).status,403);
  assert.equal((await fetch(media.playUrl.replace('local-music','local-art'))).status,403);
  disable();
  assert.equal((await fetch(media.playUrl)).status,403);
});
test('playlist records rebind local IDs, unavailable tracks stay local, and changed files require a rescan',async t=>{
  const {store,local,file}=await fixture(t);
  const {tracks:[track]}=await local.importPaths([file],false);
  const saved=editLocalPlaylist(store,{action:'add',name:'音乐库',tracks:[{...track,file:'sensitive-path',playUrl:'secret-url'}]},local);
  assert.doesNotMatch(JSON.stringify(store.getJsonList('musicPlaylists')),/sensitive-path|secret-url|127\.0\.0\.1/);
  assert.equal(presentPlaylists(saved,null,local)[0].tracks[0].provider,'local');
  const old=await local.resolve(track.id);
  fs.appendFileSync(file,'changed');
  assert.equal((await fetch(old.playUrl)).status,404);
  assert.equal((await local.resolve(track.id)).ok,false);
  local.remove([track.id]);
  assert.equal((await fetch(old.playUrl)).status,403);
  assert.equal(presentPlaylists(saved,null,local)[0].tracks[0].unavailable,true);
});
test('rescan marks a missing file, revokes the old URL and rebinds when the original returns',async t=>{
  const {local,file,folder}=await fixture(t);
  const {tracks:[row]}=await local.importPaths([folder],true);
  const {playUrl}=await local.resolve(row.id);
  const moved=path.join(folder,'moved.wav');
  fs.renameSync(file,moved);
  const scan=await local.rescan();
  assert.equal(scan.tracks.find(t=>t.id===row.id).unavailable,true);
  assert.equal((await fetch(playUrl)).status,403);
  assert.equal(local.lookup(row.id),null);
  fs.renameSync(moved,file);
  fs.writeFileSync(file.slice(0,-4)+'.lrc','\uFEFF[00:00]双字节字幕','utf16le');
  const restored=await local.rescan();
  assert.equal(restored.tracks.filter(t=>!t.unavailable).length,1);
  assert.equal(local.lookup(row.id).id,row.id);
  const media=await local.resolve(row.id);
  assert.notEqual(media.playUrl,playUrl);
  assert.equal(media.lyric,'[00:00]双字节字幕');
});

test('folder scans do not follow directory junctions', async t=>{
  const {local,folder,dir}=await fixture(t);
  const outside=path.join(dir,'unselected');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside,'other.wav'),clip());
  fs.symlinkSync(outside,path.join(folder,'linked'),process.platform==='win32'?'junction':'dir');
  assert.equal((await local.importPaths([folder],true)).tracks.length,1);
});

test('favorite writes use only the stable metadata of an indexed local song',async t=>{
  const {local,file,store}=await fixture(t);
  const {tracks:[track]}=await local.importPaths([file],false);
  const routes=new Map();
  require('../electron/ipc/library.cjs').register((key,fn)=>routes.set(key,fn),{
    store,localMusic:local,filterClean:value=>value,
  });
  const save=routes.get('favorites:upsert');
  const token=(await local.resolve(track.id)).playUrl;
  save({...track,mediaType:'music',title:'fake',file,cover:token,playUrl:token});
  const [favorite]=store.getFavorites();
  assert.equal(favorite.title,track.title);
  assert.equal(favorite.key,'music::local::'+track.id);
  assert.doesNotMatch(JSON.stringify(favorite),/127\.0\.0\.1|private|playUrl|local-art/);
  local.remove([track.id]);
  assert.throws(()=>save(favorite),/重新导入/);
});
