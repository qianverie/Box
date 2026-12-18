import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './music-renderer.mjs';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import * as memory from '../src/modules/music/playbackMemory.mjs';
import * as lyrics from '../src/modules/music/lyrics.mjs';
import * as transport from '../src/modules/music/transport.mjs';
import * as latest from '../src/core/resolveLatest.mjs';

// Exercise the real hooks and <audio> handlers without opening Electron or contacting a provider.
const {useAudioQueue} = load('core/useAudioQueue.js', {
  '../modules/music/playbackMemory.mjs':memory, './resolveLatest.mjs':latest,
});
const Bar = load('components/GlobalAudioBar.jsx', {
  '../modules/music/playbackMemory.mjs':memory, '../modules/music/lyrics.mjs':lyrics,
  '../modules/music/CompactPlayer':() => null,
}).default;
const songs = ['A','B','C','D'].map(id => ({id,title:id,sourceId:'netease-web'}));
const stream = song => ({ok:true,playUrl:'offline:' + song.id});

function mount(t) {
  const dom = new JSDOM('<div id="root"></div>',{url:'https://fixture.invalid'});
  const {window} = dom;
  const {document,localStorage} = window;
  Object.assign(globalThis,{window,document,localStorage,IS_REACT_ACT_ENVIRONMENT:true});
  const root = createRoot(document.getElementById('root'));
  t.after(() => {
    act(() => root.unmount());
    window.close();
    for (const key of ['window','document','localStorage','IS_REACT_ACT_ENVIRONMENT']) delete globalThis[key];
  });
  const plays = [];
  let owner, receive, tray, hide;
  const emit = (el,type) => el.dispatchEvent(new window.Event(type));
  Object.defineProperties(window.HTMLMediaElement.prototype,{
    paused:{get(){return !this.active;}},
    duration:{get(){return 200;}},
    readyState:{get(){return this.active ? 4 : 0;}},
    play:{value(){
      this.active = true;
      plays.push([this.getAttribute('src'),this.currentTime]);
      emit(this,'play');
      return Promise.resolve();
    }},
    pause:{value(){
      if (!this.active) return;
      this.active = false;
      emit(this,'pause');
    }},
    load:{value(){this.currentTime = 0;}},
  });
  const {usePlaybackBridge} = load('core/usePlaybackBridge.js',{
    '../modules/music/transport.mjs':transport,
    './useWorkspace':{useWindowEvent(cb){receive = cb;}},
  });
  window.animeBox = {
    music:{resolveTrack:stream},
    appEvents:{onAudioAction(cb){tray = cb;},onBossHide(cb){hide = cb;}},
  };
  function Owner() {
    owner = usePlaybackBridge(null,false,useAudioQueue(false,true,true));
    return React.createElement(Bar,{
      hideControls:true, isMusicDomain:false, transport:owner.transport,
      queue:owner.audioQueue, currentIndex:owner.audioIndex, resolvedTrack:owner.resolvedTrack,
      onResume:owner.resumeTrack, onPlaybackFailure:owner.failPlayback,
      onPrev:mode => owner.stepAudioQueue(-1,mode), onNext:mode => owner.stepAudioQueue(1,mode),
      externalPauseSignal:owner.audioPauseSignal, onPlayingChange:owner.setPlaying,
    });
  }
  memory.saveControls('shuffle',0.5,false);
  act(() => root.render(React.createElement(Owner)));
  const audio = () => document.querySelector('audio');
  return {
    audio, plays, music:window.animeBox.music,
    get player(){return owner;},
    get current(){return owner.audioQueue[owner.audioIndex]?.id;},
    emit:type => emit(audio(),type),
    receive:(type,data) => receive({type,data}),
    tray:action => tray(action),
    hide:() => hide(),
  };
}

test('late artwork preserves playback ownership, playhead, history and replacement queues',async t=>{
  const box=mount(t);
  let finish,art;
  const tracks=[{id:'1',title:'甲'},{id:'2',title:'乙'}];
  const cover='https://p3.music.126.net/aaa==/123.jpg';
  box.music.trackCovers=()=>new Promise(done=>{art=done});
  box.music.resolveTrack=()=>new Promise(done=>{finish=done});
  await act(async()=>{void box.player.playMusicTrack(tracks[0],tracks,0,17)});
  await act(async()=>art([{id:'2',cover},{id:'1',cover}]));
  assert.deepEqual(box.player.audioQueue.map(row=>row.cover),[cover,cover]);
  assert.equal(box.player.audioIndex,0);
  await act(async()=>finish(stream(tracks[0])));
  act(()=>{box.emit('loadedmetadata');box.emit('playing')});
  assert.equal(box.audio().currentTime,17);
  assert.equal(memory.loadRecent()[0].coverRef,'p3.music.126.net/aaa==/123.jpg');
  const old=art;
  await act(async()=>{void box.player.playMusicTrack(tracks[1])});
  assert.notEqual(art,old);
  act(()=>box.player.transport.dispatch('queueClear'));
  await act(async()=>art([{id:'2',cover}]));
  assert.deepEqual(box.player.audioQueue,[]);
});

test('a missing cover never holds up known artwork or loses the late result',async t=>{
  const box=mount(t);
  let release;
  const known='p3.music.126.net/abcd==/211.jpg';
  const rows=[{id:'211',title:'甲',coverRef:known},{id:'212',title:'乙'}];
  const calls=[];
  box.music.trackCovers=entries=>{
    calls.push(entries.map(e=>e.id));
    if (entries[0].coverRef) return [{id:'211',cover:'https://'+known}];
    return new Promise(done=>{release=done});
  };
  await act(async()=>box.player.playMusicTrack(rows[0],rows,0));
  assert.equal(box.player.audioQueue[0].cover,'https://'+known);
  assert.equal(box.player.audioQueue[1].cover,undefined);
  await act(async()=>release([{id:'212',cover:'https://p3.music.126.net/xyz==/212.jpg'}]));
  assert.equal(box.player.audioQueue[1].cover,'https://p3.music.126.net/xyz==/212.jpg');
  assert.deepEqual(calls,[['211'],['212']]);
  assert.equal(box.plays.length,1);
});

test('a remote pause cancels lookup and metadata autoplay, retaining the chosen song and seek', async t => {
  const box = mount(t);
  let release;
  box.music.resolveTrack = () => new Promise(resolve => {release = resolve;});
  act(() => { void box.player.playMusicTrack(songs[1],songs,1,42); });
  act(() => box.receive('pause'));
  await act(async () => release(stream(songs[1])));
  assert.equal(box.player.resolvedTrack.awaitingPlay,true);
  assert.equal(memory.restoreSession().index,1);
  assert.equal(memory.restoreSession().seconds,42);
  assert.deepEqual(box.plays,[]);

  box.music.resolveTrack = stream;
  await act(async () => box.tray('toggle'));
  act(() => {
    box.player.pauseGlobalAudio();
    box.emit('loadedmetadata'); // Same turn, before a React cleanup could remove the listener.
  });
  assert.equal(box.current,'B');
  assert.equal(box.player.resolvedTrack.resumeAt,42);
  assert.deepEqual(box.plays,[]);
  await act(async () => box.receive('music-control',{action:'toggle'}));
  act(() => { box.emit('loadedmetadata'); box.emit('playing'); });
  assert.deepEqual(box.plays,[['offline:B',42]]);
  act(() => { box.audio().currentTime = 58; box.receive('pause'); });
  assert.equal(box.audio().paused,true);
  act(() => box.tray('toggle'));
  assert.deepEqual(box.plays.at(-1),['offline:B',58]);
});

test('hiding or reaching the sleep deadline also cancels in-flight starts', async t => {
  const box = mount(t);
  let resolve, tick;
  box.music.resolveTrack = () => new Promise(done => {resolve = done;});
  act(() => { void box.player.playMusicTrack(songs[2],songs,2,18); });
  act(() => box.hide());
  await act(async () => resolve(stream(songs[2])));
  assert.equal(box.player.resolvedTrack.resumeAt,18);
  const now = Date.now();
  t.mock.method(globalThis,'setInterval',fn => {tick = fn; return 1;});
  t.mock.method(globalThis,'clearInterval',() => {});
  act(() => box.receive('music-control',{action:'sleep'}));
  act(() => box.tray('toggle'));
  t.mock.method(Date,'now',() => now + 16 * 60000);
  act(() => tick());
  await act(async () => resolve(stream(songs[2])));
  assert.equal(box.player.resolvedTrack.awaitingPlay,true);
  assert.deepEqual(box.plays,[]);
});

test('shuffle back uses confirmed tracks across window, queue and tray actions', async t => {
  const box = mount(t);
  const heard = () => act(() => { box.emit('playing'); box.emit('playing'); });
  await act(async () => box.player.playMusicTrack(songs[0],songs,0));
  heard();
  await act(async () => box.receive('play',structuredClone([songs[2],songs,2])));
  heard();
  act(() => box.receive('enqueueNext',songs[1]));
  await act(async () => box.tray('next'));
  assert.equal(box.current,'B');
  heard();
  await act(async () => box.receive('music-control',{action:'prev'}));
  assert.equal(box.current,'C');
  heard();
  await act(async () => box.tray('prev'));
  assert.equal(box.current,'A');
  heard();
  box.music.resolveTrack = () => ({ok:false,reason:'offline'});
  await act(async () => box.player.playMusicTrack(songs[3],box.player.audioQueue,3));
  assert.equal(box.player.resolvedTrack.ok,false);
  box.music.resolveTrack = stream;
  await act(async () => box.player.stepAudioQueue(-1,'shuffle'));
  assert.equal(box.current,'A');
});

test('a skipped or failed stream never becomes history, and changing lists clears old entries', async t => {
  const box = mount(t);
  const play = async (queue,index) => {
    await act(async () => box.player.playMusicTrack(queue[index],queue,index));
  };
  await play(songs,0);
  act(() => box.emit('playing'));
  await play(songs,1); // play was requested, but no playing event was delivered.
  await play(songs,2);
  act(() => {
    Object.defineProperty(box.audio(),'error',{value:{code:2}});
    box.emit('error');
  });
  assert.equal(box.player.resolvedTrack.ok,false);
  await play(songs,3);
  act(() => box.emit('playing'));
  await act(async () => box.tray('prev'));
  assert.equal(box.current,'A');
  act(() => box.emit('playing'));
  const replacement = [songs[0],songs[3],songs[1]];
  await play(replacement,2);
  act(() => box.emit('playing'));
  await act(async () => box.tray('prev'));
  assert.equal(box.current,'D'); // No history for this list, fall back to the preceding row.
});

test('editing the queue preserves the active audio and late starts cannot revive a cleared session', async t => {
  const box = mount(t);
  const control = (action,value) => box.receive('music-control',{action,value});
  act(() => control('queueAppend', songs.slice(0,3)));
  assert.equal(box.current,'A');
  assert.equal(box.player.resolvedTrack.awaitingPlay,true);
  assert.deepEqual(box.plays,[]);
  await act(async () => box.player.playMusicTrack(box.player.audioQueue[1],box.player.audioQueue,1));
  const audio = box.audio();
  act(() => {
    box.emit('playing');
    audio.currentTime = 34;
    box.player.transport.dispatch('queueAppend',songs[3]);
    control('queueMove',{from:3,to:0});
    control('queueRemove',1);
    control('queueMove',{from:1,to:2});
  });
  assert.deepEqual(box.player.audioQueue.map(s => s.id),['D','C','B']);
  assert.equal(box.current,'B');
  assert.equal(box.audio(),audio);
  assert.equal(audio.currentTime,34);
  assert.equal(memory.restoreSession().index,2);
  assert.equal(memory.restoreSession().seconds,34);
  assert.deepEqual(box.plays,[['offline:B',0]]);
  await act(async () => control('queueRemove',2));
  assert.equal(box.current,'C');
  assert.equal(box.plays.at(-1)[0],'offline:C');
  act(() => { box.emit('playing'); box.tray('toggle'); });
  act(() => control('queueRemove',1));
  assert.equal(box.current,'D');
  assert.equal(box.player.resolvedTrack.awaitingPlay,true);
  assert.equal(box.plays.length,2);
  let release;
  box.music.resolveTrack = () => new Promise(resolve => {release = resolve;});
  act(() => box.tray('toggle'));
  act(() => control('queueClear'));
  await act(async () => release(stream(songs[3])));
  assert.equal(box.audio(),null);
  assert.deepEqual(box.player.audioQueue,[]);
  assert.equal(memory.restoreSession(),null);
  assert.equal(box.player.transport.snapshot().playing,false);
  assert.deepEqual(memory.loadRecent().map(s => s.id),['C','B']);
});

test('history records confirmed starts once, omits failed songs, and can be cleared from the popup', async t => {
  const box = mount(t);
  const track = {...songs[0],artists:[{id:12,name:'A'},{id:'3',name:'B',cookie:'private'}],
    albumId:21,mvId:'22',playUrl:'secret',cookie:'private',cover:'http://127.0.0.1/cover'};
  await act(async () => box.player.playMusicTrack(track));
  assert.deepEqual(memory.loadRecent(),[]);
  act(() => { box.emit('playing'); box.emit('playing'); });
  const [heard] = memory.loadRecent();
  assert.equal(heard.albumId,'21');
  assert.equal(heard.mvId,'22');
  assert.deepEqual(heard.artists,[{id:'12',name:'A'},{id:'3',name:'B'}]);
  assert.ok(heard.playedAt > 0);
  assert.deepEqual(memory.restoreSession().songs[0].artists,heard.artists);
  assert.doesNotMatch(JSON.stringify(localStorage),/secret|private|http:/);
  const state = () => box.player.transport.snapshot();
  assert.equal(state().recentVersion,1);
  box.music.resolveTrack = () => ({ok:false,reason:'offline'});
  await act(async () => box.player.playMusicTrack(songs[1]));
  assert.deepEqual(memory.loadRecent().map(s => s.id),['A']);
  act(() => box.receive('music-control',{action:'recentClear'}));
  assert.deepEqual(memory.loadRecent(),[]);
  assert.equal(state().recentVersion,2);
  assert.equal(box.current,'B');
});

test('sound preferences work before playback and quality switches keep the exact position and pause state', async t => {
  const box = mount(t);
  const control = (action,value) => box.receive('music-control',{action,value});
  const state = () => box.player.transport.snapshot();
  const qualities = [];
  box.music.resolveTrack = (track,quality) => {
    qualities.push(quality);
    return {ok:true,playUrl:'offline:' + quality};
  };
  act(() => {
    control('quality','higher');
    control('eqPreset','vocal');
    control('eqBand',{index:2,gain:-2});
    control('lyricOffset',400);
  });
  assert.equal(state().quality,'higher');
  assert.equal(state().eqPreset,'custom');
  assert.deepEqual(state().eqBands,[-3,-1,-2,3,0]);
  assert.equal(state().lyricOffset,400);
  assert.equal(memory.restoreAudioPreferences().lyricOffset,400);
  assert.deepEqual(qualities,[]);
  await act(async () => box.player.playMusicTrack(songs[0]));
  act(() => { box.emit('playing'); box.audio().currentTime = 39.75; });
  await act(async () => control('quality','exhigh'));
  act(() => { box.emit('loadedmetadata'); box.emit('playing'); });
  assert.deepEqual(box.plays.at(-1),['offline:exhigh',39.75]);
  assert.equal(state().recentVersion,1);
  act(() => { box.audio().currentTime = 0.45; box.tray('toggle'); });
  await act(async () => control('quality','lossless'));
  act(() => box.emit('loadedmetadata'));
  assert.equal(box.audio().paused,true);
  assert.equal(box.audio().currentTime,0.45);
  assert.equal(state().time,0.45);
  assert.equal(box.plays.length,2);
  act(() => box.tray('toggle'));
  assert.deepEqual(box.plays.at(-1),['offline:lossless',0.45]);
  assert.deepEqual(qualities,['higher','exhigh','lossless']);
});

test('a quality lookup supersedes an earlier start and a subsequent pause cancels its autoplay', async t => {
  const box = mount(t);
  const pending = {};
  box.music.resolveTrack = (track,quality) => new Promise(resolve => {pending[quality] = resolve;});
  act(() => { void box.player.playMusicTrack(songs[0],songs,0,12); });
  act(() => box.player.transport.dispatch('quality','standard'));
  await act(async () => pending.auto(stream(songs[0])));
  assert.equal(box.player.resolvedTrack.loading,true);
  await act(async () => pending.standard(stream(songs[0])));
  act(() => {
    box.receive('pause');
    box.emit('loadedmetadata');
  });
  assert.equal(box.player.resolvedTrack.awaitingPlay,true);
  assert.equal(box.player.resolvedTrack.resumeAt,12);
  assert.deepEqual(box.plays,[]);
});

test('resolved credits follow a moved row and a failed replacement never restores the removed track', async t => {
  const box = mount(t);
  let finish;
  box.music.resolveTrack = () => new Promise(resolve => {finish = resolve;});
  act(() => { void box.player.playMusicTrack(songs[0],songs,0); });
  act(() => box.player.transport.dispatch('queueMove',{from:0,to:2}));
  const artists = [{id:'1',name:'one'},{id:'2',name:'two'}];
  await act(async () => finish({...stream(songs[0]),artists,albumId:'56',mvId:'57'}));
  act(() => box.emit('playing'));
  assert.equal(box.player.audioIndex,2);
  assert.equal(box.current,'A');
  assert.deepEqual(memory.restoreSession().songs[2].artists,artists);
  assert.equal(memory.loadRecent()[0].albumId,'56');
  assert.equal(memory.loadRecent()[0].mvId,'57');
  box.music.resolveTrack = () => ({ok:false,reason:'unavailable'});
  await act(async () => box.player.transport.dispatch('queueRemove',2));
  assert.equal(box.current,'D');
  assert.equal(box.player.resolvedTrack.ok,false);
  assert.deepEqual(memory.restoreSession().songs.map(s => s.id),['B','C','D']);
  assert.deepEqual(memory.loadRecent().map(s => s.id),['A']);
});
