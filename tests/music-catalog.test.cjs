const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { register } = require('../electron/ipc/music.cjs');
const netease = require('../electron/services/musicNetease.cjs');

// Inject the transport before encryption, so tests can assert outgoing parameters
// without using a credential or sending any traffic to the music service.
function service(name, overrides) {
  const path = require.resolve('../electron/services/' + name + '.cjs');
  const local = createRequire(path);
  const target = {exports:{}};
  const client = {...netease, ...overrides};
  const catalog = name === 'musicPlaylists' && service('musicCatalog', overrides);
  new Function('require', 'module', readFileSync(path, 'utf8'))(id =>
    id === './musicNetease.cjs' ? client : id === './musicCatalog.cjs' && catalog ? catalog : local(id), target);
  return target.exports;
}

const account = {cookie:'fixture-only', profile:{userId:13}};
const cover = 'https://p3.music.126.net/album.jpg';
const artist = {id:34, name:'歌手', picUrl:cover, briefDesc:'歌手简介'};
const album = {id:56, name:'专辑', artists:[artist], picUrl:cover, publishTime:12345, description:'专辑介绍'};
const song = id => ({id, name:'歌曲' + id, ar:[artist], al:album, mv:78, dt:135000});
const list = {id:1234, name:'歌单', creator:{userId:13, nickname:'用户'}, coverImgUrl:cover};

function musicApi(t, reply, auth = null) {
  const calls = [];
  const saved = global.fetch;
  global.fetch = async (input, options) => {
    const url = new URL(input);
    calls.push({url, options});
    const data = await reply(url.pathname, url.searchParams, options);
    return data instanceof Response ? data : Response.json(data);
  };
  t.after(() => {
    global.fetch = saved;
    assert.ok(calls.every(c => c.url.origin === 'https://music.163.com' && c.options.redirect === 'error'));
  });
  const handlers = {};
  register((channel, fn) => {handlers[channel] = fn;}, {store:{
    getNeteaseAuth:() => auth, clearNeteaseAuth:() => {auth = null;},
  }});
  let api;
  new Function('require', readFileSync(require.resolve('../electron/preload.cjs'),'utf8'))(() => ({
    ipcRenderer:{invoke:(channel, payload) => handlers[channel](payload)},
    contextBridge:{exposeInMainWorld:(_, exposed) => {api = exposed.music;}},
  }));
  return {api, calls};
}

test('old queues recover only matching artwork in one anonymous request without playback or lyrics',async t=>{
  const {api,calls}=musicApi(t, (path,params,options)=>{
    assert.equal(path,'/weapi/v3/song/detail');
    assert.doesNotMatch(options.headers.Cookie || '',/fixture-only/);
    return {code:200,songs:[song(999),song(3),song(1),song(2)]};
  },account);
  const ref='p4.music.126.net/aa-_U==/3000001.jpg';
  const result=await api.trackCovers([{id:'1'},{id:'1'},{id:'2',coverRef:ref},{id:'3'},
    {id:'4',sourceId:'joox'},{id:'999',requiresSearch:true}]);
  assert.deepEqual(result.map(row=>row.id),['1','2','3']);
  assert.equal(result[1].cover,'https://'+ref);
  assert.equal(calls.length,1);
  const proxy={buildImageProxyUrl:src=>'http://127.0.0.1:42100/proxy-image?url='+encodeURIComponent(src)};
  const {fetchTrackCovers}=require('../electron/services/musicCatalog.cjs');
  const rebound=await fetchTrackCovers([{id:'2',coverRef:ref}],proxy);
  assert.equal(rebound[0].cover,proxy.buildImageProxyUrl('https://'+ref));
  assert.equal(calls.length,1);
});

test('catalog and the first song page use the same IDs, credits and counts', async t => {
  const {api, calls} = musicApi(t, (path, params) => {
    assert.equal(path, '/api/cloudsearch/pc');
    assert.equal(params.get('s'),'中文 & abc');
    const data = {
      1:{songCount:21, songs:Array.from({length:params.get('offset') === '0' ? 20 : 1}, (_, i) =>
        song(i + 1 + Number(params.get('offset'))))},
      10:{albumCount:1, albums:[album]},
      100:{artistCount:1, artists:[artist]},
      1000:{playlistCount:1, playlists:[list]},
    };
    return {code:200, result:data[params.get('type')]};
  });
  const query = ' 中文 & abc ';
  const [group] = await api.searchAll(query);
  assert.equal(group.sourceId, 'netease-web');
  assert.deepEqual([group.items.length, group.total, group.more], [20,21,true]);
  assert.equal(calls[0].url.searchParams.get('limit'), '20');
  const page = await api.catalog({kind:'song', query, offset:20, limit:20});
  assert.deepEqual([page.items[0].id, page.total, page.more], ['21',21,false]);
  assert.deepEqual(page.items[0].artists, [{id:'34',name:'歌手'}]);
  assert.deepEqual([page.items[0].albumId, page.items[0].mvId], ['56','78']);
  for (const [kind, id, name] of [['album','56','专辑'], ['artist','34','歌手'], ['playlist','1234','歌单']]) {
    const {items:[row]} = await api.catalog({kind, query});
    assert.deepEqual([row.id,row.name,row.cover], [id,name,cover]);
    assert.equal(row.artist,kind === 'playlist' ? '用户' : '歌手');
  }
  for (const input of [{kind:'constructor'},{limit:0},{offset:-1},{offset:1.5}]) {
    await assert.rejects(api.catalog({query, ...input}), /搜索/);
  }
  assert.equal(calls.length,5);
});

test('artist, album, related lists and restored metadata share one catalog without player authorization', async t => {
  const {api, calls} = musicApi(t, path => {
    const old = {id:91, name:'歌曲', artists:[artist], album, mvid:78, mp3Url:'https://invalid.test/wrong'};
    const data = {
      '/weapi/v1/artist/34':{artist,hotSongs:[song(90)]},
      '/weapi/artist/albums/34':{artist,hotAlbums:[album]},
      '/weapi/v1/album/56':{album,songs:[{...song(90),al:null}]},
      '/weapi/v1/album/57':{album,songs:[]},
      '/weapi/v1/discovery/simiSong':{songs:[old]},
      '/weapi/discovery/simiPlaylist':{playlists:[list]},
      '/weapi/v3/song/detail':{songs:[song(1),old]},
      '/api/song/lyric':{lrc:{lyric:'[00:00]test'}},
    };
    return {code:200, ...data[path]};
  });
  const a = await api.artistDetail(34);
  assert.deepEqual([a.artist.description,a.tracks[0].albumId,a.albums[0].id], ['歌手简介','56','56']);
  assert.equal(a.albumsMore,false);
  assert.equal((await api.artistAlbums({id:34,offset:100})).items[0].id,'56');
  const b = await api.albumDetail('56');
  assert.equal(b.album.description,'专辑介绍');
  assert.equal(b.album.publishTime,12345);
  assert.deepEqual([b.album.loadedCount,b.album.missingCount],[1,0]);
  assert.equal(b.tracks[0].albumId,'56');
  assert.equal(b.tracks[0].cover,cover);
  await assert.rejects(api.albumDetail('57'),/核对/);
  await assert.rejects(api.artistDetail('34?evil=1'), /编号/);
  const {tracks:[track]} = await api.related({kind:'similar', id:90});
  assert.equal(track.mvId,'78');
  assert.deepEqual(track.artists,[{id:'34',name:'歌手'}]);
  assert.doesNotMatch(JSON.stringify(track),/invalid.test/);
  const related = await api.related({kind:'playlists', id:90});
  assert.equal(related.playlists[0].creatorId,'13');
  const info = await api.trackInfo({id:'91',cover});
  assert.equal(info.albumId,'56');
  assert.deepEqual(info.artists,track.artists);
  assert.equal(info.mvId,'78');
  assert.ok(calls.every(c => !c.url.pathname.includes('player/url')));
});

test('all account playlist pages are read once, including overlapping pages and the last short page', async () => {
  const offsets = [];
  const engine = service('musicCatalog', {neteaseRequest:async (path, {uid,limit,offset}, cookie) => {
    assert.equal(path,'/weapi/user/playlist');
    assert.equal(uid,13);
    assert.equal(cookie,account.cookie);
    offsets.push(offset);
    return {
      more:offset < 120,
      playlist:Array.from({length:offset < 120 ? limit : 4}, (_, i) => ({...list,id:Math.max(1,offset+i)})),
    };
  }});
  const lists = await engine.fetchNeteaseUserPlaylists(13,account.cookie);
  assert.deepEqual(offsets,[0,60,120]);
  assert.equal(lists.length,123);
  assert.equal(lists.at(-1).id,'123');
});

test('large playlists follow trackIds order across overlapping, shuffled and incomplete batches', async () => {
  const ids = Array.from({length:1025}, (_,i) => 1025-i);
  let active = 0, peak = 0, batches = 0;
  const engine = service('musicCatalog', {neteaseRequest:async (path, body) => {
    if (path === '/weapi/v6/playlist/detail') {
      assert.equal(body.id,'1234');
      return {playlist:{...list, trackCount:1026,
        trackIds:[...ids,ids[2]].map(id => ({id})), tracks:ids.slice(0,200).reverse().map(song)}};
    }
    assert.equal(path,'/weapi/v3/song/detail');
    const batch = JSON.parse(body.c);
    assert.ok(batch.length <= 200);
    peak = Math.max(++active, peak);
    batches++;
    await new Promise(resolve => setImmediate(resolve));
    active--;
    return {songs:[song(5000), {...song(1025), name:'错误覆盖'},
      ...batch.filter(r => r.id !== 5 && r.id !== 662).reverse().map(r=>song(r.id))]};
  }});
  const {playlist, tracks} = await engine.fetchNeteasePlaylistDetail('https://music.163.com/#/playlist?id=1234');
  assert.deepEqual([batches,peak],[5,2]);
  assert.deepEqual(tracks.map(t=>Number(t.id)), ids.filter(id => id !== 5 && id !== 662));
  assert.deepEqual([playlist.loadedCount,playlist.missingCount],[1023,2]);
  assert.equal(playlist.creatorId,'13');
  assert.equal(tracks[0].title,'歌曲1025');
  assert.equal(tracks.at(-1).albumId,'56');
});

test('playlist batch failures report the shortfall, expired logins never return private results', async () => {
  let status = 503;
  const engine = service('musicCatalog', {neteaseRequest:async path => {
    if (path.endsWith('/playlist/detail')) return {playlist:{
      ...list, trackIds:[{id:1}, {id:2}], trackCount:3, tracks:[song(1)],
    }};
    throw Object.assign(new Error('批次失败'),{status});
  }});
  const page = await engine.fetchNeteasePlaylistDetail('1234');
  assert.deepEqual([page.playlist.loadedCount,page.playlist.missingCount],[1,2]);
  status = 401;
  await assert.rejects(engine.fetchNeteasePlaylistDetail('1234'),/失败/);
});

test('personal feeds use authenticated FM, heartbeat and radar data and reject account mismatch', async t => {
  let uid = 13, demote = false;
  const {api, calls} = musicApi(t, path => {
    const responses = {
      '/weapi/nuser/account/get':{profile:{userId:uid}},
      '/weapi/v1/radio/get':{data:[song(1)]},
      '/weapi/playmode/intelligence/list':{data:[{songInfo:song(2)}]},
      '/weapi/v6/playlist/detail':{demote,playlist:{id:3136952023,name:'私人雷达',tracks:[song(3)]}},
    };
    return {code:200,...responses[path]};
  },account);
  for (const [kind, expected] of [['fm','1'],['heartbeat','2'],['radar','3']]) {
    const page = await api.related({kind,id:'5',playlistId:'1234'});
    assert.equal(page.tracks[0].id,expected);
    assert.equal(page.tracks[0].albumId,'56');
  }
  assert.ok(calls.every(c=>c.options.headers.Cookie.includes('fixture-only')));
  demote = true;
  await assert.rejects(api.related({kind:'radar'}),/原歌单/);
  uid = 14;
  await assert.rejects(api.related({kind:'fm'}),/不一致/);
  await api.neteaseLogout();
  await assert.rejects(api.related({kind:'radar'}),/登录/);
  assert.equal(calls.length,9);
});

test('requested quality sets an upper bound, unavailable levels fall back while trials stop immediately', async () => {
  const attempts = [];
  let trial = false;
  const engine = service('musicEngine', {
    weapiPost:async (path, payload) => {
      assert.equal(path,'/weapi/song/enhance/player/url/v1');
      attempts.push(payload.level);
      const url = payload.level === 'standard' ? 'https://m1.music.126.net/file.mp3' : null;
      return {code:200,data:[{id:90, code:200, url, level:payload.level, trial}]};
    },
    fetchJson:async () => ({}),
  });
  const play = (quality, auth=account) => engine.resolveMusicTrack({id:'90',rawCover:cover}, null, auth, quality);
  for (const [level, expected] of [
    ['auto',['lossless','exhigh','higher','standard']], ['lossless',['lossless','exhigh','higher','standard']],
    ['exhigh',['exhigh','higher','standard']], ['higher',['higher','standard']], ['standard',['standard']],
  ]) {
    const result = await play(level);
    assert.equal(result.level,'standard');
    assert.deepEqual(attempts.splice(0),expected);
  }
  await play('lossless',null);
  assert.deepEqual(attempts.splice(0),['standard']);
  assert.equal((await play('invalid')).code,'quality');
  trial = true;
  assert.equal((await play('higher')).code,'preview');
  assert.deepEqual(attempts,['higher']);
});

test('album pages can recover from an error independently of the artist and their popular songs', async () => {
  const pages = [];
  const engine = service('musicCatalog', {neteaseRequest:async (path, params) => {
    if (path.endsWith('/artist/34')) return {artist,hotSongs:[song(9)]};
    pages.push([params.offset, params.limit]);
    if (pages.length === 1) throw Error('失败');
    return {artist,more:params.offset === 0,hotAlbums:[{...album,id:100 + params.offset}]};
  }});
  const detail = await engine.fetchNeteaseArtistDetail(34);
  assert.equal(detail.tracks[0].id,'9');
  assert.equal(detail.albumsMore,true);
  assert.match(detail.albumsError,/重试/);
  const first = await engine.fetchNeteaseArtistAlbums({id:34,limit:1});
  const next = await engine.fetchNeteaseArtistAlbums({id:34,offset:1,limit:1});
  assert.deepEqual(pages,[[0,100],[0,1],[1,1]]);
  assert.deepEqual([first.items[0].id,first.more,next.items[0].id,next.more],['100',true,'101',false]);
});

test('cloud actions pin IDs, exact toggles, private creation and the requested track order', async () => {
  const writes = [];
  let current = {...list,trackCount:2,trackIds:[{id:1},{id:2}]};
  const engine = service('musicPlaylists', {
    verifyMusicAccount:async auth => assert.equal(auth,account),
    neteaseRequest:async (path, params, cookie, options) => {
      assert.equal(cookie,account.cookie);
      if (path.endsWith('/song/like/get')) {
        assert.deepEqual(params,{uid:13});
        return {ids:[1,2,2,3]};
      }
      if (path.endsWith('/playlist/detail')) return {playlist:current};
      assert.equal(options?.write,true);
      writes.push([path,params]);
      return {playlist:{id:987,privacy:10}};
    },
  });
  const apply = (action, fields) => engine.manageMusicCloud({userId:'13', action, id:'1234', ...fields},account);
  assert.deepEqual(await apply('likes'), {ok:true,ids:['1','2','3']});
  assert.deepEqual(await apply('create',{name:' 私密 '}), {ok:true,id:'987'});
  await apply('like',{id:1,liked:true});
  await apply('like',{id:'2',liked:false});
  await apply('rename',{name:'新名字',baseName:list.name});
  await apply('add',{trackIds:['3','4']});
  await apply('remove',{trackIds:[1]});
  await apply('reorder',{trackIds:['2','1'],baseIds:['1','2']});
  await apply('delete',{baseName:list.name});
  current = {...current,creator:{userId:9}};
  await apply('subscribe',{liked:true});
  await apply('subscribe',{liked:false});
  assert.deepEqual(writes, [
    ['/weapi/playlist/create',{name:'私密',privacy:10,type:'NORMAL'}],
    ['/weapi/radio/like',{trackId:1,like:true,alg:'itembased',time:3}],
    ['/weapi/radio/like',{trackId:2,like:false,alg:'itembased',time:3}],
    ['/weapi/playlist/update/name',{id:1234,name:'新名字'}],
    ['/weapi/playlist/manipulate/tracks',{pid:1234,op:'add',trackIds:'[3,4]',imme:'true'}],
    ['/weapi/playlist/manipulate/tracks',{pid:1234,op:'del',trackIds:'[1]',imme:'true'}],
    ['/weapi/playlist/manipulate/tracks',{pid:1234,op:'update',trackIds:'[2,1]'}],
    ['/weapi/playlist/remove',{ids:'[1234]'}],
    ['/weapi/playlist/subscribe',{id:1234}],
    ['/weapi/playlist/unsubscribe',{id:1234}],
  ]);
});

test('invalid, stale, partial, non-owner and protected changes are rejected before any cloud write', async t => {
  let current = {...list,trackCount:2,trackIds:[{id:1},{id:2}]}, uid = 13;
  const {api,calls} = musicApi(t, path => path.endsWith('/nuser/account/get')
    ? {code:200,profile:{userId:uid}}
    : {code:200,playlist:current},account);
  const apply = (action, fields) => api.cloud({userId:13, action, id:'1234', ...fields});
  for (const [action, fields] of [
    ['create',{name:' '}], ['rename',{name:'长'.repeat(41)}], ['delete',{id:'1234&x'}],
    ['add',{trackIds:['-1']}], ['remove',{trackIds:[]}], ['reorder',{trackIds:[1,1]}],
    ['like',{liked:1}], ['subscribe',{liked:'yes'}], ['likes',{userId:14}], ['delete',{userId:null}],
  ]) await assert.rejects(apply(action,fields), /网易云|歌单|选择|编号/);
  assert.equal(calls.length,0);
  await assert.rejects(apply('reorder',{trackIds:[1]}),/完整/);
  await assert.rejects(apply('reorder',{trackIds:[1,3]}),/完整/);
  await assert.rejects(apply('reorder',{trackIds:[1,2],baseIds:[2,1]}),/更改/);
  await assert.rejects(apply('rename',{name:'新',baseName:'旧'}),/更改/);
  await assert.rejects(apply('add',{trackIds:[2]}),/已在/);
  await assert.rejects(apply('remove',{trackIds:[3]}),/已不在/);
  await assert.rejects(apply('subscribe',{liked:true}),/自己/);
  current = {...current,specialType:5};
  await assert.rejects(apply('delete'),/特殊歌单/);
  current = {...current,creator:{userId:14}};
  await assert.rejects(apply('delete'),/本人/);
  uid = 99;
  await assert.rejects(apply('like',{liked:true}),/不一致/);
  assert.ok(calls.every(c => /account\/get|playlist\/detail/.test(c.url.pathname)));
});

test('a failed or uncertain mutation is attempted once and never leaks account data', async t => {
  let status;
  const {api, calls} = musicApi(t, path => {
    if (path.endsWith('/nuser/account/get')) return {code:200,profile:{userId:13}};
    if (!status) throw Error('fixture-only');
    if (status === 200) return {code:512,message:'fixture-only'};
    return new Response('fixture-only',{status});
  },account);
  for (status of [0,200,429,502,503]) {
    await assert.rejects(api.cloud({userId:13,action:'like',liked:true,id:10}), error => {
      assert.doesNotMatch(error.message,/fixture-only/);
      return /网易云|请求/.test(error.message);
    });
  }
  assert.equal(calls.filter(c=>c.url.pathname.endsWith('/radio/like')).length,5);
});

test('logout during ownership verification cancels the mutation, blocked duplicate clicks send no writes', async t => {
  let started, finish;
  const reading = new Promise(resolve => {started=resolve;});
  const {api,calls} = musicApi(t, path => {
    if (path.endsWith('/nuser/account/get')) return {code:200,profile:{userId:13}};
    started();
    return new Promise(resolve => {finish=resolve;});
  },account);
  const change = {userId:13,action:'delete',id:1234};
  const saving = api.cloud(change);
  await reading;
  await assert.rejects(api.cloud(change),/尚未完成/);
  await api.neteaseLogout();
  finish({code:200,playlist:list});
  await assert.rejects(saving,/切换/);
  await assert.rejects(api.cloud(change),/请先登录/);
  assert.equal(calls.length,2);
});

test('local edits reread the chosen list, preserve other lists, check stale copies and store safe metadata', () => {
  const untouched = {id:'other',name:'其他',tracks:[]};
  let lists = [untouched];
  const handlers = {};
  register((name, fn) => {handlers[name]=fn;}, {store:{
    getJsonList:() => lists, saveJsonList:(_, value) => (lists = value),
  }});
  const edit = handlers['music:editPlaylist'];
  assert.throws(() => handlers['music:playlistsSave']([null]),/列表无效/);
  const first = {...song(1),playUrl:'fixture-only',cookie:'fixture-only',urlId:'999'};
  const [, created] = edit({action:'add',name:' 我的 ',tracks:[first]});
  const id = created.id;
  assert.equal(created.name,'我的');
  assert.doesNotMatch(JSON.stringify(created),/fixture-only/);
  assert.equal(created.tracks[0].albumId,'56');
  assert.equal(created.tracks[0].artists[0].id,'34');
  edit({action:'rename',id,name:'新名字',baseName:'我的'});
  assert.throws(() => edit({action:'tracks',id,baseName:'我的',tracks:[]}), /更改/);
  edit({action:'tracks',id,baseIds:[1],tracks:[song(2),first]});
  assert.throws(() => edit({action:'tracks',id,baseIds:[1],tracks:[]}), /更改/);
  assert.throws(() => edit({action:'tracks',id:'old',tracks:[]}),/不存在/);
  assert.throws(() => edit({action:'tracks',id,tracks:[{...song(5),sourceId:'outside'}]}),/网易云/);
  assert.deepEqual(lists[1].tracks.map(t=>t.id),['2','1']);
  assert.equal(lists[0],untouched);
  lists.push({...created});
  assert.throws(() => edit({action:'remove',id}),/重复/);
  lists.pop();
  assert.deepEqual(edit({action:'remove',id,baseIds:[2,1]}), [untouched]);
});

test('one cloud create call verifies the new owner and adds songs without repeating either operation', async t => {
  let fail = false;
  const {api,calls} = musicApi(t, path => {
    if (path.endsWith('/nuser/account/get')) return {code:200,profile:{userId:13}};
    if (path.endsWith('/playlist/create')) return {code:200,playlist:{id:900,privacy:10}};
    if (path.endsWith('/playlist/detail')) return {code:200,playlist:{...list,id:900,privacy:10,trackIds:[]}};
    if (path.endsWith('/playlist/manipulate/tracks')) return {code:fail ? 512 : 200};
    throw Error('unexpected request');
  },account);
  const create = trackIds => api.cloud({action:'create',name:'私密',userId:'13',trackIds});
  await assert.rejects(create(['1',0]), /编号/);
  assert.equal(calls.length,0);
  assert.deepEqual(await create([1,2]),{ok:true,id:'900'});
  fail = true;
  const result = await create(['1']);
  assert.deepEqual([result.ok,result.id,result.addFailed],[true,'900',true]);
  assert.match(result.reason,/网易云/);
  assert.deepEqual(await create([]),{ok:true,id:'900'});
  const paths = calls.map(c=>c.url.pathname);
  assert.equal(paths.filter(p=>p.endsWith('/playlist/create')).length,3);
  assert.equal(paths.filter(p=>p.endsWith('/playlist/detail')).length,2);
  assert.equal(paths.filter(p=>p.endsWith('/playlist/manipulate/tracks')).length,2);
});

test('unconfirmed or conflicting playlist privacy reports partial success without adding any songs', async t => {
  let declared, actual;
  const {api,calls} = musicApi(t, path => {
    if (path.endsWith('/nuser/account/get')) return {code:200,profile:{userId:13}};
    if (path.endsWith('/playlist/create')) return {code:200,playlist:{id:1234,privacy:declared}};
    if (path.endsWith('/playlist/detail')) return {code:200,playlist:{...list,privacy:actual,trackIds:[]}};
    throw Error('unexpected request');
  },account);
  const create = trackIds => api.cloud({action:'create',name:'私密',userId:13,trackIds});
  for ([declared,actual] of [[undefined,0],[10,0],[0,10],[undefined,undefined]]) {
    const result = await create([1,2]);
    assert.deepEqual([result.ok,result.id,result.addFailed],[true,'1234',true]);
    assert.match(result.reason,/私密/);
  }
  const empty = await create();
  assert.deepEqual([empty.ok,empty.id,empty.privacyWarning],[true,'1234',true]);
  assert.ok(calls.every(c => !c.url.pathname.includes('/manipulate/')));
});

test('a logout after playlist creation prevents a pending add and hides the previous account’s result', async t => {
  let started, finish;
  const reading = new Promise(resolve => {started=resolve;});
  const {api,calls} = musicApi(t, path => {
    if (path.endsWith('/nuser/account/get')) return {code:200,profile:{userId:13}};
    if (path.endsWith('/playlist/create')) return {code:200,playlist:{id:1234,privacy:10}};
    started();
    return new Promise(resolve => {finish=resolve;});
  },account);
  const pending = api.cloud({action:'create',name:'私密',userId:13,trackIds:['1']});
  await reading;
  await api.neteaseLogout();
  finish({code:200,playlist:list});
  await assert.rejects(pending,/切换/);
  assert.equal(calls.length,3);
});

test('legacy playlist records keep their storage identity without becoming links to other music', () => {
  const handlers = {};
  const old = {
    id:'90',title:'历史记录',sourceId:'gd-joox',provider:'joox',artists:[artist],albumId:'56',mvId:'78',
    rawCover:cover,cover,playUrl:'https://example.invalid/song',
  };
  let lists = [{id:'local',name:'原歌单',tracks:[old]}];
  register((name,fn) => {handlers[name] = fn;}, {store:{
    getJsonList:() => lists, saveJsonList:(_,value) => (lists=value),
  }});
  const edit = handlers['music:editPlaylist'];
  const inspect = ([playlist]) => {
    const track = playlist.tracks[0];
    assert.equal(track.id,'90');
    assert.equal(track.sourceId,'gd-joox');
    assert.equal(track.requiresSearch,true);
    assert.equal(track.cover,'');
    for (const key of ['artists','albumId','mvId','playUrl','rawCover']) assert.ok(!(key in track));
    assert.equal(handlers['music:trackInfo'](track),null);
    assert.equal(lists[0].tracks[0],old);
  };
  inspect(handlers['music:playlistsList']());
  const result = edit({action:'rename',id:'local',name:'重命名'});
  inspect(result);
  inspect(edit({action:'tracks',id:'local',tracks:[...result[0].tracks,song(2)]}));
  assert.equal(lists[0].tracks.length,2);
  assert.equal(old.albumId,'56');
});

test('metadata timeout retries only the missing batch and mobile share links keep the original playlist ID', async t => {
  let attempted = 0;
  const {api,calls} = musicApi(t, path => {
    if (path.endsWith('/playlist/detail')) return {code:200,playlist:{...list,trackIds:[{id:1},{id:2}],tracks:[song(2)]}};
    if (!attempted++) throw Object.assign(new Error('timeout'),{name:'AbortError'});
    return {code:200,songs:[song(1)]};
  });
  const data = await api.neteasePlaylistDetail('分享歌单 https://y.music.163.com/m/playlist?id=1234&userid=13');
  assert.equal(data.playlist.missingCount,0);
  assert.deepEqual(data.tracks.map(t=>t.id),['1','2']);
  assert.equal(calls.length,3);
  const invalid = await api.resolveTrack({id:'1'},'outside');
  assert.equal(invalid.code,'quality');
  assert.equal(calls.length,3);
});

test('saved albums and followed artists expose cards, pagination and explicit per-item state only to their owner', async t => {
  const {api, calls} = musicApi(t, path => {
    switch (path) {
      case '/weapi/nuser/account/get': return {code:200, profile:{userId:13}};
      case '/weapi/album/sublist': return {code:200, data:[album], count:2, hasMore:false};
      case '/weapi/artist/sublist': return {code:200, data:[artist], count:3, hasMore:true};
      case '/weapi/album/detail/dynamic': return {code:200, isSub:false};
      case '/weapi/artist/detail/dynamic': return {code:200, followed:true};
      default: throw Error('unexpected request');
    }
  },account);
  const read = (kind, params) => api.saved({kind,userId:13,...params});
  for (const invalid of [{userId:98}, {kind:'song'}, {id:0}, {offset:-2}, {limit:101}]) {
    await assert.rejects(read('album', invalid),/切换|选择|编号|分页/);
  }
  assert.equal(calls.length,0);
  const albums = await read('album');
  assert.deepEqual([albums.items[0].id,albums.items[0].artist,albums.items[0].cover,albums.items[0].saved],
    ['56',artist.name,cover,true]);
  assert.deepEqual([albums.total,albums.more],[2,false]);
  const artists = await read('artist',{limit:1});
  assert.deepEqual([artists.items[0].id,artists.items[0].saved,artists.more,artists.total],['34',true,true,3]);
  assert.deepEqual(await read('artist',{id:'34'}),{saved:true});
  assert.deepEqual(await read('album',{id:56}),{saved:false});
  assert.doesNotMatch(JSON.stringify([albums,artists]),/fixture-only/);
  await api.neteaseLogout();
  await assert.rejects(read('artist'), /登录/);
});

test('unavailable subscription state stays unknown and late pages are discarded on logout', async t => {
  let release, started;
  const waiting = new Promise(done => {started=done;});
  const {api} = musicApi(t, path => {
    if (path.endsWith('/nuser/account/get')) return {code:200,profile:{userId:13}};
    if (path.endsWith('/detail/dynamic')) return {code:200};
    started();
    return new Promise(done => {release=done;});
  },account);
  await assert.rejects(api.saved({kind:'album',userId:'13',id:56}),/状态/);
  const pending = api.saved({kind:'album',userId:'13'});
  await waiting;
  await api.neteaseLogout();
  release({code:200,data:[album],count:1});
  await assert.rejects(pending,/切换/);
});

test('artist and album mutations require exact booleans and never target playlists', async () => {
  const calls = [];
  const engine = service('musicPlaylists', {
    verifyMusicAccount:async auth => assert.equal(auth,account),
    neteaseRequest:async (path, params, cookie, options) => {
      assert.equal(cookie,account.cookie);
      assert.equal(options?.write,true);
      calls.push([path,params]);
      return {code:200};
    },
  });
  const apply = (action,id,liked,userId=13) => engine.manageMusicCloud({action,id,liked,userId},account);
  for (const action of ['artist','album']) {
    await assert.rejects(apply(action,56,'false'),/选择/);
    await assert.rejects(apply(action,'1&extra',true),/编号/);
    await assert.rejects(apply(action,34,true,14),/切换/);
    for (const liked of [true,false]) assert.deepEqual(await apply(action,action === 'artist' ? 34 : 56,liked), {ok:true});
  }
  assert.deepEqual(calls,[
    ['/weapi/artist/sub',{artistId:34,artistIds:'[34]'}],
    ['/weapi/artist/unsub',{artistId:34,artistIds:'[34]'}],
    ['/weapi/album/sub',{id:56}],
    ['/weapi/album/unsub',{id:56}],
  ]);
});

test('playlist ordering protects special, subscribed and foreign slots, verifies the saved order and never replays', async () => {
  const own = {userId:13,creator:{userId:13},subscribed:false,specialType:0};
  const initial = [
    {...own,id:1,specialType:5}, {...own,id:2}, {...own,id:3,subscribed:true},
    {...own,id:4}, {...own,id:5,creator:{userId:99},userId:99},
  ];
  let lists = initial, persist = true, deny = false;
  const writes = [];
  const engine = service('musicPlaylists', {
    verifyMusicAccount:async () => {},
    neteaseRequest:async (path, data, cookie, opts) => {
      assert.equal(cookie, account.cookie);
      if (path === '/weapi/user/playlist') {
        assert.equal(data.uid,13);
        assert.equal(typeof data.includeVideo,'boolean');
        return {playlist:lists.slice(data.offset,data.offset+3),more:data.offset === 0};
      }
      assert.equal(path,'/weapi/playlist/order/update');
      assert.equal(opts?.write,true);
      writes.push(data);
      if (deny) throw Object.assign(Error('denied'),{status:403});
      if (persist) lists = JSON.parse(data.ids).map(id => lists.find(row => row.id === id));
      return {code:200};
    },
  });
  const before = [1,2,3,4,5], after = [1,4,3,2,5];
  const apply = (ids,baseIds=before) => engine.manageMusicCloud({action:'orderLists',userId:'13',ids,baseIds},account);
  for (const invalid of [[1,2,3,4], [1,2,2,4,5], [1,2,7,4,5]]) await assert.rejects(apply(invalid), /歌单/);
  for (const locked of [[2,1,3,4,5], [1,3,2,4,5], [1,5,3,4,2]]) await assert.rejects(apply(locked),/普通歌单/);
  await assert.rejects(apply(before,after),/刷新/);
  assert.equal(writes.length,0);
  assert.deepEqual(await apply(after),{ok:true});
  assert.deepEqual(writes,[{ids:'[1,4,3,2,5]'}]);
  await assert.rejects(apply(after),/刷新/);
  persist = false;
  await assert.rejects(apply(before,after), /未确认/);
  deny = true;
  await assert.rejects(apply(before,after), /不支持/);
  assert.equal(writes.length,3);
});

test('visible playlist order is projected onto the full sequence with hidden video slots preserved', async () => {
  const own = {userId:13, specialType:0, subscribed:false};
  const video = id => ({...own, id, playlistType:'VIDEO'});
  let full = [video(90), {...own,id:1,specialType:5}, {...own,id:2}, video(91),
    {...own,id:3,subscribed:true}, {...own,id:4}, video(92)];
  const writes = [];
  const engine = service('musicPlaylists', {
    verifyMusicAccount:async () => {},
    neteaseRequest:async (path, data) => {
      if (path === '/weapi/user/playlist') {
        const rows = data.includeVideo ? full : full.filter(row => row.playlistType !== 'VIDEO');
        const end = data.offset + 2;
        return {playlist:rows.slice(data.offset,end), more:end < rows.length};
      }
      assert.equal(path,'/weapi/playlist/order/update');
      const ids = JSON.parse(data.ids);
      writes.push(ids);
      full = ids.map(id => full.find(row=>row.id === id));
      return {code:200};
    },
  });
  const apply = (ids, baseIds = [1,2,3,4]) =>
    engine.manageMusicCloud({action:'orderLists',userId:13,ids,baseIds},account);
  await assert.rejects(apply([2,1,3,4]), /普通歌单/);
  await assert.rejects(apply([1,3,2,4]), /普通歌单/);
  await assert.rejects(apply([1,4,2],[1,2,4]), /刷新/);
  await assert.rejects(apply([1,90,3,4],[1,90,3,4]), /刷新/);
  assert.deepEqual(await apply([1,4,3,2]),{ok:true});
  assert.deepEqual(writes,[[90,1,4,91,3,2,92]]);
  await assert.rejects(apply([1,4,3,2]), /刷新/);
  assert.equal(writes.length,1);
});

test('a changed sequence between complete and visible reads or a moved video on confirmation is never accepted', async () => {
  const own = {userId:13,specialType:0,subscribed:false};
  const a = {...own,id:1}, b = {...own,id:2}, hidden = {...own,id:9,playlistType:'VIDEO'};
  let full = [b,hidden,a], writes = 0;
  const engine = service('musicPlaylists', {
    verifyMusicAccount:async () => {},
    neteaseRequest:async (path,data) => {
      if (path.endsWith('/user/playlist')) {
        return {playlist:data.includeVideo ? full : [a,b], more:false};
      }
      writes++;
      full = [hidden,b,a]; // Different from the requested [b,hidden,a].
      return {code:200};
    },
  });
  const apply = () => engine.manageMusicCloud({action:'orderLists',userId:13,baseIds:[1,2],ids:[2,1]},account);
  await assert.rejects(apply(),/刷新/);
  full = [a,hidden];
  await assert.rejects(apply(),/刷新/);
  full = [a,hidden,{...b,subscribed:true}];
  await assert.rejects(apply(),/普通歌单/);
  assert.equal(writes,0);
  full = [a,hidden,b];
  await assert.rejects(apply(),/未确认/);
  assert.equal(writes,1);
});

test('truncated playlists, mixed local selections and stale batch removals are rejected before any mutation', async t => {
  let playlist = {...list,trackCount:3,trackIds:[{id:1},{id:2},{id:3}]};
  const {api,calls} = musicApi(t, path => {
    if (path.endsWith('/nuser/account/get')) return {code:200,profile:{userId:13}};
    if (path.endsWith('/user/playlist')) return {code:200,playlist:[],more:true};
    return {code:200,playlist};
  },account);
  const change = fields => api.cloud({userId:13,id:1234,...fields});
  await assert.rejects(change({action:'add',trackIds:[2,'local-'+'a'.repeat(64)]}),/编号/);
  assert.equal(calls.length,0);
  await assert.rejects(change({action:'add',trackIds:[2,4]}), /已在/);
  await assert.rejects(change({action:'remove',trackIds:[2,3],baseIds:[1,3,2]}),/更改/);
  playlist = {...playlist,trackCount:7};
  await assert.rejects(change({action:'remove',trackIds:[1,2]}),/完整/);
  await assert.rejects(change({action:'orderLists',baseIds:[1,2],ids:[2,1]}),/完整/);
  await assert.rejects(api.neteaseUserPlaylists(),/完整/);
  assert.ok(calls.every(c => /account\/get|user\/playlist|playlist\/detail/.test(c.url.pathname)));
});

test('changing accounts while reading the playlist order prevents any write', async t => {
  let release, notify;
  const pending = new Promise(resolve => {notify=resolve;});
  const {api,calls} = musicApi(t, path => {
    if (path.endsWith('/nuser/account/get')) return {code:200,profile:{userId:13}};
    notify();
    return new Promise(resolve => {release=resolve;});
  },account);
  const request = api.cloud({action:'orderLists',userId:13,baseIds:[1,2],ids:[2,1]});
  await pending;
  await api.neteaseLogout();
  release({code:200,playlist:[1,2].map(id => ({id,userId:13,specialType:0})),more:false});
  await assert.rejects(request,/切换/);
  assert.deepEqual(calls.map(c=>c.url.pathname),['/weapi/nuser/account/get','/weapi/user/playlist']);
});
