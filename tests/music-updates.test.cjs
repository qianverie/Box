const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createRequire} = require('node:module');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const account = {profile:{userId:54},cookie:'fixture-only'};
const cover = 'https://p1.music.126.net/music.jpg';
const artist = id => ({id,name:'歌手' + id});
const album = (id, name='专辑'+id, time=id) =>
  ({id:String(id),name,artist:'歌手',trackCount:1,publishTime:time,cover});
const song = (id, title='歌曲'+id) =>
  ({id:String(id),title,artist:'歌手',sourceId:'netease-web',provider:'netease',cover});
const playlist = (id, stamp=100, count=2) =>
  ({id,name:'歌单'+id,trackUpdateTime:stamp,trackCount:count,subscribed:true,userId:12});

function fixture(t) {
  const parent = fs.realpathSync(os.tmpdir());
  const store = {dataDir:fs.mkdtempSync(path.join(parent,'box-updates-'))};
  t.after(()=>{
    assert.equal(path.dirname(fs.realpathSync(store.dataDir)),parent);
    fs.rmSync(store.dataDir,{recursive:true,force:true});
  });
  const f = {
    artists:[artist(1)], lists:[playlist(5)], displayed:[album(10)], songIds:[1,2],
    ost:{song:[song(200,'动画 原声')],album:[album(100,'动画 OST')]},
    calls:[], active:0, peak:0, errors:new Map(),
  };
  async function request(type, data, result) {
    f.calls.push({type,data});
    f.peak=Math.max(f.peak,++f.active);
    try {
      await new Promise(done=>setImmediate(done));
      if (f.blocked === type) await f.hold;
      if (f.errors.has(type)) throw Object.assign(Error('read failed'), {status:f.errors.get(type)});
      return result();
    } finally {f.active--;}
  }
  const file = require.resolve('../electron/services/musicUpdates.cjs');
  const local = createRequire(file);
  const client = {
    ...local('./musicNetease.cjs'),
    verifyMusicAccount:(auth,check)=>request('verify',null,()=>{assert.equal(auth.cookie,account.cookie);check();}),
    neteaseRequest:(url,data,cookie)=>{
      assert.equal(cookie,account.cookie);
      const page = list => list.slice(data.offset,data.offset+data.limit);
      if (url === '/weapi/artist/sublist') return request('artists',data,()=>({
        data:page(f.artists),hasMore:data.offset+data.limit<f.artists.length,
      }));
      if (url === '/weapi/user/playlist') return request('playlists',data,()=>({
        playlist:page(f.lists),more:data.offset+data.limit<f.lists.length,
      }));
      if (url === '/weapi/v3/song/detail') return request('details',data,()=>({
        songs:JSON.parse(data.c).reverse().map(({id})=>({
          id,name:'新歌'+id,ar:[artist(1)],al:{id:12,name:'专辑',picUrl:cover},playUrl:'must-not-persist',
        })),
      }));
      throw Error('unexpected request');
    },
  };
  const catalog = {
    ...local('./musicCatalog.cjs'),
    fetchNeteaseArtistAlbums:({id,limit},proxy,auth)=>request('releases',{id,limit},()=>{
      assert.equal(proxy,null);
      assert.equal(auth.cookie,account.cookie);
      return {items:f.displayed};
    }),
    requestPlaylist:(id,cookie,n)=>request('playlist',{id,n},()=>{
      assert.equal(cookie,account.cookie);
      assert.equal(n,1);
      return {id,trackCount:Object.hasOwn(f,'count') ? f.count : f.songIds.length,
        trackIds:f.songIds.map(id=>({id})),coverImgUrl:cover};
    }),
    fetchMusicCatalog:({kind,query},proxy,auth)=>request('ost',{kind,query},()=>{
      assert.equal(auth,null);
      return {items:f.ost[kind]};
    }),
  };
  const mock = {'./musicNetease.cjs':client,'./musicCatalog.cjs':catalog};
  const mod = {exports:{}};
  new Function('require','module',fs.readFileSync(file,'utf8'))(id=>mock[id]||local(id), mod);
  f.restart = () => {
    f.service = mod.exports.createMusicUpdates(store,{buildImageProxyUrl:url=>'http://127.0.0.1:9999/proxy-image?'+url});
  };
  f.restart();
  f.run = (action, fields={}, auth=account, check=()=>{}) =>
    f.service.run({action,userId:auth?.profile?.userId,...fields},auth,check);
  f.files = () => fs.readdirSync(store.dataDir).map(name=>path.join(store.dataDir,name));
  f.saved = () => f.files().map(file=>fs.readFileSync(file,'utf8')).join('');
  f.callsFor = type => f.calls.filter(item=>item.type===type);
  return f;
}

test('OST release dates survive real normalization and older or future matches do not generate new releases', async t=>{
  const {normalizeTrack}=require('../electron/services/musicCatalog.cjs');
  const track=(id,date)=>normalizeTrack({id,name:'动画 OP',al:{name:'动画 OST',publishTime:date}},'netease-web','网易云','netease');
  const f=fixture(t);
  f.ost.album=[album(71,'动画 OST',1000)];
  f.ost.song=[track(31,500)];
  await f.run('follow',{keyword:'动画'});
  await f.run('refresh');
  f.ost.song.push(track(32,100),track(33,600),track(34,Date.now()+86400000),track(35,0));
  const changes=await f.run('refresh');
  const items=changes.items.filter(item=>item.source==='ost');
  assert.deepEqual(items.map(item=>item.id),['33','35']);
  assert.match(items[1].reason,/新匹配/);
});

test('first sightings establish independent baselines and only new music is saved, ordered, deduplicated and readable after restart',async t=>{
  const f = fixture(t);
  f.artists.push(artist(2));
  f.lists.push({...playlist(6),subscribed:false},{...playlist(7),userId:54});
  assert.equal((await f.run('list')).lastCheck,0);
  await f.run('follow',{keyword:' 动画 '});
  assert.deepEqual((await f.run('follow',{keyword:'动画'})).keywords,['动画']);
  assert.equal(f.calls.length,0);
  const first = await f.run('refresh');
  assert.deepEqual([first.items.length,first.checked,first.pending,first.partial],[0,4,0,false]);
  assert.deepEqual(f.callsFor('playlist').map(c=>c.data.id),['5']);
  assert.equal(f.callsFor('details').length,0);
  assert.ok(first.lastCheck>0);
  f.restart();
  f.displayed = [album(11),album(10),album(9)];
  f.lists[0] = playlist(5,101,4);
  f.songIds = [4,1,3,2];
  f.ost.album.push(album(101,'动画 第2季原声带'));
  f.ost.song.push(song(201,'动画 ED'),song(202,'动画 cover OP'),song(203,'其他主题曲'),song(204,'动画'));
  const updates = await f.run('refresh');
  assert.equal(updates.partial,false);
  assert.equal(updates.unread,5);
  assert.deepEqual(updates.items.map(i=>i.key),['album:101','song:201','song:4','song:3','album:11']);
  assert.deepEqual(updates.items.map(i=>i.source),['ost','ost','playlist','playlist','artist']);
  const added = updates.items.find(i=>i.id==='4');
  assert.equal(added.track.id,'4');
  assert.equal(added.playlistId,'5');
  assert.equal(added.track.cover,added.cover);
  assert.match(added.cover,/proxy-image/);
  assert.ok(updates.items.every(i=>i.new&&i.time>0));
  assert.match(updates.items[4].reason,/新单曲/);
  assert.deepEqual(JSON.parse(f.callsFor('details')[0].data.c),[{id:4},{id:3}]);
  assert.doesNotMatch(f.saved(), /fixture-only|127\.0\.0\.1|must-not-persist|playUrl|MUSIC_U/);
  const calls = f.calls.length;
  const read = await f.run('read',{id:added.key});
  assert.equal(read.unread,4);
  assert.equal(read.items.find(i=>i.key===added.key).new,false);
  f.restart();
  assert.equal((await f.run('list')).unread,4);
  assert.equal((await f.run('read')).unread,0);
  assert.equal(f.calls.length,calls);
  assert.equal((await f.run('refresh')).unread,0);
  assert.equal(f.callsFor('playlist').length,2); // unmodified playlist skipped
  assert.deepEqual((await f.run('unfollow',{keyword:'动画'})).keywords,[]);
  await f.run('refresh');
  assert.equal(f.callsFor('ost').length,6);
});

test('account boundaries, a stale session and disabled module prevent data reuse and late commits',async t=>{
  const f=fixture(t), other={cookie:account.cookie,profile:{userId:99}};
  await f.run('follow',{keyword:'私有订阅'});
  assert.deepEqual((await f.run('list',{},other)).keywords,[]);
  await f.run('follow',{keyword:'第二个账号'},other);
  assert.equal(f.files().length,2);
  await assert.rejects(f.run('list',{userId:99}),/切换/);
  await assert.rejects(f.run('list',{},null),/登录/);
  await assert.rejects(f.run('follow',{keyword:'  '}),/动画/);
  await assert.rejects(f.run('read',{id:'invalid'}),/不存在/);
  assert.equal(f.calls.length,0);
  const original=f.saved();
  f.blocked='releases';
  let resume,active=true;
  f.hold=new Promise(r=>{resume=r;});
  const refreshing=f.run('refresh',{},account,()=>{if(!active)throw Error('模块停用');});
  for (let turn=0;turn<30 && !f.callsFor('releases').length;turn++) await new Promise(done=>setImmediate(done));
  active=false;
  resume();
  await assert.rejects(refreshing,/停用/);
  assert.equal(f.saved(),original);
  f.errors.set('verify',401);
  await assert.rejects(f.run('refresh'),/failed/);
  assert.equal(f.saved(),original);
});

test('partial failures keep the last successful playlist IDs and release history until recovery',async t=>{
  const f=fixture(t);
  await f.run('refresh');
  f.displayed=[album(11),album(10)];
  f.lists[0]=playlist(5,102,3);
  f.songIds=[3,2,1];
  f.errors.set('details',503);
  const partial=await f.run('refresh');
  assert.equal(partial.partial,true);
  assert.deepEqual(partial.items.map(item=>item.id),['11']);
  f.errors.clear();
  const retried=await f.run('refresh');
  assert.deepEqual(retried.items.map(item=>item.id),['3','11']);
  assert.equal(retried.partial,false);
  f.lists[0]=playlist(5,103,3);
  f.songIds=[1,3,2];
  await f.run('refresh');
  assert.equal(f.callsFor('details').length,2);
  f.errors.set('artists',503);
  f.count=5;
  f.lists[0]=playlist(5,104,5);
  f.songIds=[1,2];
  assert.equal((await f.run('refresh')).partial,true);
  f.errors.clear();
  f.displayed=[album(12)];
  f.songIds=[4,5,3,2,1];
  const recovered=await f.run('refresh');
  assert.deepEqual(recovered.items.map(item=>item.id),['4','5','12','3','11']);
  f.artists=[];f.lists=[];
  await f.run('refresh');
  f.displayed=[album(14)];
  f.artists=[artist(1)];
  f.lists=[playlist(5)];
  assert.equal((await f.run('refresh')).items.length,recovered.items.length);
});

test('a transient empty or inconsistent playlist cannot erase the previous IDs and announce old songs',async t=>{
  const f = fixture(t);
  f.artists = [];
  await f.run('refresh');
  const baseline = () => JSON.parse(f.saved()).sources['playlist:5'];
  const original = baseline();
  assert.equal(original.ids,'1,2');
  let stamp = 100;
  for (const [directoryCount,detailCount,ids] of [
    [2,null,[]], [2,0,[]], [2,1,[1]], [2,3,[1,2,3]], [2,1,[1,2]], [2,2,[1]],
    [2,null,[1,2]], [2,undefined,[1,2]], [2,-1,[1,2]], [2,2.5,[1,2]], [2,true,[1,2]],
    [null,2,[1,2]], ['x',2,[1,2]], [false,0,[]], [2,2,[1,'1']], [2,2,[1,0]], [2,2,[1,'3?']],
  ]) {
    f.lists = [playlist(5,++stamp,directoryCount)];
    f.songIds = ids;
    f.count = detailCount;
    const result = await f.run('refresh');
    assert.equal(result.partial,true,JSON.stringify([directoryCount,detailCount,ids]));
    assert.equal(result.unread,0);
    assert.equal(baseline().ids,original.ids);
    assert.equal(baseline().synced,original.synced);
    f.restart();
  }
  assert.equal(f.callsFor('details').length,0);
  f.lists = [playlist(5,++stamp,'2')];
  f.songIds = [2,1];
  f.count = '2';
  const recovered = await f.run('refresh');
  assert.equal(recovered.partial,false);
  assert.equal(recovered.unread,0);
  f.lists = [playlist(5,++stamp,3)];
  f.songIds = [3,2,1];
  f.count = 3;
  assert.deepEqual((await f.run('refresh')).items.map(row=>row.id),['3']);
});

test('explicit zero counts accept a valid empty playlist, while duplicate directory IDs leave it untouched',async t=>{
  const f = fixture(t);
  await f.run('refresh');
  f.lists = [playlist(5,101,0),playlist(5,102,0)];
  f.songIds = [];
  assert.equal((await f.run('refresh')).partial,true);
  assert.equal(JSON.parse(f.saved()).sources['playlist:5'].ids,'1,2');
  f.lists = [playlist(5,103,0)];
  const emptied = await f.run('refresh');
  assert.equal(emptied.partial,false);
  assert.equal(JSON.parse(f.saved()).sources['playlist:5'].ids,'');
  f.lists = [playlist(5,104,1)];
  f.songIds = [1];
  assert.deepEqual((await f.run('refresh')).items.map(item=>item.id),['1']);
});

test('large collections rotate across calls and launches with two workers and no duplicated scans',async t=>{
  const f=fixture(t);
  f.artists=Array.from({length:103},(_,i)=>artist(i+1));
  f.lists=[];
  const [first,coalesced] = await Promise.all([f.run('refresh'),f.run('refresh')]);
  assert.deepEqual(first,coalesced);
  assert.equal(first.checked,12);
  assert.equal(first.pending,89); // 88 known artists plus the next directory page
  assert.equal(f.callsFor('verify').length,1);
  f.restart();
  let next=first;
  for (let i=0;next.pending && i<12;i++) {
    next=await f.run('refresh');
    assert.ok(next.checked<=12);
  }
  assert.equal(next.pending,0);
  assert.deepEqual(f.callsFor('artists').map(c=>c.data.offset),[0,100]);
  assert.equal(f.callsFor('releases').length,103);
  assert.equal(new Set(f.callsFor('releases').map(c=>c.data.id)).size,103);
  assert.equal(f.peak,2);
  assert.equal(next.items.length,0);
});

test('large playlist additions request a bounded sample and expose the complete playlist instead of reading every track',async t=>{
  const f=fixture(t);
  f.songIds=Array.from({length:1600},(_,i)=>i+1);
  f.lists=[playlist(5,100,1600)];
  await f.run('refresh');
  assert.equal(f.callsFor('details').length,0);
  f.lists=[playlist(5,101,2600)];
  f.songIds.push(...Array.from({length:1000},(_,i)=>i+1601));
  const change=await f.run('refresh');
  assert.equal(f.callsFor('details').length,1);
  assert.equal(JSON.parse(f.callsFor('details')[0].data.c).length,8);
  assert.equal(change.items.length,9);
  const large=change.items.find(i=>i.kind==='playlist');
  assert.equal(large.id,'5');
  assert.match(large.reason,/1000/);
  assert.ok(f.callsFor('playlist').every(c=>c.data.n===1));
});

test('rate limits stop further work, and a subsequent pass resumes the queue without emitting history',async t=>{
  const f=fixture(t);
  f.artists=Array.from({length:25},(_,i)=>artist(i+1));
  f.lists=[];
  f.errors.set('releases',429);
  const result=await f.run('refresh');
  assert.equal(result.partial,true);
  assert.ok(result.pending>=23);
  assert.ok(f.callsFor('releases').length<=2);
  f.errors.clear();
  let page=result;
  for (let n=0;page.pending && n<4;n++) page=await f.run('refresh');
  const recovered=await f.run('refresh');
  assert.equal(recovered.partial,false);
  assert.equal(recovered.unread,0);
});

test('a broken local tracking file is preserved instead of replacing it with an empty baseline',async t=>{
  const f=fixture(t);
  await f.run('follow',{keyword:'动画'});
  const [file] = f.files();
  fs.writeFileSync(file,'{truncated');
  await assert.rejects(f.run('refresh'),/原文件/);
  assert.equal(fs.readFileSync(file,'utf8'),'{truncated');
  assert.equal(f.calls.length,0);
});

test('explicit OST titles require a soundtrack marker and a title match, without announcing preorders or old results', async t=>{
  const f=fixture(t);
  f.artists=[]; f.lists=[];
  f.ost={song:[],album:[]};
  await f.run('refresh');
  f.ost.album.push(album(20, 'One Original Soundtrack'));
  await f.run('follow',{keyword:'One'});
  assert.equal((await f.run('refresh')).unread,0);
  f.ost.song.push(song(30,'One'),song(31,'Someone OST'),song(32,'One OP1'),song(33,'其他曲目'));
  f.ost.album.push(album(19,'One OST'),album(21,'One O.S.T.'),album(22,'One OST',Date.now()+86400000));
  const changed=await f.run('refresh');
  assert.deepEqual(changed.items.map(item=>item.key),['album:21','song:32']);
  f.ost.album=[album(22,'One OST')];
  assert.equal((await f.run('refresh')).items[0].key,'album:22');
});

test('repeated directory pages end the pass without clearing an earlier baseline',async t=>{
  const f=fixture(t);
  f.artists=[];
  await f.run('refresh');
  const page=Array.from({length:60},(_,i)=>({...playlist(20+i),subscribed:false}));
  f.lists=[...page,...page];
  assert.equal((await f.run('refresh')).pending,1);
  const bad=await f.run('refresh');
  assert.equal(bad.partial,true);
  assert.equal(bad.pending,0);
  f.lists=[playlist(5,200,3)]; f.songIds=[1,2,3];
  assert.equal((await f.run('refresh')).items[0].key,'song:3');
});

test('listing a pending check is local and a queued read cannot overwrite new discoveries',async t=>{
  const f=fixture(t);
  await f.run('refresh');
  f.displayed=[album(11)];
  await f.run('refresh');
  let release;
  f.blocked='releases';
  f.hold=new Promise(done=>{release=done;});
  f.displayed=[album(12)];
  const pending=f.run('refresh');
  for (let turn=0;turn<30 && f.callsFor('releases').length<3;turn++) await new Promise(done=>setImmediate(done));
  const marking=f.run('read',{id:'album:11'});
  const old=await f.run('list');
  assert.deepEqual(old.items.map(row=>row.key),['album:11']);
  release();
  await pending;
  const next=await marking;
  assert.deepEqual(next.items.map(row=>[row.key,row.new]),[['album:12',true],['album:11',false]]);
  assert.equal(next.unread,1);
});
