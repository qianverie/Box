const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {mountIpc} = require('../electron/ipc/index.cjs');
const music = require('../electron/ipc/music.cjs');

const local = {
  id:'local-' + 'e'.repeat(64), provider:'local', sourceId:'local', title:'本机音频',
  artist:'本机艺人', album:'专辑', durationSec:200,
};
const online = {id:'1', title:'网易云歌曲', sourceId:'netease-web', provider:'netease'};

function fixture(t) {
  const sender = {}, handlers = new Map(), broadcasts = [];
  const data = {
    lists:[], disabled:false, cancelled:false,
    track:{...local,cover:'http://127.0.0.1:1234/local-art/runtime'},
  };
  const services = {
    store:{
      getJsonList:() => data.lists,
      saveJsonList:(_, lists) => (data.lists=lists),
    },
    windows:{broadcast: (...args) => broadcasts.push(args)},
    modules:{enabled: id => id === 'music' && !data.disabled},
    getWindow: value => {assert.equal(value,sender); return {};},
    dialog:{showOpenDialog:async () => ({canceled:data.cancelled,filePaths:['picked']})},
    localMusic:{
      extensions:['flac'],
      list:() => ({tracks:data.track ? [data.track] : []}),
      lookup:id => (id === local.id && data.track) || null,
      importPaths:async (paths, folder) => {
        assert.deepEqual(paths,['picked']);
        assert.equal(folder,false);
        return {tracks:[data.track]};
      },
      remove:async ids => {
        if (ids.length !== 1 || ids[0] !== local.id) throw Error('列表已变更');
        data.track=null;
        return {tracks:[]};
      },
      rescan:async () => ({tracks:[data.track]}),
      resolve:id => ({ok:id === local.id}),
    },
  };
  t.after(mountIpc({
    handle:(name,fn)=>handlers.set(name,fn), removeHandler:name=>handlers.delete(name),
  }, services, [music]));
  let api;
  new Function('require', readFileSync(require.resolve('../electron/preload.cjs'),'utf8'))(() => ({
    ipcRenderer:{invoke:async (name,payload)=>handlers.get(name)({sender},payload)},
    contextBridge:{exposeInMainWorld:(_,value)=>{api=value;}},
  }));
  return {api,data,broadcasts,sender};
}

test('local imports, rescans and removals notify all windows only on success and share the music switch', async t => {
  const {api:{localMusic},data,broadcasts} = fixture(t);
  assert.equal((await localMusic.list()).tracks[0].id,local.id);
  assert.equal((await localMusic.resolve(local.id)).ok,true);
  data.cancelled=true;
  assert.equal((await localMusic.pick('files')).cancelled,true);
  await assert.rejects(localMusic.remove([]), /变更/);
  assert.equal(broadcasts.length,0);
  data.cancelled=false;
  await localMusic.pick('files');
  await localMusic.rescan();
  await localMusic.remove([local.id]);
  assert.deepEqual(broadcasts,Array.from({length:3}, () => ['windows:event',{type:'local-music-changed'}]));
  data.disabled=true;
  await assert.rejects(localMusic.list(),/停用/);
  await assert.rejects(localMusic.resolve(local.id),/停用/);
});

test('mixed playlists use authorized local metadata, omit temporary capabilities and reflect removal on reread', async t => {
  const {api:{music,localMusic},data} = fixture(t);
  const forged = {...local,title:'forged',file:'forged',playUrl:'forged',cover:'forged',cookie:'forged'};
  const [list] = await music.editPlaylist({action:'add',name:'列表',tracks:[online,forged]});
  assert.equal(list.tracks[0].id,online.id);
  assert.equal(list.tracks[1].title,local.title);
  assert.equal(list.tracks[1].cover,data.track.cover);
  assert.doesNotMatch(JSON.stringify(data.lists), /local-art|runtime|forged/);
  data.track = {...local,cover:'http://127.0.0.1:5678/local-art/current'};
  assert.equal((await music.playlistsList())[0].tracks[1].cover,data.track.cover);
  await music.playlistsSave([list]);
  assert.doesNotMatch(JSON.stringify(data.lists),/local-art|runtime|forged/);
  await assert.rejects(music.editPlaylist({action:'add',name:'伪造',tracks:[{...local,id:'local-'+'0'.repeat(64)}]}), /未导入/);
  await localMusic.remove([local.id]);
  const missing = (await music.playlistsList())[0].tracks[1];
  assert.equal(missing.unavailable,true);
  assert.equal(missing.cover,undefined);
  assert.equal(missing.title,local.title);
  await assert.rejects(music.editPlaylist({action:'add',name:'失效',tracks:[missing]}), /已移除/);
  const [changed] = await music.editPlaylist({action:'tracks',id:list.id,baseIds:[online.id,local.id],tracks:[missing,online]});
  assert.equal(changed.tracks[0].unavailable,true);
});

test('legacy tracks without IDs survive additions, removals and reordering as distinct original rows', async t => {
  const {api:{music},data} = fixture(t);
  const first = {title:'甲'}, second = {title:'乙'};
  data.lists = [{id:'legacy',name:'旧歌单',tracks:[first,second,online]}];
  const edit = tracks => music.editPlaylist({action:'tracks',id:'legacy',tracks,
    baseIds:data.lists[0].tracks.map(t => String(t.id))});
  const [{tracks:[a,b]}] = await music.playlistsList();
  await edit([a,b]);
  assert.deepEqual(data.lists[0].tracks,[first,second]);
  await edit([a,b,online]);
  assert.equal(data.lists[0].tracks[0],first);
  assert.equal(data.lists[0].tracks[1],second);
  await edit([b,online,a]);
  assert.equal(data.lists[0].tracks[0],second);
  assert.equal(data.lists[0].tracks[2],first);
  const before = data.lists;
  await assert.rejects(edit([a,a]),/重复/);
  await assert.rejects(edit([{...a,title:'伪造'}]),/有效/);
  assert.equal(data.lists,before);
  await edit([b]);
  assert.equal(data.lists[0].tracks[0],second);
});

test('indistinguishable old rows retain hidden metadata in order and cannot be partially removed', async t => {
  const {api:{music},data} = fixture(t);
  const first = {title:'旧歌',artist:'甲',rawUrl:'old-a'}, second = {...first,rawUrl:'old-b'};
  const different = {...first,artist:'乙',rawUrl:'old-c'};
  data.lists = [{id:'legacy',name:'旧歌单',tracks:[first,second,different]}];
  const edit = tracks => music.editPlaylist({action:'tracks',id:'legacy',tracks});
  const [{tracks:[a,b,c]}] = await music.playlistsList();
  assert.deepEqual(a,b);
  await edit([c,a,b,online]);
  assert.deepEqual(data.lists[0].tracks.slice(0,3),[different,first,second]);
  const before = data.lists;
  await assert.rejects(edit([c,b,online]),/无法区分/);
  assert.equal(data.lists,before);
  await edit([c]);
  assert.deepEqual(data.lists[0].tracks,[different]);
});

test('local list sorting preserves all playlist data and rejects a stale, incomplete or duplicated order', async t => {
  const {api:{music},data} = fixture(t);
  const first = {id:'a',name:'A',tracks:[online]}, second = {id:2,name:'B',tracks:[]};
  data.lists = [first,second];
  const reorder = (ids,baseIds) => music.editPlaylist({action:'orderLists',ids,baseIds});
  for (const invalid of [['a'],['a','a'],['a','b']]) await assert.rejects(reorder(invalid,['a',2]),/歌单/);
  await assert.rejects(reorder([2,'a']),/完整/);
  assert.deepEqual((await reorder(['2','a'],['a','2'])).map(p=>p.id),[2,'a']);
  assert.equal(data.lists[1],first);
  assert.equal(data.lists[0],second);
  await assert.rejects(reorder([2,'a'],['a',2]),/刷新/);
  assert.equal(data.lists[1],first);
  data.lists = [first,{name:'无编号'}];
  await assert.rejects(reorder(['undefined','a'],['a','undefined']),/编号/);
  assert.equal(data.lists[0],first);
});
