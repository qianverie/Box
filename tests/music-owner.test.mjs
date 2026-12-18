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
import * as listening from '../src/modules/music/listeningClock.mjs';

// Exercise the real hooks and <audio> handlers without opening Electron or contacting a provider.
const {useAudioQueue} = load('core/useAudioQueue.js', {
  '../modules/music/playbackMemory.mjs':memory, './resolveLatest.mjs':latest,
});
const Bar = load('components/GlobalAudioBar.jsx', {
  '../modules/music/listeningClock.mjs':listening,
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

const picks = (...ids) => ids.map(id => ({id:String(id),title:'FM '+id,sourceId:'netease-web'}));
function createRadioFixture(t) {
  const box = mount(t);
  const status = {loggedIn:true,profile:{userId:42}};
  box.music.neteaseStatus = () => status;
  const pending = [];
  box.music.related = params => new Promise((resolve,reject) => pending.push({params,resolve,reject}));
  const control = (action,value) => box.receive('music-control',{action,value});
  return {
    box,pending,status,control,
    begin:(...ids) => control('startRadio',{tracks:picks(...ids),userId:'42'}),
    state:() => box.player.transport.snapshot(),
    queue:() => box.player.audioQueue.map(s => s.id),
  };
}

test('two-song FM batches prefetch once, wait at the tail, deduplicate and never spin on errors',async t => {
  const {box,pending,begin,control,state,queue} = createRadioFixture(t);
  await act(async () => begin(1,2));
  assert.equal(state().radioActive,true);
  assert.equal(state().loopMode,'list');
  assert.equal(box.current,'1');
  assert.equal(pending.length,0);
  await act(async () => { box.emit('playing'); box.emit('playing'); });
  assert.deepEqual(pending.map(p => p.params),[{kind:'fm'}]);
  await act(async () => box.emit('ended'));
  assert.equal(box.current,'2');
  await act(async () => { box.emit('playing'); box.emit('ended'); box.tray('next'); });
  assert.equal(pending.length,1);
  assert.equal(state().radioWaiting,true);
  assert.equal(state().radioLoading,true);
  await act(async () => pending[0].resolve({tracks:picks(2,3,3,4)}));
  assert.deepEqual(queue(),['1','2','3','4']);
  assert.equal(box.current,'3');
  assert.equal(state().radioWaiting,false);
  assert.equal(pending.length,1);
  await act(async () => box.emit('playing'));
  await act(async () => pending[1].resolve({tracks:picks(1,2)}));
  assert.match(state().radioError,/没有新的/);
  await act(async () => control('next'));
  assert.equal(box.current,'4');
  await act(async () => { box.emit('playing'); box.emit('ended'); });
  assert.equal(box.current,'4');
  assert.equal(pending.length,2);
  await act(async () => { control('retryRadio'); control('retryRadio'); });
  assert.equal(pending.length,3);
  await act(async () => pending[2].reject(Error('offline')));
  assert.match(state().radioError,/网络/);
  assert.equal(pending.length,3);
  await act(async () => control('retryRadio'));
  await act(async () => pending[3].resolve({tracks:picks(5)}));
  assert.equal(box.current,'5');
  assert.equal(state().radioError,'');
  assert.equal(pending.length,4);
  act(() => { box.emit('playing'); control('stopRadio'); });
  assert.equal(state().radioActive,false);
  assert.equal(state().loopMode,'shuffle');
  assert.equal(box.audio().paused,false);
  assert.equal(box.plays.length,5);
});

test('FM checks the selected account before starting and again after a recommendation read',async t => {
  const {box,status,pending,begin,control,state,queue} = createRadioFixture(t);
  status.profile.userId = 99;
  await act(async () => begin(1));
  assert.equal(state().radioActive,false);
  assert.match(state().radioError,/账号/);
  assert.deepEqual(box.plays,[]);
  status.profile.userId = 42;
  await act(async () => begin(1));
  await act(async () => { box.emit('playing'); control('next'); });
  status.profile.userId = 7;
  await act(async () => pending[0].resolve({tracks:picks(2)}));
  assert.equal(state().radioActive,false);
  assert.match(state().radioError,/账号/);
  assert.equal(box.audio().paused,true);
  assert.deepEqual(queue(),['1']);
  assert.equal(box.plays.length,1);
});

test('pausing or selecting another FM row withdraws an outstanding request to advance',async t => {
  const {box,pending,begin,control,state,queue} = createRadioFixture(t);
  await act(async () => begin(1));
  await act(async () => { box.emit('playing'); control('next'); });
  act(() => box.receive('pause'));
  await act(async () => pending[0].resolve({tracks:picks(2)}));
  assert.deepEqual(queue(),['1','2']);
  assert.equal(box.current,'1');
  assert.equal(box.audio().paused,true);
  assert.equal(state().radioWaiting,false);
  await act(async () => control('next'));
  await act(async () => { box.emit('playing'); box.emit('ended'); });
  await act(async () => control('prev'));
  await act(async () => pending[1].resolve({tracks:picks(3,4)}));
  assert.equal(box.current,'1');
  assert.deepEqual(queue(),['1','2','3','4']);
  assert.equal(box.plays.length,3);
});

test('stop, clear, queue replacement and account invalidation reject superseded FM responses',async t => {
  const {box,pending,begin,control,state,queue} = createRadioFixture(t);
  for (const cancel of [
    () => control('stopRadio'),
    () => control('queueClear'),
    () => box.player.playMusicTrack(songs[0]),
    () => box.receive('refresh-audio-access'),
  ]) {
    await act(async () => begin(1));
    await act(async () => { box.emit('playing'); control('next'); });
    await act(async () => cancel());
    const kept = queue(), plays = box.plays.length;
    await act(async () => pending.at(-1).resolve({tracks:picks(2)}));
    assert.equal(state().radioActive,false);
    assert.equal(state().radioLoading,false);
    assert.deepEqual(queue(),kept);
    assert.equal(box.plays.length,plays);
  }
});

test('FM skips only a bounded number of unavailable songs and retry cannot revive a paused start',async t => {
  const {box,pending,begin,control,state,status} = createRadioFixture(t);
  const attempted = [];
  box.music.resolveTrack = track => {
    attempted.push(track.id);
    return {ok:false,code:'rights',reason:'unavailable'};
  };
  await act(async () => begin(1,2));
  assert.deepEqual(attempted,['1','2']);
  await act(async () => pending[0].resolve({tracks:picks(3,4)}));
  assert.deepEqual(attempted,['1','2','3']);
  assert.match(state().radioError,/连续多首/);
  assert.deepEqual(memory.loadRecent(),[]);
  let release;
  box.music.neteaseStatus = () => new Promise(resolve => { release = resolve; });
  act(() => control('retryRadio'));
  act(() => box.hide());
  await act(async () => release(status));
  assert.equal(attempted.length,3);
  box.music.neteaseStatus = () => status;
  box.music.resolveTrack = stream;
  await act(async () => control('retryRadio'));
  assert.equal(box.current,'3');
  assert.equal(state().radioError,'');
  assert.deepEqual(box.plays,[['offline:3',0]]);
  box.music.resolveTrack = () => { throw Error('offline'); };
  await act(async () => control('next'));
  assert.match(state().radioError,/播放中断/);
  assert.equal(pending.length,1);
});

test('queueRemoveMany is one edit with stable indices and no restart for a retained row',async t => {
  const box = mount(t);
  await act(async () => box.player.playMusicTrack(songs[1],songs,1));
  const audio = box.audio();
  act(() => { box.emit('playing'); audio.currentTime = 23; });
  act(() => box.receive('music-control',{action:'queueRemoveMany',value:[2,0,2]}));
  assert.equal(box.current,'B');
  assert.equal(box.player.audioIndex,0);
  assert.equal(box.audio(),audio);
  assert.equal(memory.restoreSession().seconds,23);
  assert.equal(box.plays.length,1);
  await act(async () => box.player.transport.dispatch('queueRemoveMany',[0]));
  assert.equal(box.current,'D');
  assert.equal(box.plays.length,2);
  act(() => box.player.transport.dispatch('queueRemoveMany',[0]));
  assert.equal(box.audio(),null);
  assert.equal(memory.restoreSession(),null);
});

const localSong = {id:'local-'+'a'.repeat(64),provider:'local',sourceId:'local',title:'主旋律',artist:'演奏者',album:'专辑'};
const localUrl = 'http://127.0.0.1:51234/local-music/'+'b'.repeat(48);
const localArt = 'http://127.0.0.1:51234/local-art/'+'b'.repeat(48);

test('local songs use only the local resolver and survive quality and account changes without leaking paths',async t => {
  const box = mount(t);
  let release,cloud = 0;
  box.music.trackCovers = box.music.resolveTrack = () => {cloud++;};
  const ids = [];
  window.animeBox.localMusic = {resolve:id => {
    ids.push(id);
    return new Promise(resolve => {release = resolve;});
  }};
  const track = {...localSong,cover:localArt,title:'本地',path:'C:\\private\\song.mp3',playUrl:'secret',cookie:'secret'};
  act(() => { void box.player.playMusicTrack(track); });
  act(() => {
    box.receive('refresh-audio-access');
    box.player.transport.dispatch('quality','lossless');
  });
  await act(async () => release({ok:true,playUrl:localUrl,cover:localArt,lyric:'[00:00.00]测试',level:'local'}));
  assert.deepEqual(ids,[localSong.id]);
  assert.equal(box.audio().getAttribute('src'),localUrl);
  assert.equal(box.audio().getAttribute('crossorigin'),'anonymous');
  act(() => { box.emit('playing'); box.audio().currentTime = 24; });
  act(() => {
    box.receive('refresh-audio-access');
    box.player.transport.dispatch('quality','standard');
    box.player.transport.dispatch('eqPreset','bass');
  });
  assert.equal(box.player.transport.snapshot().isLocal,true);
  assert.equal(box.player.transport.snapshot().quality,'auto');
  assert.equal(box.audio().paused,false);
  assert.equal(box.audio().currentTime,24);
  assert.equal(box.plays.length,1);
  assert.equal(cloud,0);
  assert.equal(memory.restoreSession().songs[0].id,localSong.id);
  assert.equal(memory.loadRecent()[0].provider,'local');
  assert.doesNotMatch(JSON.stringify(localStorage),/private|secret|127\.0\.0\.1|local-art|local-music/);
  assert.equal(box.player.audioQueue[0].cover,localArt);
  assert.equal(box.player.audioQueue[0].path,undefined);
});

test('a missing or malformed local result fails closed and can be retried after rescan',async t => {
  const box = mount(t);
  window.animeBox.localMusic = {resolve:async () => {throw Error('ENOENT C:\\private\\song.mp3');}};
  await act(async () => box.player.playMusicTrack(localSong));
  assert.equal(box.player.resolvedTrack.ok,false);
  assert.doesNotMatch(box.player.resolvedTrack.reason,/private/);
  window.animeBox.localMusic.resolve = () => ({ok:true,playUrl:'file:///private/song.mp3'});
  await act(async () => box.tray('toggle'));
  assert.equal(box.player.resolvedTrack.ok,false);
  assert.deepEqual(box.plays,[]);
  window.animeBox.localMusic.resolve = () => ({ok:true,playUrl:localUrl});
  await act(async () => box.tray('toggle'));
  assert.equal(box.audio().getAttribute('src'),localUrl);
  assert.equal(box.plays.length,1);
});

test('a confirmed FM stream retries at the interrupted position and overrides single repeat only while active',async t => {
  const {box,control,state} = createRadioFixture(t);
  act(() => {control('order');control('order');});
  assert.equal(state().loopMode,'one');
  await act(async () => control('startRadio',{tracks:picks(1,2,3,4),userId:42,index:1}));
  assert.equal(box.current,'2');
  assert.equal(state().loopMode,'list');
  act(() => {
    box.emit('playing');
    box.audio().currentTime = 43.25;
    Object.defineProperty(box.audio(),'error',{value:{code:2}});
    box.emit('error');
  });
  assert.match(state().radioError,/播放中断/);
  assert.equal(box.current,'2');
  await act(async () => control('retryRadio'));
  act(() => { box.emit('loadedmetadata'); box.emit('playing'); });
  assert.deepEqual(box.plays.at(-1),['offline:2',43.25]);
  await act(async () => box.emit('ended'));
  assert.equal(box.current,'3');
  await act(async () => {box.emit('playing');control('stopRadio');});
  assert.equal(state().loopMode,'one');
});

test('stopping FM cancels both the initial account check and an in-flight stream lookup',async t => {
  const {box,begin,status,control,state} = createRadioFixture(t);
  let finish;
  box.music.neteaseStatus = () => new Promise(resolve => {finish = resolve;});
  act(() => begin(1,2));
  act(() => control('stopRadio'));
  await act(async () => finish(status));
  assert.equal(box.current,undefined);
  box.music.neteaseStatus = () => status;
  box.music.resolveTrack = () => new Promise(resolve => {finish = resolve;});
  await act(async () => begin(3,4));
  act(() => control('stopRadio'));
  await act(async () => finish(stream({id:'3'})));
  assert.equal(state().radioActive,false);
  assert.equal(box.player.resolvedTrack.awaitingPlay,true);
  assert.deepEqual(box.plays,[]);
});

test('local index updates keep the current stream, skip unavailable files and never replace a cloud stream',async t => {
  const box = mount(t);
  const first = {...localSong,cover:localArt};
  const second = {...first,id:'local-'+'b'.repeat(64),queuedNext:true};
  const lookups = [], online = [];
  window.animeBox.localMusic = {
    resolve:id => {lookups.push(id);return {ok:true,playUrl:localUrl};},
    list:() => ({tracks:[]}),
  };
  box.music.resolveTrack = track => {online.push(track.id);return stream(track);};
  act(() => {box.player.transport.dispatch('order');box.player.transport.dispatch('order');});
  await act(async () => box.player.playMusicTrack(first,[first,second,songs[2]],0));
  const audio = box.audio(), active = box.player.resolvedTrack;
  act(() => { box.emit('playing');audio.currentTime=31; });
  await act(async () => box.receive('local-music-changed'));
  assert.equal(box.audio(),audio);
  assert.equal(box.player.resolvedTrack,active);
  assert.equal(audio.currentTime,31);
  assert.equal(audio.paused,false);
  assert.equal(box.player.audioQueue[0].unavailable,true);
  assert.equal(box.player.audioQueue[1].unavailable,true);
  assert.equal(box.player.audioQueue[1].cover,'');
  await act(async () => box.emit('ended'));
  assert.equal(box.current,'C');
  assert.deepEqual(lookups,[first.id]);
  assert.deepEqual(online,['C']);
  const cloud = box.audio(), cloudStream = box.player.resolvedTrack;
  act(() => { box.emit('playing');cloud.currentTime=17; });
  const requests = [];
  window.animeBox.localMusic.list = () => new Promise(resolve => requests.push(resolve));
  await act(async () => { box.receive('local-music-changed');box.receive('local-music-changed'); });
  const restored = {...first,title:'重新导入',artist:'新版艺人',album:'第二版',durationSec:199};
  await act(async () => requests[1]({tracks:[restored]}));
  await act(async () => requests[0]({tracks:[]}));
  assert.equal(box.player.audioQueue[0].unavailable,undefined);
  assert.equal(box.player.audioQueue[0].title,restored.title);
  assert.equal(box.player.audioQueue[0].artist,restored.artist);
  assert.equal(box.player.audioQueue[0].cover,localArt);
  assert.equal(box.player.audioQueue[1].unavailable,true);
  assert.equal(memory.restoreSession().songs[0].album,restored.album);
  assert.equal(box.player.resolvedTrack,cloudStream);
  assert.equal(box.audio(),cloud);
  assert.equal(cloud.currentTime,17);
  assert.equal(cloud.paused,false);
  assert.deepEqual(online,['C']);
  assert.equal(box.plays.length,2);
});

test('an all-missing local queue stops without wrapping and can resume after reimport',async t => {
  const box = mount(t);
  const first = {...localSong,cover:''};
  const second = {...first,id:'local-'+'c'.repeat(64)};
  let entries = [], calls = 0;
  window.animeBox.localMusic = {
    resolve:() => { calls++; return {ok:true,playUrl:localUrl}; },
    list:() => ({tracks:entries}),
  };
  await act(async () => box.player.playMusicTrack(first,[first,second],0));
  act(() => box.emit('playing'));
  await act(async () => box.receive('local-music-changed'));
  await act(async () => box.emit('ended'));
  await act(async () => {box.tray('next');box.tray('prev');});
  assert.equal(box.player.resolvedTrack.ok,false);
  assert.equal(box.player.transport.snapshot().playing,false);
  assert.equal(calls,1);
  entries = [first];
  await act(async () => box.receive('local-music-changed'));
  assert.equal(box.player.resolvedTrack.awaitingPlay,true);
  assert.equal(calls,1);
  await act(async () => box.tray('toggle'));
  assert.equal(calls,2);
  assert.equal(box.audio().paused,false);
});

test('a file missing between scans is skipped once across duplicate rows during list playback',async t => {
  const box = mount(t);
  const first = {...localSong,cover:''};
  const second = {...first,id:'local-'+'d'.repeat(64)};
  const tried = [];
  window.animeBox.localMusic = {resolve:id => {
    tried.push(id);
    return {ok:false,reason:'文件已移动'};
  }};
  act(() => box.player.transport.dispatch('order'));
  await act(async () => box.player.playMusicTrack(songs[0],[songs[0],first,first,second,songs[3]],0));
  act(() => box.emit('playing'));
  await act(async () => box.emit('ended'));
  assert.equal(box.current,'D');
  assert.deepEqual(tried,[first.id,second.id]);
  assert.ok(box.player.audioQueue.slice(1,4).every(track => track.unavailable));
  await act(async () => box.tray('prev'));
  assert.equal(box.current,'A');
  assert.equal(tried.length,2);
  await act(async () => box.player.playMusicTrack(first,[first,second],0));
  await act(async () => box.tray('next'));
  await act(async () => box.tray('next'));
  assert.equal(box.player.resolvedTrack.ok,false);
  assert.equal(tried.length,4);
  assert.equal(box.player.transport.snapshot().playing,false);
});

test('a stale local index read cannot invalidate a different song selected later',async t => {
  const box = mount(t);
  const first = {...localSong,cover:''};
  const replacement = {...first,id:'local-'+'e'.repeat(64),title:'新导入'};
  let answer;
  window.animeBox.localMusic = {
    list:() => new Promise(resolve => {answer = resolve;}),
    resolve:() => ({ok:true,playUrl:localUrl}),
  };
  await act(async () => box.player.playMusicTrack(first));
  await act(async () => box.receive('local-music-changed'));
  await act(async () => box.player.playMusicTrack(replacement));
  act(() => box.emit('playing'));
  await act(async () => answer({tracks:[]}));
  assert.equal(box.current,replacement.id);
  assert.equal(box.player.audioQueue[0].unavailable,undefined);
  assert.equal(box.audio().paused,false);
});

test('the audio owner reports one confirmed listen across seeking, background, pause and sleep timer',async t => {
  const box = mount(t);
  const reports = [];
  let now = Date.now(), deadline;
  t.mock.method(Date,'now',()=>now);
  t.mock.method(globalThis.performance,'now',()=>now);
  box.music.statsRecord = data => {reports.push(data);};
  const delta = (ms,seconds=ms/1000) => {
    now += ms;
    box.audio().currentTime += seconds;
    box.emit('timeupdate');
  };
  await act(async () => box.player.playMusicTrack({id:'301',title:'测试'}));
  act(() => delta(1200));
  assert.equal(reports.length,0);
  act(() => { box.emit('playing');delta(1500); });
  act(() => {
    box.player.transport.dispatch('seek',80);
    box.emit('seeking');
    box.emit('seeked');
    delta(1200);
    document.dispatchEvent(new window.Event('visibilitychange'));
    delta(2000);
    box.emit('waiting');
    delta(6000,0);
    box.emit('playing');
    delta(1000);
    box.tray('toggle');
  });
  assert.equal(reports.reduce((sum,r)=>sum+r.endMs-r.startMs,0),5700);
  t.mock.method(globalThis,'setInterval',fn=>{deadline=fn;return 1;});
  t.mock.method(globalThis,'clearInterval',()=>{});
  act(() => {
    box.tray('toggle');
    box.emit('playing');
    box.player.transport.dispatch('sleep');
  });
  act(() => {delta(1800);now+=16*60000;deadline();});
  assert.equal(box.audio().paused,true);
  assert.equal(reports.reduce((sum,r)=>sum+r.endMs-r.startMs,0),7500);
  assert.equal(new Set(reports.map(r=>r.sessionId)).size,1);
  act(() => window.dispatchEvent(new window.Event('pagehide')));
  assert.equal(reports.reduce((sum,r)=>sum+r.endMs-r.startMs,0),7500);
});

test('before-quit waits for both an earlier heartbeat and the last fraction of a second, exactly once',async t=>{
  const box = mount(t);
  let now = Date.now();
  t.mock.method(Date,'now',()=>now);
  t.mock.method(globalThis.performance,'now',()=>now);
  const reports = [], tasks = [];
  box.music.statsRecord = payload => new Promise(resolve=>reports.push({payload,resolve}));
  await act(async()=>box.player.playMusicTrack({id:'314',title:'退出结算'}));
  act(()=>{
    box.emit('playing');
    now += 1300;
    box.audio().currentTime = 1.3;
    box.emit('timeupdate');
    now += 500;
    box.audio().currentTime = 1.8;
    window.dispatchEvent(new window.CustomEvent('interlude:listen-flush',{
      detail:{waitUntil:promise=>tasks.push(promise)},
    }));
    window.dispatchEvent(new window.Event('beforeunload'));
    window.dispatchEvent(new window.Event('pagehide'));
  });
  assert.deepEqual(reports.map(({payload:p})=>p.endMs-p.startMs),[1300,500]);
  assert.equal(tasks.length,1);
  let complete = false;
  const done = Promise.allSettled(tasks).then(()=>{complete = true;});
  reports[1].resolve();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(complete,false);
  reports[0].resolve();
  await done;
  assert.equal(complete,true);
});
