import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import React, { act, createElement as el } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { load } from './music-renderer.mjs';
import * as library from '../src/modules/music/flow/library.mjs';
import * as browse from '../src/modules/music/flow/browse.mjs';
import * as lyrics from '../src/modules/music/lyrics.mjs';
import * as discovery from '../src/modules/music/discovery.mjs';
import * as firstScreen from '../src/modules/music/firstScreen.mjs';
import * as spectrum from '../src/modules/music/spectrum.mjs';
import { createTransport } from '../src/modules/music/transport.mjs';
import * as memory from '../src/modules/music/playbackMemory.mjs';
import * as equalizer from '../src/modules/music/equalizer.mjs';

const frame = load('core/ViewFrame.jsx');
const controller = load('modules/music/flow/controller.js', {
  './interlude.css?raw':'', './wash.webp':'', './aperture.png':'', './icons':{},
  '../../../../electron/scrollbars.css?raw':'',
  './controls.css?raw':'', './verses.css?raw':'', './view.css?raw':'',
  './view.html?raw':readFileSync(new URL('../src/modules/music/flow/view.html', import.meta.url),'utf8'),
  './controls.js':{createDeck:() => ({volume(){},reset(){}})},
  './meter.js':load('modules/music/flow/meter.js', {'../spectrum.mjs':spectrum}),
  './verses.js':load('modules/music/flow/verses.js'),
  '../discovery.mjs':discovery, '../lyrics.mjs':lyrics, './library.mjs':library, './browse.mjs':browse,
});
const Flow = load('modules/music/flow/FlowPlayer.jsx', {
  '../../../core/useWorkspace':{useHandoff(){}}, './controller':controller,
});
const selection=load('modules/music/Selection.jsx',{'./flow/library.mjs':library});
const catalogue=load('modules/music/Catalogue.jsx',{
  './Selection.jsx':selection,
  '../../core/ViewFrame.jsx':frame, './flow/library.mjs':library, './MusicCover.jsx':()=>null,
});
const assets=load('modules/music/MusicAssets.jsx',{
  './HeartSync.jsx':()=>null,'./ListeningStats.jsx':()=>null,
  './Catalogue.jsx':catalogue, './firstScreen.mjs':firstScreen,'../../core/ViewFrame.jsx':frame,
});
const releaseFeed=load('modules/music/ReleaseFeed.jsx',{
  './Catalogue.jsx':catalogue,'./firstScreen.mjs':firstScreen,'./MusicCover.jsx':()=>null,
});
const comments=load('modules/music/Comments.jsx',{
  './Catalogue.jsx':catalogue,'./MusicCover.jsx':()=>null,
});
const desk=load('modules/music/MusicDesk.jsx',{
  './Comments.jsx':comments,'./ReleaseFeed.jsx':releaseFeed,
  './MusicAssets.jsx':assets,
  './flow/library.mjs':library,
  '../../components/Overlay.jsx':load('components/Overlay.jsx').default,
  './MusicCover.jsx':()=>null, './Collections.jsx':load('modules/music/Collections.jsx',{'./Selection.jsx':selection}).default,
  './ListeningTools.jsx':load('modules/music/ListeningTools.jsx',{
    './equalizer.mjs':equalizer, './playbackMemory.mjs':memory, './Catalogue.jsx':catalogue,
  }),
  './Catalogue.jsx':catalogue, './firstScreen.mjs':firstScreen,
});
const Music = load('components/MusicView.jsx', {
  '../modules/music/ReleaseFeed.jsx':releaseFeed,
  '../modules/music/MusicAssets.jsx':assets,
  '../modules/music/MusicDesk.jsx':desk, '../modules/music/Catalogue.jsx':catalogue,
  '../core/ViewFrame.jsx':frame, '../modules/music/flow/FlowPlayer.jsx':Flow,
  '../modules/music/firstScreen.mjs':firstScreen,
  '../modules/music/discovery.mjs':discovery, '../modules/music/lyrics.mjs':lyrics,
  '../modules/music/MusicCover.jsx':() => null, './CrossMediaBar.jsx':() => null,
}).default;
const {prepare} = load('modules/music/Entry.jsx', {
  '../../components/MusicView.jsx':Music, './firstScreen.mjs':firstScreen,
});

function mount(t, {strict = false, observe} = {}) {
  const {window} = new JSDOM('<main><div id="root"></div></main>',{url:'https://fixture.invalid'});
  const {document} = window;
  const observers = new Set();
  const motion = Object.assign(new window.EventTarget(), { matches:true });
  const stubs = {
    window, document, MutationObserver:window.MutationObserver, AbortController:window.AbortController,
    devicePixelRatio:1, requestAnimationFrame:() => 1, cancelAnimationFrame(){},
    IS_REACT_ACT_ENVIRONMENT:true, matchMedia:()=>motion,
    ResizeObserver:class {
      constructor(cb){this.cb = cb;}
      observe(){observers.add(this.cb);}
      disconnect(){observers.delete(this.cb);}
    },
  };
  const original = Object.getOwnPropertyDescriptors(globalThis);
  Object.assign(globalThis,stubs);
  window.HTMLCanvasElement.prototype.getContext = () => ({clearRect(){},setTransform(){}});
  window.Element.prototype.getAnimations = () => [];
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  window.HTMLDialogElement.prototype.close=function(){this.open=false;};
  Object.defineProperties(window.HTMLElement.prototype,{
    clientWidth:{get(){return 480;}}, clientHeight:{get(){return 720;}},
    scrollHeight:{get(){return this.querySelector('.il-track-row') ? 3000 : 720;}},
  });
  const root = createRoot(document.getElementById('root'));
  t.after(() => {
    act(() => root.unmount());
    window.close();
    for (const key of Object.keys(stubs)) {
      if (original[key]) Object.defineProperty(globalThis,key,original[key]);
      else delete globalThis[key];
    }
  });
  const lists = [{id:'1001',name:'第一张'},{id:'1002',name:'第二张'}];
  const tracks = Array.from({length:10},(_,i) => ({id:String(i),title:'测试曲目'+i,sourceId:'netease-web'}));
  const requests = [];
  const music = {
    playlistsList:async () => [], neteaseStatus:async () => ({loggedIn:true,profile:{userId:'private-user'}}),
    neteaseUserPlaylists:async () => lists, trackInfo:async () => null,
    neteasePlaylistDetail:async id => {
      requests.push(id);
      return {ok:true,playlist:lists.find(list => list.id === id),tracks};
    },
  };
  const events = new Set(), changes = new Set();
  const subscribe = listeners => fn => { listeners.add(fn); return () => listeners.delete(fn); };
  const notify = type => [...events].forEach(fn => fn({type}));
  const cache = {enabled:async () => true, onChanged:subscribe(changes)};
  window.animeBox = {music,windows:{onEvent:subscribe(events)},cache};
  let views = {};
  const props = {
    transport:createTransport(), favorites:[], audioQueue:tracks.slice(0,3), audioIndex:0,
    playing:false, activeTrack:tracks[0], resolvedTrack:{ok:true,playUrl:'offline:track',lyric:'[00:00]甲\n[00:06]乙'},
    onPlayTrack(){},
  };
  props.transport.publish({id:'0',time:7,playing:false});
  return {
    requests, tracks, props, music, document, motion, main:document.querySelector('main'),
    notify, cache, cacheChanged:change => [...changes].forEach(fn => fn(change)),
    resetAccount:() => notify('refresh-audio-access'),
    get views(){return views;},
    async show(page) {
      let tree = el(frame.default,{views,page,key:page},el(Music,{...props,subPage:page}));
      if (observe) tree = el(React.Profiler,{id:'music',onRender:() => observe(document)},tree);
      if (strict) tree = el(React.StrictMode,null,tree);
      await act(async () => root.render(page ? tree : null));
      for (const resize of [...observers]) resize();
      if (!page) views = structuredClone(views);
    },
    $:s => document.querySelector('[data-music-flow]').shadowRoot.querySelector(s),
  };
}

const tick = () => new Promise(resolve => setImmediate(resolve));
function callsTo(music) {
  const calls = {};
  for (const [key, read] of Object.entries(music)) {
    music[key] = (...args) => {
      calls[key] = (calls[key] || 0) + 1;
      return read(...args);
    };
  }
  return calls;
}

test('prepared playlists render on the first commit without duplicate requests in StrictMode', async t => {
  let first;
  const ui = mount(t,{strict:true,observe:document => first ??= document.body.textContent});
  ui.music.playlistsList = async () => [{id:'L', name:'离线歌单', tracks:[]}];
  ui.music.resolveTrack = () => { throw Error('unexpected audio'); };
  const calls = callsTo(ui.music);
  prepare({page:'library'});
  prepare({page:'library'});
  await tick();
  assert.deepEqual(calls,{playlistsList:1,neteaseStatus:1,neteaseUserPlaylists:1});
  await ui.show('library');
  assert.match(first,/离线歌单/);
  assert.match(first,/第二张/);
  assert.deepEqual(calls,{playlistsList:1,neteaseStatus:1,neteaseUserPlaylists:1});
  assert.equal(firstScreen.peekMusicPage('library'),undefined);
  const refresh = [...ui.document.querySelectorAll('button')].find(el => el.textContent.includes('刷新同步'));
  await act(async () => refresh.click());
  assert.equal(calls.neteaseStatus,2);
  assert.equal(calls.neteaseUserPlaylists,2);
  await ui.show(null);
  assert.doesNotMatch(JSON.stringify(ui.views), /private-user|离线歌单|第二张/);
  await ui.show('library');
  assert.equal(calls.playlistsList,2);
  assert.equal(calls.neteaseStatus,3);
});

test('entering flow shares in-flight status and ignores the old user after a cross-window change', async t => {
  const ui = mount(t);
  let user = '甲', release;
  ui.music.neteaseStatus = async () => ({loggedIn:true, profile:{userId:user,nickname:user}});
  ui.music.neteaseUserPlaylists = () => user === '甲'
    ? new Promise(resolve => { release = resolve; }) : Promise.resolve([{id:'2',name:'乙的歌单'}]);
  const calls = callsTo(ui.music);
  prepare({page:'flow'});
  await tick();
  assert.equal(ui.requests.length,0);
  await ui.show('flow');
  assert.equal(calls.neteaseUserPlaylists,1);
  user = '乙';
  await act(async () => { ui.notify('netease-changed'); ui.resetAccount(); });
  await act(async () => release([{id:'1',name:'甲的歌单'}]));
  assert.equal(calls.neteaseStatus,2);
  assert.equal(calls.neteaseUserPlaylists,2);
  assert.match(ui.$('#account').title,/乙/);
  assert.match(ui.$('#rows').textContent,/乙的歌单/);
  assert.doesNotMatch(ui.$('#rows').textContent,/甲的歌单/);
});

test('a prepared empty queue cues its first playlist once, only after mounting flow', async t => {
  const ui = mount(t,{strict:true});
  Object.assign(ui.props,{audioQueue:[],activeTrack:null,resolvedTrack:null});
  const calls = callsTo(ui.music);
  prepare({page:'flow'});
  await tick();
  assert.deepEqual(ui.requests,[]);
  await ui.show('flow');
  assert.deepEqual(ui.requests,['1001']);
  assert.equal(calls.playlistsList,1);
  assert.equal(calls.neteaseStatus,1);
  assert.equal(calls.neteaseUserPlaylists,1);
});

test('abandoned status cannot request playlists after logout or music cache invalidation', async t => {
  const ui = mount(t);
  for (const invalidate of [
    ui.resetAccount, () => ui.notify('netease-changed'), () => ui.notify('playlists-changed'),
    () => ui.cacheChanged({cleared:['music']}), () => ui.cacheChanged({updated:'music',enabled:false}),
  ]) {
    let release, cloud = 0;
    ui.music.neteaseStatus = () => new Promise(resolve => { release = resolve; });
    ui.music.neteaseUserPlaylists = async () => { cloud++; return []; };
    prepare({page:'flow'});
    await tick();
    invalidate();
    release({loggedIn:true,profile:{userId:'old'}});
    await tick();
    assert.equal(cloud,0);
    assert.equal(firstScreen.peekMusicPage('flow'),undefined);
  }
});

test('no account prefetch for downloads, search or disabled caches, guest opens normally', async t => {
  const ui = mount(t);
  ui.music.neteaseStatus = async () => ({loggedIn:false});
  const calls = callsTo(ui.music);
  prepare({page:'downloads'});
  prepare({page:'search'});
  await tick();
  ui.cache.enabled = async () => false;
  prepare({page:'flow'});
  await tick();
  assert.deepEqual(calls,{});
  await ui.show('flow');
  assert.deepEqual(calls,{playlistsList:1,neteaseStatus:1});
});

test('opening before the cache policy reply starts only the normal reads', async t => {
  const ui = mount(t,{strict:true});
  let release;
  ui.cache.enabled = () => new Promise(resolve => { release = resolve; });
  const calls = callsTo(ui.music);
  prepare({page:'library'});
  await ui.show('library');
  await act(async () => release(true));
  assert.deepEqual(calls,{playlistsList:1,neteaseStatus:1,neteaseUserPlaylists:1});
});

test('discover preloads only for the requested page and refresh remains explicit', async t => {
  let first;
  const ui = mount(t,{strict:true,observe:document => first ??= document.body.textContent});
  const flags = [];
  ui.music.discover = async ({force}) => {
    flags.push(force);
    return {dailyStatus:'ready',account:{userId:'private-user'},sections:[
      {key:'daily',title:'网易云每日推荐',items:[{id:'1',title:'每日曲目',sourceId:'netease-web'}]},
    ]};
  };
  prepare({page:'discover'});
  await tick();
  await ui.show('discover');
  assert.match(first,/每日曲目/);
  assert.deepEqual(flags,[false]);
  await act(async () => ui.document.querySelector('[title="刷新网易云推荐"]').click());
  assert.deepEqual(flags,[false,true]);
});

test('a retained dial keeps selection and follows background playback without hidden subscriptions', async t => {
  const ui = mount(t, {strict:true});
  const {$,props} = ui;
  Object.defineProperty(ui.document,'hidden',{value:false});
  function subscriptions(port,method) {
    let count = 0;
    const subscribe = port[method];
    port[method] = fn => {
      const remove = subscribe(fn);
      count++;
      return () => { count--; remove(); };
    };
    return () => count;
  }
  const timers = subscriptions(props.transport,'subscribe');
  const meters = subscriptions(props.transport.spectrum,'watch');
  await ui.show('flow');
  await act(async () => $('.item[data-id="1"]').click());
  $('#trackFind').click();
  $('#query').value = '#8';
  $('#query').dispatchEvent(new window.Event('input'));
  $('#query').dispatchEvent(new window.KeyboardEvent('keydown',{key:'Enter'}));
  const app = $('#app'), row = $('.item[data-lit]');
  assert.ok(row);
  ui.motion.matches = false;
  ui.motion.dispatchEvent(new window.Event('change'));
  assert.deepEqual([timers(),meters()],[1,1]);
  props.active = false;
  await ui.show('flow');
  assert.deepEqual([timers(),meters()],[0,0]);
  const event = new window.KeyboardEvent('keydown',{key:'ArrowDown',cancelable:true});
  window.dispatchEvent(event);
  assert.equal(event.defaultPrevented,false);
  props.transport.publish({id:'0',time:26,duration:90,playing:true});
  assert.equal($('#elapsed').textContent,'0:07');
  props.active = true;
  await ui.show('flow');
  assert.equal($('#app'),app);
  assert.equal($('.item[data-lit]'),row);
  assert.equal($('#elapsed').textContent,'0:26');
  assert.equal($('#toggle').getAttribute('aria-label'),'暂停');
  assert.equal($('#trackFind').textContent,'8 / 10');
  assert.deepEqual([timers(),meters()],[1,1]);
  props.active = false;
  await ui.show('flow');
  props.audioIndex = 1;
  await ui.show('flow');
  props.transport.publish({id:'1',time:13,playing:false});
  assert.equal($('#song strong').textContent,'测试曲目0');
  props.active = true;
  props.startFocused = true;
  await ui.show('flow');
  assert.equal($('#song strong').textContent,'测试曲目1');
  assert.equal($('#elapsed').textContent,'0:13');
  assert.equal($('#listenBack').hidden,false);
  $('#listenBack').click();
  assert.equal($('#trackFind').textContent,'8 / 10');
  assert.deepEqual(ui.requests,['1002']);
  await ui.show(null);
  assert.deepEqual([timers(),meters()],[0,0]);
});

test('batch artwork updates the visible queue without resetting the dial to the playing song',async t=>{
  const ui=mount(t);
  ui.props.audioQueue=ui.tracks;
  await ui.show('flow');
  ui.$('#queue').click();
  ui.$('#trackFind').click();
  ui.$('#query').value='#8';
  ui.$('#query').dispatchEvent(new window.Event('input'));
  ui.$('#query').dispatchEvent(new window.KeyboardEvent('keydown',{key:'Enter'}));
  const row=ui.$('.item[data-id="7"] img');
  assert.ok(row.src.startsWith('data:'));
  ui.props.audioQueue=ui.tracks.map(t=>({...t,cover:'https://p3.music.126.net/abcd==/'+t.id+'.jpg'}));
  await ui.show('flow');
  assert.equal(ui.$('.item[data-id="7"] img'),row);
  assert.equal(ui.$('#trackFind').textContent,'8 / 10');
  assert.match(row.src,/abcd==\/7\.jpg/);
});

test('clearing an active queue restores its parent playlist without starting it',async t=>{
  const ui=mount(t);
  ui.props.onPlayTrack=()=>assert.fail('clearing the queue should not play a song');
  await ui.show('flow');
  await act(async()=>ui.$('.item[data-id="1"]').click());
  ui.$('#queue').click();
  assert.equal(ui.$('#path span').textContent,'播放队列');
  ui.props.audioQueue=[];
  ui.props.activeTrack=null;
  ui.props.resolvedTrack=null;
  await ui.show('flow');
  assert.equal(ui.$('#path span').textContent,'第二张');
  assert.equal(ui.$('#trackFind').textContent,'1 / 10');
});

test('a parked lyric page leaves Escape to the reader and resumes at the latest cue', async t => {
  const ui = mount(t);
  const {$,props} = ui;
  await ui.show('flow');
  $('#lyricButton').click();
  const line = $('#lyricStrip [data-line="0"]');
  assert.ok(line);
  props.active = false;
  await ui.show('flow');
  const event = new window.KeyboardEvent('keydown',{key:'Escape',cancelable:true});
  window.dispatchEvent(event);
  assert.equal(event.defaultPrevented,false);
  props.transport.publish({id:'0',time:3,duration:90,playing:true});
  props.active = true;
  await ui.show('flow');
  assert.equal($('#lyricButton').getAttribute('aria-pressed'),'true');
  assert.equal($('#lyricStrip [data-line="0"]'),line);
  assert.equal($('#lyricNeedle').style.getPropertyValue('--read'),'0.5');
});

test('hiding flow closes its login portal and stops the QR session', async t => {
  const ui = mount(t);
  const cancelled = [];
  ui.music.neteaseStatus = async () => ({loggedIn:false});
  ui.music.neteaseQrCreate = async () => ({unikey:'test'});
  ui.music.neteaseQrCancel = async key => cancelled.push(key);
  await ui.show('flow');
  act(() => ui.$('#account').click());
  await act(async () => [...ui.document.querySelectorAll('.anim-modal button')].find(b => b.textContent.includes('内置扫码')).click());
  ui.props.active = false;
  await ui.show('flow');
  assert.deepEqual(cancelled,['test']);
  assert.equal(ui.document.querySelector('.anim-modal'),null);
  ui.props.active = true;
  await ui.show('flow');
  assert.equal(ui.document.querySelector('.anim-modal'),null);
});

test('Play All skips missing files and stale unverified sources, leaving only playable rows',async t=>{
  const ui=mount(t);
  const rows=[{id:'gone',title:'已移除',unavailable:true},{id:'legacy',requiresSearch:true},ui.tracks[2]];
  const div=ui.document.createElement('div');
  const stage=createRoot(div);
  const calls=[];
  const draw=items=>act(()=>stage.render(el(catalogue.StartList,{ctx:{play:(...args)=>calls.push(args)},tracks:items})));
  draw(rows);
  act(()=>div.querySelector('button').click());
  assert.deepEqual(calls,[[rows[2],[rows[2]],0]]);
  draw(rows.slice(0,2));
  assert.equal(div.querySelector('button').disabled,true);
  act(()=>stage.unmount());
});

test('an account change invalidates a pending saved album page',async t=>{
  const ui=mount(t);
  let release;
  ui.music.saved=({kind,userId})=>{
    assert.equal(kind,'album');
    assert.equal(userId,'private-user');
    return new Promise(done=>{release=done});
  };
  await ui.show('library');
  await act(async()=>[...ui.main.querySelectorAll('.mp-tabs button')].find(b=>b.textContent==='收藏专辑').click());
  assert.equal(typeof release,'function');
  act(()=>ui.resetAccount());
  await act(async()=>release({items:[{id:'15',name:'不可见'}],total:1,more:false}));
  assert.doesNotMatch(ui.main.textContent,/不可见/);
  assert.match(ui.main.textContent,/登录网易云音乐/);
});

test('local songs offer playback and local management but no cloud actions or requests',async t=>{
  const ui=mount(t);
  const song={id:'local-'+'7'.repeat(64),title:'测试音轨',artist:'演唱者',provider:'local',sourceId:'local'};
  ui.props.audioQueue=[song];
  ui.props.activeTrack=song;
  ui.music.trackInfo=()=>assert.fail('no NetEase metadata lookup for local tracks');
  ui.music.cloud=()=>assert.fail('no cloud actions for local tracks');
  await ui.show('flow');
  await act(async()=>ui.$('#trackMore').click());
  assert.match(ui.main.textContent,/本地音乐/);
  assert.doesNotMatch(ui.main.textContent,/网易云|收录歌单|心动模式/);
});

test('comments use real per-sort cursors, restore parent replies and never interrupt the queue',async t=>{
  const ui=mount(t);
  const calls=[];
  const title='首条内容 <img onerror=bad>';
  ui.props.audioIndex=1;
  ui.props.onPlayTrack=()=>assert.fail('browsing comments started playback');
  ui.music.cloud=async()=>({ok:true,ids:[]});
  let late;
  ui.music.comments=async params=>{
    calls.push(params);
    if(params.sort==='new')return new Promise(resolve=>{late=resolve});
    return {
      items:[{id:'10',nickname:'甲',content:params.parentId?'子回复':params.offset?'第二页':title,replies:1}],
      total:2,more:!params.offset,cursor:'normalHot#1',
    };
  };
  const hit=async node=>act(async()=>node.click());
  const here='.mp-body:not([hidden]) ';
  const node=s=>ui.document.querySelector(here+s);
  await ui.show('flow');
  await hit(ui.$('#trackMore'));
  await hit([...ui.document.querySelectorAll('.mp-menu button')].find(b=>b.textContent==='评论'));
  assert.equal(node('.il-comment p').textContent,title);
  assert.equal(node('.il-comment p img'),null);
  await hit(node('.il-comment footer button'));
  assert.equal(node('.il-comment:last-child p:not(.il-comment-parent p)').textContent,'子回复');
  assert.equal(calls.at(-1).parentId,'10');
  await hit(ui.document.querySelector('[aria-label="返回上一级"]'));
  await hit(node('[aria-label=下一页]'));
  assert.equal(calls.at(-1).cursor,'normalHot#1');
  assert.equal(calls.at(-1).offset,1);
  assert.equal(node('.il-comment p').textContent,'第二页');
  await hit(node('.mp-tabs button:last-child'));
  await hit(node('.mp-tabs button:first-child'));
  await act(async()=>late({items:[],total:0}));
  assert.equal(node('.il-comment p').textContent,title);
  assert.equal(calls[0].id,'1');
});

test('release tracking never uploads a favorite without a selection and dismisses stale account data',async t=>{
  const ui=mount(t);
  const requests=[];
  const feed={items:[],unread:0,keywords:[],pending:0};
  ui.props.favorites=[{mediaType:'video',category:'anime',title:'番剧甲'},{mediaType:'novel',title:'小说乙'}];
  ui.music.updates=async data=>{
    requests.push(data);
    if(data.action==='follow') feed.keywords=[data.keyword];
    return {...feed};
  };
  ui.music.discover=async()=>({sections:[],charts:[],playlists:[]});
  await ui.show('discover');
  await act(async()=>ui.document.querySelector('.il-release-entry').click());
  await act(async()=>ui.document.querySelector('.il-releases [aria-pressed=false]').click());
  assert.doesNotMatch(JSON.stringify(requests),/番剧甲|小说乙/);
  const option=ui.document.querySelector('.il-release-keywords button');
  assert.equal(option.textContent,'番剧甲');
  await act(async()=>option.click());
  assert.equal(requests.at(-2).keyword,'番剧甲');
  assert.equal(requests.at(-1).action,'refresh');
  act(()=>ui.resetAccount());
  assert.equal(ui.document.querySelector('.il-releases'),null);
});

test('locked login is retained until explicit confirmation and does not initiate a QR request',async t=>{
  const ui=mount(t);
  let cleared=0;
  ui.music.neteaseStatus=async()=>({loggedIn:false,profile:null,credentialMode:'locked',credentialWarning:'原文件已保留'});
  ui.music.neteaseLogout=async()=>{cleared++;return {ok:true}};
  const button=label=>[...ui.document.querySelectorAll('button')].find(b=>b.textContent===label);
  await ui.show('flow');
  await act(async()=>button('管理登录').click());
  assert.equal(button('内置扫码'),undefined);
  await act(async()=>button('清除旧登录').click());
  assert.equal(cleared,0);
  await act(async()=>button('保留并关闭').click());
  await act(async()=>button('管理登录').click());
  await act(async()=>button('清除旧登录').click());
  await act(async()=>button('确认清除本机登录').click());
  assert.equal(cleared,1);
  assert.ok(button('内置扫码'));
  assert.equal(ui.document.querySelector('.il-session-warning'),null);
});

test('a cancelled login draft does not survive in a retained music page', async t => {
  const ui = mount(t);
  ui.music.neteaseStatus = async () => ({loggedIn:false});
  await ui.show('flow');
  const open = () => act(() => ui.$('#account').click());
  open();
  act(() => [...ui.document.querySelectorAll('.anim-modal button')].find(b => b.textContent.includes('Cookie')).click());
  const box = () => ui.document.querySelector('.anim-modal textarea');
  act(() => Simulate.change(box(),{target:{value:'fixture-only'}}));
  assert.equal(box().value,'fixture-only');
  act(() => ui.document.querySelector('.anim-backdrop').click());
  ui.props.active = false;
  await ui.show('flow');
  ui.props.active = true;
  await ui.show('flow');
  open();
  assert.equal(box().value,'');
});

test('links distinguish namesakes and a late artist response cannot replace the next panel',async t=>{
  const ui=mount(t);
  Object.assign(ui.tracks[0],{id:'700',artist:'同名 / 同名',artists:[{id:'6',name:'同名'},{id:'7',name:'同名'}],
    album:'原声带',albumId:'805'});
  const calls=[];
  let finish;
  ui.music.artistDetail=async id=>{
    calls.push(id);
    return new Promise(resolve=>{finish=resolve;});
  };
  ui.music.albumDetail=async id=>{calls.push(id);return {album:{name:'原声带',id},tracks:ui.tracks}};
  ui.props.onPlayTrack=()=>assert.fail('metadata link started playback');
  await ui.show('flow');
  const press=async node=>act(async()=>node.click());
  await press(ui.$('#song .byline:nth-of-type(2)'));
  await press(ui.document.querySelector('[aria-label="关闭音乐面板"]'));
  await press(ui.$('#song .album'));
  await act(async()=>finish({artist:{id:'7',name:'迟到的歌手'},tracks:[]}));
  assert.deepEqual(calls,['7','805']);
  assert.equal(ui.document.querySelector('.mp-lead h2').textContent,'原声带');
  act(()=>ui.resetAccount());
  assert.equal(ui.document.querySelector('dialog'),null);
});

test('album fallback offers candidates and never maps a third-party numeric ID to a cloud song',async t=>{
  const ui=mount(t);
  Object.assign(ui.tracks[0],{id:'655',provider:'joox',sourceId:'gd-joox',artist:'歌手',album:'同名'});
  ui.music.cloud=()=>assert.fail('wrong account mutation');
  ui.music.trackInfo=()=>assert.fail('wrong lookup');
  ui.music.catalog=async ({query,kind})=>({items:[{id:'10',name:kind+query}]});
  await ui.show('flow');
  await act(async()=>ui.$('#trackMore').click());
  assert.match(ui.main.textContent,/重新搜歌/);
  assert.equal(ui.main.querySelector('.mp-menu'),null);
  await act(async()=>ui.main.querySelector('.mp-body > .mp-credits .mp-link').click());
  assert.equal(ui.main.querySelector('.mp-cards strong').textContent,'album同名');
});

test('artist search paging survives a page handoff, and an edited list rebinds the selected song',async t=>{
  const ui=mount(t);
  ui.props.searchQuery='样本';
  ui.props.searchResults=[{sourceId:'netease-web',items:ui.tracks}];
  ui.music.catalog=async ({kind,offset})=>({items:[{id:'8',name:kind+offset}],more:!offset});
  await ui.show('search');
  await act(async()=>ui.main.querySelectorAll('.mp-tabs button')[1].click());
  await act(async()=>ui.main.querySelector('.mp-pager [aria-label="下一页"]').click());
  await ui.show(null);
  await ui.show('search');
  assert.equal(ui.main.querySelector('.mp-cards strong').textContent,'artist20');
  await ui.show('flow');
  await act(async()=>ui.$('.item[data-id="1"]').click());
  ui.tracks.unshift({id:'13',title:'新第一首'});
  ui.music.neteaseUserPlaylists=async()=>[{id:'1002',name:'新歌单名'}];
  await act(async()=>ui.notify('music-cloud-changed'));
  assert.equal(ui.$('#path span').textContent,'新歌单名');
  assert.equal(ui.$('#trackFind').textContent,'2 / 11');
  ui.music.neteaseUserPlaylists=async()=>[];
  await act(async()=>ui.notify('music-cloud-changed'));
  assert.equal(ui.$('#app').dataset.mode,'shelf');
});

test('transferring a window restores lyrics, queue, selection and parent shelf by ID', async t => {
  const ui = mount(t);
  const {$} = ui;
  await ui.show('flow');
  await act(async () => $('.item[data-id="1"]').click());
  assert.equal($('#path span').textContent,'第二张');
  $('#trackFind').click();
  const input = $('#query');
  input.value = '#8';
  input.dispatchEvent(new window.Event('input'));
  input.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Enter'}));
  assert.equal($('#trackFind').textContent,'8 / 10');
  $('#queue').click();
  $('#lyricButton').click();
  await ui.show(null);
  assert.doesNotMatch(JSON.stringify(ui.views), /private-user|offline:|测试曲目|#8|第二张/);
  ui.tracks.unshift({id:'new',title:'新增'});
  await ui.show('flow');
  assert.deepEqual(ui.requests,['1002','1002']);
  assert.equal($('#lyricButton').getAttribute('aria-pressed'),'true');
  assert.equal($('#listenBack span').textContent,'返回队列');
  $('#listenBack').click();
  $('#path').click();
  assert.equal($('#path span').textContent,'第二张');
  assert.equal($('#trackFind').textContent,'9 / 11');
  $('#path').click();
  assert.equal($('#app').dataset.mode,'shelf');
  assert.equal($('.item[data-lit]').dataset.id,'1');
});

test('a late cloud playlist cannot take over after the user selects another tab', async t => {
  const ui = mount(t);
  const {$} = ui;
  await ui.show('flow');
  await act(async () => $('.item[data-id="1"]').click());
  await ui.show(null);
  let finish;
  ui.music.neteasePlaylistDetail = () => new Promise(resolve => {finish = resolve;});
  await ui.show('flow');
  $('[data-tab="2"]').click();
  await act(async () => finish({ok:true,tracks:ui.tracks}));
  assert.equal($('#app').dataset.mode,'shelf');
  assert.equal($('[data-tab][aria-current]').dataset.tab,'2');
});

test('locating the current track preserves a way back even from a private in-list search', async t => {
  const ui = mount(t);
  const {$} = ui;
  await ui.show('flow');
  await act(async () => $('.item[data-id="1"]').click());
  $('#trackFind').click();
  $('#query').value = 'private-query';
  $('#song').click();
  await ui.show(null);
  assert.doesNotMatch(JSON.stringify(ui.views), /private-query/);
  ui.props.startFocused = true;
  await ui.show('flow');
  assert.equal($('#listenBack span').textContent,'返回队列');
  $('#listenBack').click();
  $('#path').click();
  assert.equal($('#path span').textContent,'第二张');
});

test('library detail reopens by ID and back restores the originating card and scroll offset', async t => {
  const ui = mount(t);
  const {document,main} = ui;
  await ui.show('library');
  await act(async () => document.querySelector('[aria-controls="cloud-lists"]').click());
  main.scrollTop = 278;
  await act(async () => document.querySelector('[data-playlist="1002"]').click());
  assert.equal(main.scrollTop,0);
  main.scrollTop = 512;
  act(() => document.querySelector('[aria-label="播放 测试曲目5"]').click());
  await ui.show(null);
  assert.doesNotMatch(JSON.stringify(ui.views), /private-user|offline:|测试曲目|第二张/);
  await ui.show('library');
  assert.equal(document.querySelector('h1').textContent,'第二张');
  assert.equal(main.scrollTop,512);
  assert.equal(document.activeElement.getAttribute('aria-label'),'播放 测试曲目5');
  act(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '返回').click());
  assert.equal(main.scrollTop,278);
  assert.equal(document.activeElement.dataset.playlist,'1002');
  assert.equal(ui.views.library.playlist,null);
});

test('an account change clears active views and invalidates a pending detail response', async t => {
  const ui = mount(t);
  await ui.show('flow');
  await act(async () => ui.$('.item[data-id="1"]').click());
  act(() => ui.resetAccount());
  assert.equal(ui.$('#app').dataset.mode,'shelf');
  await ui.show('library');
  act(() => ui.document.querySelector('[aria-controls="cloud-lists"]').click());
  let finish;
  ui.music.neteasePlaylistDetail = () => new Promise(resolve => {finish = resolve;});
  act(() => ui.document.querySelector('[data-playlist="1002"]').click());
  act(() => ui.resetAccount());
  await act(async () => finish({ok:true,playlist:{id:'1002',name:'第二张'},tracks:ui.tracks}));
  assert.equal(ui.views.library.playlist,null);
  assert.equal(ui.document.querySelector('h1').textContent,'歌单管理');
});
