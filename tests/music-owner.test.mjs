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
