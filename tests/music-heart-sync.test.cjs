const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {createRequire} = require('node:module');
const netease = require('../electron/services/musicNetease.cjs');

// Keep the real playlist and metadata validation, replacing the transport
// before encryption. The test store, sidecar and accounts all live in memory.
function service(name, overrides) {
  const file = require.resolve('../electron/services/' + name + '.cjs');
  const local = createRequire(file);
  const target = {exports:{}};
  new Function('require', 'module', readFileSync(file, 'utf8'))(id => overrides[id] ?? local(id), target);
  return target.exports;
}

const authFor = userId => ({profile:{userId}, cookie:'fixture-only-' + userId});
const favorite = id => ({
  id:String(id), key:'music::netease-web::' + id, mediaType:'music', sourceId:'netease-web',
  title:'歌曲' + id, addedAt:100,
});
const ids = rows => rows.map(row => String(row.id)).sort();

function setup(local = [], cloud = []) {
  const f = {
    auth:authFor(71), cloud:new Set(cloud.map(String)), rows:local.map(favorite), calls:[], writes:[],
    saves:0, disk:new Map(),
  };
  const store = {
    dataDir:'mock', getFavorites:() => structuredClone(f.rows),
    saveFavorites:rows => {
      if (f.diskFull) throw Error('disk full');
      f.saves++;
      f.rows = structuredClone(rows);
    },
    _writeJson:(file,data) => f.disk.set(file, JSON.stringify(data)),
  };
  const request = async (url, body, cookie, options) => {
    f.calls.push(url);
    if (cookie !== f.auth.cookie) throw Error('账号已切换');
    const owner = f.auth.profile.userId;
    const playlist = {creator:{userId:owner},specialType:5,id:901};
    if (url === '/weapi/song/like/get') return f.likes || {ids:[...f.cloud]};
    if (url === '/weapi/user/playlist') return {playlist:[playlist],more:false};
    if (url === '/weapi/v6/playlist/detail') {
      const tracks = f.playlist || [...f.cloud];
      return {playlist:{...playlist,trackCount:tracks.length,trackIds:tracks.map(id => ({id}))}};
    }
    if (url === '/weapi/v3/song/detail') {
      f.onDetails?.();
      return {songs:f.missing ? [] : JSON.parse(body.c).map(({id}) => ({
        id, name:'歌曲' + id, ar:[{id:9,name:'歌手'}], dt:101000,
        al:{id:10,name:'专辑',picUrl:'https://p1.music.126.net/cover.jpg?token=private'},
        mp3Url:'http://127.0.0.1:9999/secret', cookie,
      }))};
    }
    if (url === '/weapi/radio/like') {
      assert.equal(options.write,true);
      f.writes.push([String(body.trackId),body.like]);
      if (!f.ignoreWrites) {
        if (body.like) f.cloud.add(String(body.trackId));
        else f.cloud.delete(String(body.trackId));
      }
      if (f.afterWrite) await f.afterWrite();
      return {};
    }
    throw Error('Unexpected endpoint ' + url);
  };
  const client = {...netease, neteaseRequest:request, verifyMusicAccount:async (auth,check) => {
    if (f.expired || f.auth.cookie !== auth.cookie) throw Error('无法核实网易云登录状态');
    if (f.onVerify) await f.onVerify();
    check?.();
  }};
  const mocks = {
    './musicNetease.cjs':client,
    'node:fs':{existsSync:file => f.disk.has(file), readFileSync:file => f.disk.get(file)},
  };
  mocks['./musicCatalog.cjs'] = service('musicCatalog', mocks);
  mocks['./musicPlaylists.cjs'] = service('musicPlaylists', mocks);
  const {createHeartSync} = service('musicHeartSync', mocks);
  f.restart = () => { f.sync = createHeartSync(store); };
  f.restart();
  f.run = (action, token, userId = f.auth.profile.userId) => {
    const current = f.auth;
    return f.sync.run({action,token,userId}, current, () => {
      if (f.auth !== current) throw Error('账号已切换');
    });
  };
  f.enable = async () => f.run('enable', (await f.run('preview')).token);
  f.edit = (id, liked) => {
    const item = liked ? favorite(id) : f.rows.find(row => row.id === String(id));
    if (liked) f.rows.unshift(item);
    else f.rows = f.rows.filter(row => row !== item);
    return f.sync.note({side:'local',item,liked},f.auth);
  };
  return f;
}

test('disabled sync is offline, preview is read-only, and the first confirmed merge only adds eligible songs', async () => {
  const f = setup([1,2], [2,3]);
  const other = [
    {key:'video', mediaType:'video', id:'1'},
    {key:'music::local::4', mediaType:'music', provider:'local', sourceId:'local', id:'4'},
    {key:'music::other::5', mediaType:'music', provider:'other', id:'5'},
    {...favorite(6), ownerId:72}, {...favorite(7), requiresSearch:true},
  ];
  f.rows.push(...other);
  assert.equal(f.sync.status(71).enabled, false);
  await f.run('sync');
  assert.deepEqual(f.calls, []);
  await assert.rejects(f.run('enable'), /预览/);
  const {token,preview} = await f.run('preview');
  assert.equal(preview.localCount, 2);
  assert.equal(preview.cloudCount, 2);
  assert.equal(preview.addLocal, 1);
  assert.equal(preview.addCloud, 1);
  assert.equal(preview.removeCloud + preview.removeLocal, 0);
  assert.equal(f.saves, 0);
  assert.equal(f.disk.size, 0);
  assert.deepEqual(f.writes, []);
  const result = await f.run('enable',token);
  assert.ok(result.enabled && result.localChanged && result.cloudChanged);
  assert.deepEqual(f.writes,[['1',true]]);
  assert.equal(f.rows[0].key,'music::netease-web::3');
  assert.equal(f.rows[0].artist,'歌手');
  assert.deepEqual(f.rows.slice(-other.length),other);
  assert.doesNotMatch(JSON.stringify([f.rows,...f.disk.values()]), /127\.0\.0\.1|fixture-only|token=|mp3Url/);
  await assert.rejects(f.run('enable',token), /预览/);
  f.restart();
  assert.equal(f.sync.status(71).paired,3);
  const idle = await f.run('sync');
  assert.ok(!idle.localChanged && !idle.cloudChanged);
  await f.run('disable');
  const count = f.calls.length;
  await f.run('sync');
  assert.equal(f.calls.length,count);
});

test('a preview cannot authorize a changed local snapshot, another account, a cancelled confirmation or new cloud data', async () => {
  const f = setup([1],[2]);
  const first = await f.run('preview');
  f.rows.push(favorite(5));
  await assert.rejects(f.run('enable', first.token), /变化/);
  const second = await f.run('preview');
  await f.run('cancel',second.token);
  await assert.rejects(f.run('enable',second.token), /预览/);
  const third = await f.run('preview');
  f.auth = authFor(72);
  await assert.rejects(f.run('enable', third.token, 71), /切换/);
  await assert.rejects(f.run('enable', third.token), /预览/);
  const fourth = await f.run('preview');
  f.cloud.add('9');
  await assert.rejects(f.run('enable',fourth.token), /变化/);
  assert.deepEqual(f.writes,[]);
  assert.equal(f.saves,0);
});

test('a second login of the same account invalidates its previous session preview', async () => {
  const f = setup([1],[2]);
  const {token} = await f.run('preview');
  f.auth = authFor(71);
  await assert.rejects(f.run('enable',token), /切换/);
  assert.equal(f.sync.status(71).paused,false);
  assert.deepEqual(f.writes,[]);
  assert.equal(f.saves,0);
});

test('duplicate historical identities and a foreign key collision are protected in both directions', async () => {
  const f = setup([1,2],[2,3]);
  f.rows.push({...favorite(1),key:'music::gd-netease::1',sourceId:'gd-netease'});
  f.rows.push({...favorite(3),provider:'unrelated'});
  const initial = structuredClone(f.rows);
  const result = await f.enable();
  assert.equal(result.paired,1);
  assert.deepEqual(f.writes,[]);
  assert.deepEqual(f.rows,initial);
});

test('automatic reconciliation applies independent local and cloud changes in both directions', async () => {
  const f = setup([1,2,3], [1,2,3]);
  await f.enable();
  assert.equal(f.edit(1,false),true);
  assert.equal(f.edit(4,true),true);
  f.cloud.delete('2');
  f.cloud.add('5');
  f.onDetails = () => f.rows.push({key:'comic',mediaType:'comic',id:'comic'});
  const result = await f.run('sync');
  assert.equal(result.paired,3);
  assert.deepEqual(f.writes, [['4',true],['1',false]]);
  assert.deepEqual([...f.cloud].sort(),['3','4','5']);
  assert.deepEqual(ids(f.rows),['3','4','5','comic']);
  assert.ok(f.calls.includes('/weapi/v6/playlist/detail'));
  assert.equal(f.saves,1);
  await f.run('sync');
  assert.equal(f.saves,1);
});

test('an empty endpoint, invalid IDs, expired credentials and a contradictory playlist cannot erase favorites', async () => {
  const f = setup([1,2],[1,2]);
  await f.enable();
  f.expired = true;
  assert.equal((await f.run('sync')).ok,false);
  f.expired = false;
  for (const likes of [{ids:['1','bad']},{ids:['1'],more:true},{ids:['1'],count:2},{ids:['1'],userId:88},{}]) {
    f.likes = likes;
    assert.equal((await f.run('sync')).ok,false);
  }
  f.likes = {ids:['1']};
  assert.equal((await f.run('sync')).ok,false);
  f.likes = {ids:[]};
  assert.equal((await f.run('sync')).needsConfirmation,true);
  const n = f.calls.length;
  await f.run('sync');
  assert.equal(f.calls.length,n);
  const {preview,token} = await f.run('preview');
  assert.equal(preview.review,'empty');
  await assert.rejects(f.run('confirm',token), /不一致/);
  assert.equal(f.saves,0);
  assert.equal(f.writes.length,0);
  assert.deepEqual(ids(f.rows),['1','2']);
});

test('explicitly cancelling the final cloud heart is checked against the owner playlist', async () => {
  const f = setup([3],[3]);
  await f.enable();
  f.cloud.clear();
  assert.equal(f.sync.note({side:'cloud',id:'3',liked:false},f.auth),true);
  const result = await f.run('sync');
  assert.equal(result.localChanged,true);
  assert.deepEqual(f.rows,[]);
});

test('a backup or unexplained loss pauses removals and requires a new add-only merge', async () => {
  const f = setup([1,2],[1,2]);
  await f.enable();
  f.rows = [favorite(1)];
  assert.equal((await f.run('sync')).needsConfirmation,true);
  assert.equal(f.writes.length,0);
  const fix = await f.run('preview');
  assert.ok(fix.preview.mergeOnly);
  assert.equal(fix.preview.addLocal,1);
  await f.run('confirm',fix.token);
  assert.deepEqual(ids(f.rows),['1','2']);
  f.edit(1,false);
  f.sync.invalidate();
  f.restart();
  assert.ok(f.sync.status(71).paused);
  const {preview} = await f.run('preview');
  assert.equal(preview.review,'restore');
  assert.equal(preview.removeCloud,0);
  assert.equal(f.writes.length,0);
});

test('bulk unlikes are staged, a pending review survives restart, and confirmation is single use', async () => {
  const ids = Array.from({length:12},(_,i) => i+1);
  const f = setup(ids,ids);
  await f.enable();
  for (const id of [1,2,3]) f.edit(id,false);
  const automatic = await f.run('sync');
  assert.ok(automatic.enabled && automatic.needsConfirmation);
  f.restart();
  assert.ok(f.sync.status(71).paused);
  const {preview,token} = await f.run('preview');
  assert.equal(preview.removeCloud,3);
  assert.equal(preview.removals.length,3);
  assert.deepEqual(f.writes,[]);
  const result = await f.run('confirm', token);
  assert.equal(result.paired,9);
  assert.deepEqual(f.writes,[['1',false],['2',false],['3',false]]);
  await assert.rejects(f.run('confirm',token), /预览/);
});

test('opposite explicit edits require an additive conflict resolution', async () => {
  const f = setup([1,2],[1,2]);
  await f.enable();
  f.edit(1,false);
  f.sync.note({side:'cloud',id:1,liked:true},f.auth);
  assert.equal((await f.run('sync')).needsConfirmation,true);
  const {preview,token} = await f.run('preview');
  assert.equal(preview.review,'conflict');
  assert.equal(preview.removeCloud,0);
  await f.run('confirm', token);
  assert.deepEqual(ids(f.rows),['1','2']);
  assert.equal(f.writes.length,0);
});

test('a switched account never claims or unlikes another account’s local hearts', async () => {
  const f = setup([1],[1]);
  await f.enable();
  f.auth = authFor(72);
  f.cloud = new Set(['2']);
  assert.equal(f.edit(3,true),false);
  const b = await f.run('preview');
  assert.equal(b.preview.localCount,1);
  await f.run('enable',b.token);
  assert.deepEqual(f.writes,[['3',true]]);
  f.auth = authFor(71);
  f.cloud = new Set(['1']);
  const result = await f.run('sync');
  assert.equal(result.paired,1);
  assert.deepEqual(ids(f.rows),['1','2','3']);
  assert.deepEqual(f.writes,[['3',true]]);
});

test('an ambiguous cloud write is not replayed automatically or after a restart', async () => {
  const f = setup([1],[1]);
  await f.enable();
  f.edit(2,true);
  f.afterWrite = () => { throw Error('response lost'); };
  const failed = await f.run('sync');
  assert.ok(!failed.ok && failed.cloudChanged && failed.paused);
  f.restart();
  await f.run('sync');
  assert.deepEqual(f.writes,[['2',true]]);
  const {preview,token} = await f.run('preview');
  assert.equal(preview.addCloud,0);
  const retry = await f.run('confirm',token);
  assert.equal(retry.paired,2);
  assert.deepEqual(f.writes,[['2',true]]);
});

test('account changes and unconfirmed server success stop a merge before any local edits', async () => {
  for (const switchUser of [true,false]) {
    const f = setup([1,2],[3]);
    if (switchUser) f.afterWrite = () => { f.auth = authFor(72); };
    else f.ignoreWrites = true;
    const result = await f.enable();
    assert.equal(result.ok,false);
    assert.equal(f.saves,0);
    assert.equal(f.sync.status(71).paused,true);
    if (switchUser) assert.equal(f.writes.length,1);
  }
});

test('metadata failure, a changed snapshot or disk failure preserves the previous base', async () => {
  const f = setup([1],[1]);
  await f.enable();
  f.cloud.add('2');
  f.missing = true;
  assert.equal((await f.run('sync')).ok,false);
  f.missing = false;
  f.onDetails = () => f.edit(3,true);
  assert.equal((await f.run('sync')).ok,false);
  f.onDetails = null;
  f.diskFull = true;
  assert.equal((await f.run('sync')).ok,false);
  assert.equal(f.sync.status(71).paired,1);
  assert.equal(f.sync.status(71).needsConfirmation,true);
  assert.deepEqual(ids(f.rows),['1','3']);
  f.diskFull = false;
  const next = await f.run('preview');
  assert.equal(next.preview.addCloud,0);
  await f.run('confirm',next.token);
  assert.deepEqual(ids(f.rows),['1','2','3']);
});

test('a cloud change during metadata lookup invalidates a mixed-direction merge before writes', async () => {
  const f = setup([1],[2]);
  f.onDetails = () => f.cloud.add('7');
  await assert.rejects(f.enable(), /变化/);
  assert.deepEqual(f.writes,[]);
  assert.equal(f.saves,0);
  assert.equal(f.sync.status(71).enabled,false);
});

test('disable persists during the first in-flight request and prevents later writes or stale results', async () => {
  const f = setup([1],[1]);
  await f.enable();
  f.edit(2,true);
  f.edit(3,true);
  f.edit(4,true);
  f.cloud.add('5');
  let release, entered;
  const firstWrite = new Promise(resolve => { entered = resolve; });
  f.afterWrite = () => new Promise(resolve => { release = resolve; entered(); });
  const active = f.run('sync');
  await firstWrite;
  const sent = f.calls.length;
  assert.equal((await f.run('cancel','other-preview')).enabled,true);
  await assert.rejects(f.run('disable',undefined,72), /切换/);
  assert.equal(f.sync.status(71).enabled,true);
  const disabled = await f.run('disable');
  assert.equal(disabled.enabled,false);
  assert.equal(disabled.needsConfirmation,false);
  release();
  const interrupted = await active;
  assert.ok(interrupted.interrupted && !interrupted.enabled && interrupted.cloudChanged);
  assert.deepEqual(f.sync.status(71),disabled);
  assert.equal(f.writes.length,1);
  assert.equal(f.saves,0);
  assert.equal(f.calls.length,sent);
  f.restart();
  assert.deepEqual(await f.run('sync'),disabled);
  assert.equal(f.calls.length,sent);
});

test('an interrupted first merge cannot transfer local ownership to a different account', async () => {
  const f = setup([1,2],[3]);
  const foreign = {...favorite(4), neteaseUserId:72};
  f.rows.push(foreign);
  assert.equal(f.sync.note({side:'local',item:foreign,liked:true},f.auth),false);
  f.afterWrite = () => { f.auth = authFor(72); };
  assert.equal((await f.enable()).ok,false);
  f.restart();
  f.cloud = new Set(['5']);
  const {preview} = await f.run('preview');
  assert.equal(preview.localCount,1);
  assert.equal(preview.addCloud,1);
  assert.equal(f.saves,0);
});

for (const phase of ['onVerify','afterWrite']) {
  test('a new panel can stop first activation during ' + phase + ' only for its own UID', async () => {
    const f = setup([1,2,3],[4]);
    const {token} = await f.run('preview');
    let enter, release;
    const entered = new Promise(resolve => { enter = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    f[phase] = () => { enter(); return gate; };
    const task = f.run('enable',token);
    await entered;
    const live = await f.run('status');
    assert.ok(live.enabling && live.inProgress && !live.enabled);
    assert.ok(!live.paused && !live.needsConfirmation && !live.message);
    assert.equal(f.sync.status(72).inProgress,false);
    assert.equal(f.sync.status(72).enabling,false);
    assert.equal((await f.run('cancel',token)).enabling,true);
    const sent = f.calls.length;
    const stopped = await f.run('disable');
    assert.ok(!stopped.enabling && !stopped.inProgress && !stopped.enabled);
    release();
    const result = await task;
    assert.ok(result.interrupted && !result.enabling && !result.inProgress);
    assert.equal(f.saves,0);
    assert.equal(f.calls.length,sent);
    assert.equal(f.writes.length,phase === 'afterWrite' ? 1 : 0);
    f.restart();
    assert.deepEqual(f.sync.status(71),stopped);
  });
}

test('only active work reports progress, never a settled response or a crash recovery record', async () => {
  const f = setup([1],[2]);
  const success = await f.enable();
  assert.ok(success.enabled && !success.inProgress && !success.enabling);
  f.edit(3,true);
  f.afterWrite = () => {
    const live = f.sync.status(71);
    assert.ok(live.inProgress && live.enabled && !live.enabling);
    throw Error('lost connection');
  };
  const failed = await f.run('sync');
  assert.ok(!failed.inProgress && !failed.enabling && failed.needsConfirmation);
  f.restart();
  assert.ok(f.sync.status(71).paused && !f.sync.status(71).inProgress);
});
