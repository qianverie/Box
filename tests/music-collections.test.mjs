import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { load } from './music-renderer.mjs';
import { editLocalPlaylist } from '../electron/services/musicPlaylists.cjs';
import * as library from '../src/modules/music/flow/library.mjs';
import * as equalizer from '../src/modules/music/equalizer.mjs';

const selection = load('modules/music/Selection.jsx', {'./flow/library.mjs':library});
const Collections = load('modules/music/Collections.jsx', {'./Selection.jsx':selection}).default;
const catalogue = load('modules/music/Catalogue.jsx', {
  './Selection.jsx':selection, './flow/library.mjs':library, './MusicCover.jsx':() => null, '../../core/ViewFrame.jsx':{},
});
const {PlaybackLists, Sound} = load('modules/music/ListeningTools.jsx', {
  './Catalogue.jsx':catalogue, './equalizer.mjs':equalizer, './playbackMemory.mjs':{loadRecent:() => []},
});
const account = {loggedIn:true, profile:{userId:71}};
const mine = {id:'810', name:'夜航', creatorId:'71', specialType:0, subscribed:false, trackCount:2};
const first = {id:1, title:'甲', artist:'歌手', sourceId:'netease-web'};
const second = {id:'2', title:'乙'};
const localSong = {
  id:'local-' + 'a'.repeat(64), sourceId:'local', provider:'local', title:'本地曲目', artist:'本地歌手', album:'本地专辑',
};
const detail = (playlist = mine, tracks = [first, second]) => ({ok:true, playlist, tracks});

async function mount(t, initial = {}, Component = Collections) {
  const {window} = new JSDOM('<main></main>');
  const {document} = window;
  const originals = Object.getOwnPropertyDescriptors(globalThis);
  const stubs = {window, document, IS_REACT_ACT_ENVIRONMENT:true};
  Object.assign(globalThis, stubs);
  const {createRoot} = await import('react-dom/client');
  const {Simulate} = await import('react-dom/test-utils');
  const root = createRoot(document.querySelector('main'));
  t.after(() => {
    act(() => root.unmount());
    window.close();
    for (const key of Object.keys(stubs)) {
      if (originals[key]) Object.defineProperty(globalThis, key, originals[key]);
      else delete globalThis[key];
    }
  });
  const calls = [], opened = [], controls = [];
  let syncs = 0;
  const transport = {
    dispatch:(action, value) => { controls.push({action, value}); },
    subscribe:() => () => {}, snapshot:() => ({recentVersion:0}),
  };
  const open = route => opened.push(route);
  const ctx = {open, transport, favorites:[], audioIndex:0, queue:[first, second, first]};
  const props = {
    account, online:[mine], local:[], transport, ctx,
    onLocal:rows => render({local:rows}), onCloud:async () => { syncs++; },
    open, ...initial,
  };
  const store = {getJsonList:() => props.local, saveJsonList:(_, rows) => rows};
  const localMusic = {lookup:id => id === localSong.id ? localSong : null};
  const music = {
    editPlaylist:async change => { calls.push(change); return editLocalPlaylist(store, change, localMusic); },
    neteasePlaylistDetail:async () => detail(),
    cloud:async change => { calls.push(change); return {ok:true, id:'990'}; },
  };
  window.animeBox = {music};
  function render(changes) {
    Object.assign(props, changes);
    root.render(React.createElement(Component, props));
  }
  const buttons = label => [...document.querySelectorAll('button')].filter(button =>
    (button.getAttribute('aria-label') || button.textContent) === label);
  await act(async () => render());
  return {
    music, calls, opened, buttons, document, controls, ctx,
    get text() { return document.body.textContent; },
    get syncs() { return syncs; },
    update:changes => act(async () => render(changes)),
    click:async (label, index = 0) => {
      const button = buttons(label)[index];
      assert.ok(button, '找不到按钮 ' + label + ' · ' + document.body.textContent);
      await act(async () => button.click());
    },
    type:async value => {
      const input = document.querySelector('input');
      await act(async () => Simulate.change(input, {target:{value}}));
    },
    check:async i => {
      const boxes = document.querySelectorAll('input[type=checkbox]');
      await act(async () => boxes[i].click());
    },
    moveKey:async (i, key) => {
      const grip = document.querySelectorAll('.il-order-grip')[i];
      await act(async () => Simulate.keyDown(grip, {key}));
    },
    drag:async (from, to, beforeDrop) => {
      const grips = () => document.querySelectorAll('.il-order-grip');
      const grip = grips()[from];
      assert.ok(grip.draggable);
      const transfer = {setData(_, value) { this.data = value; }};
      await act(async () => Simulate.dragStart(grip, {dataTransfer:transfer}));
      const row = () => grips()[to].closest('.il-col-entry, .mp-row');
      await act(async () => Simulate.dragOver(row(), {dataTransfer:transfer}));
      assert.equal(transfer.dropEffect, 'move');
      assert.equal(row().dataset.orderTarget, from < to ? 'after' : 'before');
      if (beforeDrop) await beforeDrop();
      await act(async () => Simulate.drop(row(), {dataTransfer:transfer}));
    },
  };
}

test('local creation includes the selected song and adding to an existing list preserves legacy tracks', async t => {
  const old = {id:'local-1', name:'旧歌单', tracks:[{id:'x', sourceId:'legacy', title:'旧歌'}, {title:'无编号'}]};
  const ui = await mount(t, {track:first, local:[old]});
  await ui.click('新建歌单');
  await ui.type('   ');
  assert.ok(ui.buttons('创建并加入')[0].disabled);
  await ui.type('  新歌单  ');
  await ui.click('创建并加入');
  assert.deepEqual(ui.calls[0], {action:'add', name:'新歌单', tracks:[first]});
  assert.ok(ui.buttons('已加入')[0].disabled);
  await ui.click('加入');
  assert.deepEqual(ui.calls[1], {
    action:'tracks', id:old.id, baseName:old.name, baseIds:['x', 'undefined'], tracks:[...old.tracks, first],
  });
  assert.equal(ui.buttons('已加入').length, 2);
  assert.equal(ui.syncs, 0);
});

test('local editing stages ordering, cancels removals and checks the original snapshot on changes', async t => {
  const list = {id:'local', name:'歌单', tracks:[first, second]};
  const ui = await mount(t, {local:[list]});
  await ui.click('编辑');
  await ui.click('重命名');
  await ui.type('新名字');
  await ui.click('保存');
  await ui.click('调整顺序');
  await ui.click('下移 甲');
  await ui.click('取消排序');
  await ui.click('移除');
  await ui.click('取消');
  await ui.click('调整顺序');
  await ui.click('上移 乙');
  assert.equal(ui.calls.length, 1);
  await ui.click('保存排序');
  await ui.click('移除');
  await ui.click('确认移除');
  await ui.click('删除歌单');
  assert.equal(ui.calls.length, 3);
  await ui.click('确认删除');
  const base = {id:'local', baseName:'新名字', baseIds:['1','2']};
  assert.deepEqual(ui.calls[0], {...base, action:'rename', baseName:'歌单', name:'新名字'});
  assert.deepEqual(ui.calls[1], {...base, action:'tracks', tracks:[second, first]});
  assert.deepEqual(ui.calls[2].baseIds, ['2','1']);
  assert.deepEqual(ui.calls[2].tracks.map(t => t.title), ['甲']);
  assert.deepEqual(ui.calls[3], {...base, baseIds:['1'], action:'remove'});
  assert.match(ui.text, /暂无本地歌单/);
});

test('another window changing the local track order invalidates an open removal confirmation', async t => {
  const list = {id:'local', name:'歌单', tracks:[first, second]};
  const ui = await mount(t, {local:[list]});
  await ui.click('编辑');
  await ui.click('移除');
  await ui.update({local:[{...list, tracks:[second, first]}]});
  assert.equal(ui.buttons('确认移除').length, 0);
  await ui.click('载入最新歌单');
  await ui.click('移除');
  await ui.click('确认移除');
  assert.deepEqual(ui.calls, [
    {action:'tracks', id:list.id, baseName:list.name, baseIds:['2', '1'], tracks:[first]},
  ]);
});

test('only the owner can edit a regular cloud list and only a confirmed subscription can be cancelled', async t => {
  const liked = {...mine, id:'811', specialType:5};
  const other = {...mine, id:'812', creatorId:'72', subscribed:true};
  const ui = await mount(t, {online:[mine, liked, other], account:{...account, stale:true}});
  await ui.click('云端歌单');
  assert.doesNotMatch(ui.text, /夜航|编辑|新建私密歌单/);
  await ui.update({account});
  await ui.click('云端歌单');
  assert.equal(ui.buttons('编辑').length, 1);
  assert.equal(ui.buttons('查看').length, 3);
  await ui.click('查看', 1);
  assert.deepEqual(ui.opened, [{kind:'playlist', id:liked.id, name:liked.name}]);
  await ui.click('取消收藏');
  await ui.click('取消');
  assert.equal(ui.calls.length, 0);
  await ui.click('取消收藏');
  await ui.click('确认取消收藏');
  assert.deepEqual(ui.calls, [{action:'subscribe', userId:71, id:other.id, liked:false}]);
  assert.equal(ui.syncs, 1);
});

test('cloud creation reports partial success and refreshes without repeating the create request', async t => {
  const ui = await mount(t, {track:first});
  ui.music.cloud = async change => {
    ui.calls.push(change);
    return {ok:true, id:'901',addFailed:true,reason:'网易云暂不可用'};
  };
  await ui.click('云端歌单');
  await ui.click('新建私密歌单');
  await ui.type('私密');
  await ui.click('创建并加入');
  assert.deepEqual(ui.calls, [
    {action:'create', userId:71, name:'私密',trackIds:['1']},
  ]);
  assert.match(ui.text, /歌单已创建，歌曲未加入。网易云暂不可用/);
  assert.equal(ui.buttons('创建并加入').length, 0);
  assert.equal(ui.syncs, 1);
});

test('adding a track writes only to a regular cloud playlist and remembers a successful add', async t => {
  const special = {...mine, id:'815', specialType:10};
  const liked = {...mine, id:'816', specialType:5};
  const other = {...mine, id:'817', creatorId:'88', subscribed:true};
  const ui = await mount(t, {track:first, online:[special, liked, other, mine]});
  await ui.click('云端歌单');
  assert.equal(ui.buttons('加入').length, 1);
  await ui.click('加入');
  assert.deepEqual(ui.calls, [{action:'add', id:mine.id, userId:71, trackIds:['1']}]);
  assert.ok(ui.buttons('已加入')[0].disabled);
  assert.equal(ui.syncs, 1);
});

test('cloud edits from a direct link preserve full order across pages and remove by song ID', async t => {
  const ui = await mount(t);
  const tracks = Array.from({length:225}, (_, i) => ({id:i + 1, title:'歌曲' + (i + 1)}));
  ui.music.neteasePlaylistDetail = async () => detail({...mine, trackCount:tracks.length}, tracks);
  await ui.update({initialId:mine.id});
  await ui.click('调整顺序');
  await ui.click('下移 歌曲40');
  await ui.click('移至…');
  await ui.type('225');
  await ui.click('移动');
  assert.match(ui.text, /225歌曲40/);
  await ui.click('保存排序');
  const baseIds = tracks.map(track => String(track.id));
  const trackIds = baseIds.slice();
  trackIds.push(...trackIds.splice(39, 1));
  await ui.click('移除');
  await ui.click('确认移除');
  await ui.click('重命名');
  await ui.type('今夜');
  await ui.click('保存');
  await ui.click('删除歌单');
  await ui.click('确认删除');
  const base = {id:mine.id, userId:71};
  assert.deepEqual(ui.calls, [
    {...base, action:'reorder', baseIds, trackIds},
    {...base, action:'remove', trackIds:['1']},
    {...base, action:'rename', baseName:mine.name, name:'今夜'},
    {...base, action:'delete', baseName:mine.name, baseIds},
  ]);
  assert.equal(ui.syncs, 4);
});

test('failed or incomplete reads never enable unsafe cloud ordering and foreign details stay read-only', async t => {
  const ui = await mount(t);
  ui.music.neteasePlaylistDetail = async () => detail({...mine, id:'wrong'});
  await ui.update({initialId:mine.id});
  assert.match(ui.text, /歌单读取失败/);
  ui.music.neteasePlaylistDetail = async () => detail({...mine, trackCount:2200, missingCount:2198});
  await ui.click('重试');
  assert.ok(ui.buttons('调整顺序')[0].disabled);
  assert.match(ui.text, /列表不完整/);
  await ui.click('云端歌单');
  ui.music.neteasePlaylistDetail = async () => detail({...mine, creatorId:102});
  await ui.click('编辑');
  assert.doesNotMatch(ui.text, /重命名|删除歌单|移除/);
  assert.equal(ui.calls.length, 0);
});

test('switching accounts drops pending reads and prevents a second cloud write after creation', async t => {
  const ui = await mount(t, {track:first});
  let finish;
  ui.music.neteasePlaylistDetail = () => new Promise(resolve => { finish = resolve; });
  await ui.click('云端歌单');
  await ui.click('编辑');
  assert.match(ui.text, /正在读取/);
  await ui.update({account:{loggedIn:false}});
  await act(async () => finish(detail()));
  assert.doesNotMatch(ui.text, /夜航|歌手|删除歌单/);
  await ui.update({account});
  ui.music.cloud = change => new Promise(resolve => { ui.calls.push(change); finish = resolve; });
  await ui.click('云端歌单');
  await ui.click('新建私密歌单');
  await ui.type('未完成');
  await ui.click('创建并加入');
  assert.match(ui.text, /正在保存/);
  await ui.update({account:{loggedIn:true, profile:{userId:72}}});
  await act(async () => finish({ok:true, id:'930'}));
  assert.equal(ui.calls.length, 1);
  assert.equal(ui.syncs, 0);
  assert.doesNotMatch(ui.text, /未完成|歌单已创建|正在保存/);
});

test('mixed batches deduplicate local additions, require confirmation and cannot enter the cloud', async t => {
  const list = {id:'local', name:'旅行', tracks:[first]};
  const ui = await mount(t, {tracks:[first, localSong, second, first], local:[list]});
  await ui.click('云端歌单');
  assert.match(ui.text, /只能加入本地歌单/);
  assert.equal(ui.buttons('新建私密歌单').length, 0);
  await ui.click('加入');
  assert.match(ui.text, /将 2 首歌加入本地歌单/);
  await ui.click('取消');
  assert.equal(ui.calls.length, 0);
  await ui.click('加入');
  await ui.click('确认加入');
  assert.deepEqual(ui.calls, [{
    action:'tracks', id:list.id, baseName:list.name, baseIds:['1'], tracks:[first, localSong, second],
  }]);
  assert.ok(ui.buttons('已加入')[0].disabled);
  assert.equal(ui.syncs, 0);
});

test('cloud batch addition sends distinct NetEase IDs in source order only after confirmation', async t => {
  const ui = await mount(t, {tracks:[second, first, second]});
  await ui.click('云端歌单');
  await ui.click('加入');
  assert.equal(ui.calls.length, 0);
  await ui.click('确认加入');
  assert.deepEqual(ui.calls, [{action:'add', id:mine.id, userId:71, trackIds:['2','1']}]);
  assert.equal(ui.syncs, 1);
  assert.equal(ui.buttons('已加入').length, 1);
});

test('song dragging is staged and the keyboard can reposition the same track before saving', async t => {
  const third = {id:'3', title:'丙'};
  const list = {id:'local', name:'歌单', tracks:[first, second, third]};
  const ui = await mount(t, {local:[list]});
  await ui.click('编辑');
  await ui.click('调整顺序');
  await ui.drag(0,2);
  await ui.moveKey(2, 'ArrowUp');
  assert.equal(ui.document.activeElement.getAttribute('aria-label'), '拖动排序 甲');
  assert.equal(ui.calls.length, 0);
  await ui.click('保存排序');
  assert.deepEqual(ui.calls, [{
    action:'tracks', id:list.id, baseName:list.name, baseIds:['1','2','3'], tracks:[second, first, third],
  }]);
});

test('local playlist dragging can be cancelled and cloud sorting skips all protected slots', async t => {
  const local = [1,2,3].map(i => ({id:'L'+i, name:'本地'+i, tracks:[]}));
  const liked = {...mine, id:'811', specialType:5};
  const other = {...mine, id:'812', creatorId:'72', subscribed:true};
  const ui = await mount(t, {local, online:[liked, mine, other, {...mine, id:'813', name:'白昼'}]});
  await ui.click('歌单排序');
  await ui.drag(0,2);
  await ui.click('取消排序');
  assert.equal(ui.calls.length, 0);
  await ui.click('歌单排序');
  await ui.drag(0,2);
  await ui.click('保存排序');
  await ui.click('云端歌单');
  await ui.click('歌单排序');
  assert.equal(ui.document.querySelectorAll('.il-order-grip').length, 2);
  await ui.moveKey(0, 'End');
  await ui.click('保存排序');
  assert.deepEqual(ui.calls, [
    {action:'orderLists', baseIds:['L1','L2','L3'], ids:['L2','L3','L1']},
    {action:'orderLists', userId:71, baseIds:['811','810','812','813'], ids:['811','813','812','810']},
  ]);
  assert.equal(ui.syncs, 1);
});

test('select all spans playlist pages and batch removal checks the full cloud order', async t => {
  const ui = await mount(t);
  const tracks = Array.from({length:42}, (_,i) => ({id:String(i+1), title:'曲目'+i}));
  ui.music.neteasePlaylistDetail = async () => detail({...mine, trackCount:tracks.length}, tracks);
  await ui.update({initialId:mine.id});
  await ui.click('多选');
  await ui.click('全选');
  await ui.click('下一页');
  await ui.check(0);
  assert.match(ui.text, /已选 41 \/ 42/);
  await ui.click('从歌单移除');
  await ui.click('取消');
  assert.equal(ui.calls.length, 0);
  await ui.click('从歌单移除');
  await ui.click('确认移除');
  const baseIds = tracks.map(t => t.id);
  assert.deepEqual(ui.calls, [{
    action:'remove', id:mine.id, userId:71, baseIds, trackIds:baseIds.filter(id => id !== '41'),
  }]);
  ui.music.neteasePlaylistDetail = async () => detail({...mine, trackCount:60, missingCount:18}, tracks);
  await ui.click('云端歌单');
  await ui.click('编辑');
  await ui.click('多选');
  await ui.click('全选');
  assert.equal(ui.buttons('从歌单移除').length, 0);
  await ui.click('加入队列');
  assert.deepEqual(ui.controls, [{action:'queueAppend', value:tracks}]);
});

test('batch removal preserves unselected local playlist entries', async t => {
  const list = {id:'local', name:'公路', tracks:[first, localSong, second]};
  const ui = await mount(t, {local:[list]});
  await ui.click('编辑');
  await ui.click('多选');
  await ui.check(2);
  await ui.check(0);
  await ui.click('从歌单移除');
  await ui.click('确认移除');
  assert.deepEqual(ui.calls, [{
    action:'tracks', id:list.id, baseName:list.name, baseIds:['1',localSong.id,'2'], tracks:[localSong],
  }]);
  assert.match(ui.text, /本地曲目/);
});

test('a queue drag and a confirmed multi-remove use slots even with duplicate songs', async t => {
  const ui = await mount(t, {initial:'queue'}, PlaybackLists);
  await ui.drag(0, 1);
  await ui.moveKey(1,'ArrowDown');
  await ui.click('多选');
  await ui.check(2);
  await ui.check(0);
  await ui.click('移出队列');
  assert.equal(ui.buttons('清空').length, 0);
  await ui.click('取消');
  assert.equal(ui.controls.length, 2);
  await ui.click('移出队列');
  await ui.click('确认移除');
  assert.deepEqual(ui.controls, [
    {action:'queueMove', value:{from:0,to:1}},
    {action:'queueMove', value:{from:1,to:2}},
    {action:'queueRemoveMany', value:[0,2]},
  ]);
});

test('the UI cancels both drag and removal if another window changes queue order', async t => {
  const ui = await mount(t, {initial:'queue'}, PlaybackLists);
  await ui.drag(0,1, () => ui.update({ctx:{...ui.ctx, queue:[second, first]}}));
  await ui.click('多选');
  await ui.click('全选');
  await ui.click('移出队列');
  assert.match(ui.text, /播放将停止/);
  await ui.update({ctx:{...ui.ctx, queue:[first, second]}});
  assert.equal(ui.buttons('确认移除').length, 0);
  assert.equal(ui.controls.length, 0);
});

test('catalogue selection appends in list order, opens a batch destination, and confirms index removal', async t => {
  const removed = [];
  const tracks = [localSong, first, second];
  const ui = await mount(t, {tracks, limit:2, onRemoveLocal:rows => removed.push(rows)}, catalogue.TrackList);
  await ui.click('本地歌手');
  await ui.click('本地专辑');
  assert.deepEqual(ui.opened, [{kind:'artist', id:'', name:'本地歌手'}, {kind:'album', id:'', name:'本地专辑'}]);
  await ui.click('多选');
  await ui.click('下一页');
  await ui.check(0);
  await ui.click('上一页');
  await ui.check(0);
  await ui.click('加入队列');
  assert.deepEqual(ui.controls, [{action:'queueAppend', value:[localSong, second]}]);
  await ui.click('多选');
  await ui.click('全选');
  await ui.click('加入歌单');
  assert.deepEqual(ui.opened.at(-1), {kind:'collections', tracks});
  await ui.click('多选');
  await ui.check(0);
  await ui.click('从本地音乐移除');
  assert.match(ui.text, /不会删除磁盘文件/);
  assert.equal(removed.length, 0);
  await ui.click('确认移除');
  assert.deepEqual(removed, [[localSong]]);
});

test('local playback displays the original format and keeps EQ and lyric controls active', async t => {
  const state = {isLocal:true};
  const ctx = {
    resolved:{ok:true, format:'FLAC', br:980},
    transport:{subscribe:() => () => {}, snapshot:() => state},
  };
  const ui = await mount(t, {ctx}, Sound);
  assert.match(ui.text, /本地原文件FLAC · 980 kbps/);
  assert.equal(ui.buttons('无损').length, 0);
  assert.ok(ui.document.querySelector('select[aria-label="均衡器预设"]'));
  assert.ok(ui.document.querySelector('input[aria-label="歌词时间偏移"]'));
});
