import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { load } from './music-renderer.mjs';
import { editLocalPlaylist } from '../electron/services/musicPlaylists.cjs';

const Collections = load('modules/music/Collections.jsx').default;
const account = {loggedIn:true, profile:{userId:71}};
const mine = {id:'810', name:'夜航', creatorId:'71', specialType:0, subscribed:false, trackCount:2};
const first = {id:1, title:'甲', artist:'歌手', sourceId:'netease-web'};
const second = {id:'2', title:'乙'};
const detail = (playlist = mine, tracks = [first, second]) => ({ok:true, playlist, tracks});

async function mount(t, initial = {}) {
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
  const calls = [], opened = [];
  let syncs = 0;
  const props = {
    account, online:[mine], local:[],
    onLocal:rows => render({local:rows}), onCloud:async () => { syncs++; },
    open:route => opened.push(route), ...initial,
  };
  const store = {getJsonList:() => props.local, saveJsonList:(_, rows) => rows};
  const music = {
    editPlaylist:async change => { calls.push(change); return editLocalPlaylist(store, change); },
    neteasePlaylistDetail:async () => detail(),
    cloud:async change => { calls.push(change); return {ok:true, id:'990'}; },
  };
  window.animeBox = {music};
  function render(changes) {
    Object.assign(props, changes);
    root.render(React.createElement(Collections, props));
  }
  const buttons = label => [...document.querySelectorAll('button')].filter(button =>
    (button.getAttribute('aria-label') || button.textContent) === label);
  await act(async () => render());
  return {
    music, calls, opened, buttons, document,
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
