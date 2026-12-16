import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dailyForAccount, dailyNotice, quickPlayList, coverThumbnail } from '../src/modules/music/discovery.mjs';

const require = createRequire(import.meta.url);
const {fetchMusicDiscover,resetMusicDiscover}=require('../electron/services/musicEngine.cjs');
const route=require('../electron/ipc/music.cjs');
const account={profile:{userId:20,nickname:'test'},cookie:'test-only'};
const signedIn={loggedIn:true,profile:account.profile};
const songs=Array.from({length:31},(_,i)=>({id:100+i,name:'daily '+i}));
const daily={code:200,data:{dailySongs:songs,recommendReasons:[{songId:100,reason:'test'}]}};

function fixture(t) {
  const old=globalThis.fetch;
  resetMusicDiscover();
  const server={uid:20, response:daily, dailyRequests:0, publicWithAuth:0};
  globalThis.fetch=async (url, options)=>{
    const pathname=new URL(url).pathname;
    if(pathname.endsWith('/nuser/account/get')){
      return Response.json({code:200,profile:{userId:server.uid}});
    }
    if(pathname.endsWith('/recommend/songs')){
      server.dailyRequests++;
      if(server.pending)await server.pending;
      return Response.json(server.response);
    }
    if (options.headers?.Cookie?.includes('test-only')) server.publicWithAuth++;
    if (pathname.endsWith('/playlist/detail')) return Response.json({
      playlist:{tracks:[{name:'public',id:9}]},
    });
    if(pathname.endsWith('/toplist/detail'))return Response.json({list:[{id:1,name:'热歌榜'}]});
    return Response.json({playlists:[]});
  };
  t.after(()=>{globalThis.fetch=old;resetMusicDiscover();});
  return server;
}

test('daily songs keep the actual order and full count, only when owner matches',async t=>{
  const server=fixture(t);
  const result=await fetchMusicDiscover(null,account);
  assert.equal(result.dailyStatus,'ready');
  const list=quickPlayList(result,signedIn);
  assert.deepEqual(list.map(t=>t.id),songs.map(s=>String(s.id)));
  assert.equal(list[0].reason,'test');
  assert.equal(server.publicWithAuth,0);
  assert.equal(dailyNotice(result,signedIn),'');
  const switched={loggedIn:true,profile:{userId:11}};
  assert.equal(dailyForAccount(result,switched),null);
  assert.deepEqual(quickPlayList(result,switched),[]);
  assert.match(dailyNotice(result,switched),/不一致/);
  assert.doesNotMatch(JSON.stringify(result),/test-only/);
});

test('expired, empty, unavailable and demoted recommendations cannot be replaced by public songs',async t=>{
  const server=fixture(t);
  const cases=[
    [{code:301},'expired'],[{code:500},'unavailable'],[{code:200,data:{}},'unavailable'],
    [{code:200,data:{dailySongs:[]}},'empty'],[{code:200,data:{dailySongs:[null,{}]}},'unavailable'],
    [{code:200,data:{...daily.data,demote:true}},'unavailable'],
    [{code:200,data:{...daily.data,algReturnDemote:true}},'unavailable'],
  ];
  for(const [response,state] of cases){
    server.response=response;
    const result=await fetchMusicDiscover(null,account);
    assert.equal(result.dailyStatus,state);
    assert.equal(result.charts[0].name,'热歌榜');
    assert.ok(result.sections.some(s=>s.key==='acg'));
    assert.equal(result.sections.some(s=>s.key==='daily'),false);
    assert.ok(dailyNotice(result,signedIn));
    assert.deepEqual(quickPlayList(result,signedIn),[]);
  }
  server.response=daily;
  assert.equal((await fetchMusicDiscover(null,account)).dailyStatus,'ready');
  assert.equal(server.dailyRequests,cases.length+1);
});

test('guest charts never stand in for a signed-in daily play request',async t=>{
  const server=fixture(t);
  const result=await fetchMusicDiscover(null,null);
  assert.equal(server.dailyRequests,0);
  assert.equal(result.dailyStatus,'guest');
  assert.equal(quickPlayList(result,{loggedIn:false})[0].title,'public');
  assert.deepEqual(quickPlayList(result,signedIn),[]);
  assert.ok(result.sections.every(s=>s.key!=='daily'));
});

test('coalesce loads, invalidate on forced refresh and on session change, reject different account',async t=>{
  const server=fixture(t);
  const call=()=>fetchMusicDiscover(null,account);
  await Promise.all([call(),call()]);
  assert.equal(server.dailyRequests,1);
  await fetchMusicDiscover(null,{...account,cookie:'changed'});
  assert.equal(server.dailyRequests,2);
  server.uid=21;
  const changed=await fetchMusicDiscover(null,account,true);
  assert.equal(changed.dailyStatus,'unverified');
  assert.deepEqual(quickPlayList(changed,signedIn),[]);
  server.uid=20;
  assert.equal((await call()).dailyStatus,'ready');
  assert.equal(server.dailyRequests,4);
});

test('logout while a recommendation request is pending discards the old response',async t=>{
  const server=fixture(t);
  let release, saved=account;
  server.pending=new Promise(resolve=>{release=resolve;});
  const handlers={};
  route.register((name,fn)=>{handlers[name]=fn;},{store:{
    getNeteaseAuth:()=>saved,clearNeteaseAuth:()=>{saved=null;},
  }});
  const result=handlers['music:discover']();
  handlers['music:neteaseLogout']();
  release();
  const returned=await result;
  assert.equal(returned.dailyStatus,'changed');
  assert.deepEqual(returned.sections,[]);
  assert.equal((await handlers['music:discover']()).dailyStatus,'guest');
});

test('thumbnail keeps the image proxy and leaves signed or unrelated image addresses alone',()=>{
  const target='https://p3.music.126.net/sample.jpg';
  const proxy='http://127.0.0.1:1234/proxy-image?url='+encodeURIComponent(target)+'&referer=test';
  const result=new URL(coverThumbnail(proxy,320));
  assert.equal(result.hostname,'127.0.0.1');
  assert.equal(result.searchParams.get('url'),target+'?param=320y320');
  assert.equal(result.searchParams.get('referer'),'test');
  for(const src of [target+'?signed=1','https://example.invalid/art','invalid','']){
    assert.equal(coverThumbnail(src,300),src);
  }
});

test('profile refresh cannot silently switch the owner of an existing login',async t=>{
  const server=fixture(t);
  server.uid=90;
  let changed=false;
  const handlers={};
  route.register((name,fn)=>{handlers[name]=fn;},{store:{
    getNeteaseAuth:()=>account, saveNeteaseAuth:()=>{changed=true;},
  }});
  const status=await handlers['music:neteaseStatus']({forceRefresh:true});
  assert.equal(status.stale,true);
  assert.equal(status.profile.userId,account.profile.userId);
  assert.equal(changed,false);
});
