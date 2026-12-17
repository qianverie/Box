import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import React, { act, createElement as el } from 'react';
import { createRoot } from 'react-dom/client';
import { load } from './music-renderer.mjs';
import * as library from '../src/modules/music/flow/library.mjs';
import * as browse from '../src/modules/music/flow/browse.mjs';
import * as lyrics from '../src/modules/music/lyrics.mjs';
import * as discovery from '../src/modules/music/discovery.mjs';
import { createTransport } from '../src/modules/music/transport.mjs';

const frame = load('core/ViewFrame.jsx');
const controller = load('modules/music/flow/controller.js', {
  './interlude.css?raw':'', './wash.webp':'', './aperture.png':'', './icons':{},
  '../../../../electron/scrollbars.css?raw':'',
  './controls.css?raw':'', './verses.css?raw':'', './view.css?raw':'',
  './view.html?raw':readFileSync(new URL('../src/modules/music/flow/view.html', import.meta.url),'utf8'),
  './controls.js':{createDeck:() => ({volume(){},reset(){}})},
  './meter.js':{createMeter:() => ({destroy(){}})},
  './verses.js':load('modules/music/flow/verses.js'),
  '../discovery.mjs':discovery, '../lyrics.mjs':lyrics, './library.mjs':library, './browse.mjs':browse,
});
const Flow = load('modules/music/flow/FlowPlayer.jsx', {
  '../../../core/useWorkspace':{useHandoff(){}}, './controller':controller,
});
const Music = load('components/MusicView.jsx', {
  '../core/ViewFrame.jsx':frame, '../modules/music/flow/FlowPlayer.jsx':Flow,
  '../modules/music/discovery.mjs':discovery, '../modules/music/lyrics.mjs':lyrics,
  '../modules/music/MusicCover.jsx':() => null, './CrossMediaBar.jsx':() => null,
}).default;

function mount(t) {
  const {window} = new JSDOM('<main><div id="root"></div></main>',{url:'https://fixture.invalid'});
  const {document} = window;
  const observers = new Set();
  const stubs = {
    window, document, MutationObserver:window.MutationObserver, AbortController:window.AbortController,
    devicePixelRatio:1, requestAnimationFrame:() => 1, cancelAnimationFrame(){},
    IS_REACT_ACT_ENVIRONMENT:true, matchMedia:()=>({matches:true}),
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
  let notify;
  window.animeBox = {music,windows:{onEvent:fn => {notify=fn; return () => {};}}};
  let views = {};
  const props = {
    transport:createTransport(), favorites:[], audioQueue:tracks.slice(0,3), audioIndex:0,
    playing:false, activeTrack:tracks[0], resolvedTrack:{ok:true,playUrl:'offline:track',lyric:'[00:00]甲\n[00:06]乙'},
    onPlayTrack(){},
  };
  props.transport.publish({id:'0',time:7,playing:false});
  return {
    requests, tracks, props, music, document, main:document.querySelector('main'),
    resetAccount:() => notify({type:'refresh-audio-access'}),
    get views(){return views;},
    async show(page) {
      await act(async () => root.render(page ? el(frame.default,{views,page,key:page},el(Music,{...props,subPage:page})) : null));
      for (const resize of [...observers]) resize();
      if (!page) views = structuredClone(views);
    },
    $:s => document.querySelector('[data-music-flow]').shadowRoot.querySelector(s),
  };
}

test('returning from another module restores lyrics, queue, selection and parent shelf', async t => {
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
