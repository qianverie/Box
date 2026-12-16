const {test}=require('node:test');
const assert=require('node:assert/strict');
const {searchMusicAll, resolveMusicTrack, fetchTrackInfo}=require('../electron/services/musicEngine.cjs');
const {mediaUrl,fetchMedia,presentMusic}=require('../electron/services/neteaseMedia.cjs');
const {register}=require('../electron/ipc/music.cjs');
const {mountIpc}=require('../electron/ipc/index.cjs');
const {StreamProxyServer}=require('../electron/services/streamProxy.cjs');

const auth={cookie:'test-only',profile:{userId:2}};
const track={id:'123',sourceId:'netease-web',title:'同名',rawCover:'https://p3.music.126.net/album.jpg'};
test('restored artwork and timed text never request a stream or rely on a playlist match',async t=>{
  const f=fixture(t);
  assert.equal(await fetchTrackInfo({id:'123',provider:'joox'}),null);
  assert.equal(f.calls.length,0);
  const info=await fetchTrackInfo({id:'123',sourceId:'netease-web'});
  assert.equal(info.cover,'https://p4.music.126.net/art.jpg');
  assert.equal(info.lyric,'[00:00]sample');
  assert.equal(info.tlyric,'[00:00]翻译');
  assert.equal(info.playUrl,undefined);
  assert.equal(f.calls.length,2);
  assert.ok(f.calls.every(c=>!c.url.pathname.includes('player/url')));
});

const stream={code:200,id:123,url:'http://m801.music.126.net/a.flac',level:'lossless',type:'flac',br:646443};
function fixture(t){
  const real=global.fetch;
  const f={player:{code:200,data:[stream]},calls:[]};
  global.fetch=async (input,options)=>{
    const url=new URL(input);
    f.calls.push({url,options});
    if (url.origin !== 'https://music.163.com') throw Error('unexpected provider');
    if (url.pathname==='/api/cloudsearch/pc') return Response.json({code:200,result:{songs:[
      {name:'同名',id:123,url_id:'wrong',al:{picUrl:'https://other.invalid/wrong.jpg'}},
      {name:'同名',id:456},
    ]}});
    if (url.pathname.endsWith('/player/url/v1')){
      if(f.hold)await f.hold;
      return Response.json(f.player);
    }
    if(url.pathname==='/api/song/lyric') return Response.json(f.noLyric?{}:{lrc:{lyric:'[00:00]sample'},tlyric:{lyric:'[00:00]翻译'}});
    if(url.pathname.endsWith('/song/detail'))return Response.json({songs:[{id:123,al:{picUrl:'https://p4.music.126.net/art.jpg'}}]});
    throw Error('unhandled endpoint');
  };
  t.after(()=>{
    global.fetch=real;
    assert.ok(f.calls.every(c=>c.url.origin==='https://music.163.com' && c.options.redirect==='error'));
  });
  return f;
}

test('legacy source settings cannot select a mirror, even after import',async t=>{
  const f=fixture(t);
  const results=await searchMusicAll([{id:'gd-joox',enabled:true},{id:'netease-web',enabled:false}],'同名',null,auth);
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].url.pathname,'/api/cloudsearch/pc');
  assert.deepEqual(results.map(g=>g.sourceId),['netease-web']);
  assert.deepEqual(results[0].items.map(row=>row.id),['123','456']);
  assert.equal(results[0].items[0].cover,'');
  assert.equal(results[0].items[0].urlId,'123');
});

test('account player only trusts matching IDs, service-declared format and actual bitrate',async t=>{
  const f=fixture(t);
  const result=await resolveMusicTrack({...track,sourceId:'gd-netease',urlId:'111',lyricId:'999'},null,auth);
  assert.ok(result.ok);
  assert.equal(result.playUrl,'https://m801.music.126.net/a.flac');
  assert.equal(result.rawUrl,undefined);
  assert.equal(result.format,'FLAC');
  assert.equal(result.br,646);
  assert.equal(result.resolvedVia,'netease-account');
  assert.equal(result.tlyric,'[00:00]翻译');
  assert.equal(f.calls.length,2);
  assert.equal(f.calls[1].url.searchParams.get('id'),'123');
  assert.ok(f.calls[0].options.headers.Cookie.includes('test-only'));
  assert.equal(f.calls[1].options.headers.Cookie,undefined);
});

test('guest stream and recovered cover are official, missing lyrics cause no external requests',async t=>{
  const f=fixture(t);
  f.noLyric=true;
  f.player={code:200,data:[{...stream,br:128000,type:'mp3',level:'standard'}]};
  const result=await resolveMusicTrack({...track,rawCover:'https://old.invalid/cover'},null);
  assert.equal(result.resolvedVia,'netease-public');
  assert.equal(result.cover,'https://p4.music.126.net/art.jpg');
  assert.equal(result.lyric,'');
  assert.equal(result.br,128);
  assert.equal(f.calls.length,3);
});

test('trial, restrictions, wrong ID and off-platform URLs are never substituted or played',async t=>{
  const f=fixture(t);
  for(const [item,reason] of [
    [{...stream,freeTrialInfo:{start:0,end:30}},'preview'],
    [{...stream,url:null,code:403},'rights'],
    [{...stream,id:456},'mismatch'],
    [{...stream,url:'https://music.163.com.other.invalid/file.mp3'},'address'],
    [{...stream,url:'https://music.163.com@else.invalid/file.mp3'},'address'],
    [{...stream,code:401},'login'],
  ]){
    f.player={code:200,data:[item]};
    const before=f.calls.length;
    const result=await resolveMusicTrack(track,null,auth);
    assert.equal(result.code,reason);
    assert.equal(result.ok,false);
    assert.equal(result.playUrl,undefined);
    assert.equal(f.calls.length,before+1);
  }
  assert.ok(f.calls.every(c=>c.url.pathname.endsWith('/player/url/v1')));
});

test('obsolete favorites stay removable and unsupported IDs never become a different track',async t=>{
  const f=fixture(t);
  const old={...track,key:'music::gd-joox::123',sourceId:'gd-joox',provider:'joox',cover:'https://old.invalid/x'};
  const restored=presentMusic(old);
  assert.equal(restored.key,old.key);
  assert.equal(restored.cover,'');
  assert.equal(restored.requiresSearch,true);
  for(const invalid of [old,{...track,id:'1?x=y'},{...track,sourceId:'custom'},{...track,id:0}]){
    assert.equal((await resolveMusicTrack(invalid,null,auth)).code,'legacy');
  }
  assert.equal(f.calls.length,0);
  const {parseSession}=await import('../src/modules/music/playbackMemory.mjs');
  const memory=parseSession(JSON.stringify({at:Date.now(),index:0,seconds:30,songs:[old,track]}));
  assert.equal(memory.songs.length,1);
  assert.equal(memory.songs[0].id,'123');
  assert.equal(memory.seconds,0);
});

test('a CDN redirect cannot send media requests or account headers outside NetEase',async t=>{
  const real=global.fetch,requests=[];
  t.after(()=>{global.fetch=real;});
  global.fetch=async(url,opts)=>{
    requests.push({url,opts});
    return new Response(null,{status:302,headers:{location:'https://unknown.invalid/track.mp3'}});
  };
  await assert.rejects(fetchMedia(stream.url,{headers:{Cookie:'test-only',Range:'bytes=0-4'}}),/地址/);
  assert.equal(requests.length,1);
  assert.equal(requests[0].opts.headers.Cookie,undefined);
  assert.equal(requests[0].opts.headers.Range,'bytes=0-4');
  assert.equal(mediaUrl('https://music.126.net.other.invalid/file'),'');
  assert.equal(new StreamProxyServer().buildAudioProxyUrl('https://other.invalid/song.mp3'),'');
});

test('an authorization response from before an account switch is discarded',async t=>{
  const f=fixture(t);
  let release,account=auth;
  f.hold=new Promise(resolve=>{release=resolve;});
  const handlers={};
  register((name,fn)=>{handlers[name]=fn;},{store:{getNeteaseAuth:()=>account}});
  const output=handlers['music:resolveTrack'](track);
  account=null;
  release();
  const result=await output;
  assert.equal(result.code,'changed');
  assert.equal(result.playUrl,undefined);
});

test('only a validated official song page can be opened and download IPC is gone',async()=>{
  const handlers={},opened=[];
  const unmount=mountIpc({handle:(key,fn)=>{handlers[key]=fn},removeHandler:key=>delete handlers[key]},
    {shell:{openExternal:url=>opened.push(url)},syncAudio(){}});
  try{
    assert.equal(handlers['downloads:musicTrack'],undefined);
    assert.equal(handlers['music:sourcesSave'],undefined);
    assert.equal(handlers['proxy:audioUrl'],undefined);
    handlers['music:openOfficial']({},track);
    assert.throws(()=>handlers['music:openOfficial']({},{...track,id:'12&evil'}),/搜索/);
    assert.deepEqual(opened,['https://music.163.com/#/song?id=123']);
  }finally{unmount();}
});
