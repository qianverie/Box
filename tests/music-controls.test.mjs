import test from 'node:test';
import assert from 'node:assert/strict';
import {
  editQueue, loadRecent, recordRecent, clearRecent, restoreAudioPreferences,
  saveAudioPreferences, updateAudioPreferences, extendRadio, makeSession, parseSession, requestCovers, applyCovers,
} from '../src/modules/music/playbackMemory.mjs';
import { lyricIndex } from '../src/modules/music/lyrics.mjs';
import { createSpectrum } from '../src/modules/music/spectrum.mjs';
import { EQ_FREQUENCIES, EQ_PRESETS } from '../src/modules/music/equalizer.mjs';

function replaceGlobal(t, key, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis,key);
  Object.defineProperty(globalThis,key,{configurable:true,value});
  t.after(() => {
    if (original) Object.defineProperty(globalThis,key,original);
    else delete globalThis[key];
  });
}

test('queue moves follow the active row across the whole list, including duplicate songs', () => {
  const copy = {id:'1',title:'same'};
  const songs = [copy,{id:'2',title:'other'},copy,copy];
  for (const index of songs.keys()) {
    for (const from of songs.keys()) {
      for (const to of songs.keys()) {
        const next = editQueue({songs,index},'queueMove',{from,to});
        const slots = Array.from(songs.keys());
        slots.splice(to,0,slots.splice(from,1)[0]);
        assert.equal(next.index,slots.indexOf(index));
        assert.equal(next.songs[next.index],songs[index]);
      }
    }
  }
  const queue = {songs,index:1};
  assert.equal(editQueue(queue,'queueMove',{from:2,to:4}),queue);
  assert.equal(editQueue(queue,'queueRemove',NaN),queue);
  assert.equal(editQueue(queue,'queueAppend',{...copy,sourceId:'other'}),queue);
});

test('FM bounds the visible queue and duplicate memory while preserving the current row', () => {
  const seen = new Set();
  const item = n => ({id:String(n),title:'Song '+n});
  let queue = extendRadio({songs:[],index:0},[item(1),item(1),{...item(2),provider:'other'}],seen);
  assert.deepEqual(queue.songs.map(s => s.id),['1']);
  for (let id=2;id<1002;id+=2) {
    const current = queue.songs[queue.index];
    queue = extendRadio(queue,[current,item(id),item(id+1),item(id)],seen);
    assert.equal(queue.songs[queue.index],current);
    assert.ok(queue.songs.length <= 200);
    assert.ok(seen.size <= 800);
    queue.index = queue.songs.length-1;
  }
  assert.equal(queue.songs.length,200);
  assert.equal(queue.songs.at(-1).id,'1001');
  assert.equal(extendRadio(queue,[item(1001),item(800)],seen),null);
  assert.equal(extendRadio(queue,[],seen),null);
  assert.equal(extendRadio({...queue,index:0},[item(1002)],seen),null);
});

test('bulk queue edits use the original indices and reject malformed batches together', () => {
  const tracks = Array.from({length:7},(_,i) => ({id:String(i+1),title:'row '+i}));
  const original = {songs:tracks,index:3};
  for (const invalid of [[],[1,-1],[0,2.5],[1,7],[NaN],null,'1']) {
    assert.equal(editQueue(original,'queueRemoveMany',invalid),original);
  }
  const moved = editQueue(original,'queueRemoveMany',[0,6,1,1]);
  assert.equal(moved.index,1);
  assert.equal(moved.songs[1],tracks[3]);
  const fallback = editQueue(original,'queueRemoveMany',[6,5,4,3,0]);
  assert.equal(fallback.songs[fallback.index],tracks[2]);
  const appended = editQueue(original,'queueAppend',[tracks[1],tracks[1]]);
  assert.equal(appended.songs.length,9);
  assert.equal(appended.songs.at(-1).id,'2');
  assert.equal(appended.songs.at(-2).id,'2');
});

test('only opaque local IDs and public metadata survive restart, and artwork refresh stays on the right service',async t => {
  const id = 'local-' + 'a'.repeat(64);
  const local = {id,provider:'local',sourceId:'local',title:'Piano',artist:'A',album:'B',durationSec:143};
  const cover = 'http://127.0.0.1:56123/local-art/'+'f'.repeat(48);
  const track = {...local,cover,playUrl:'http://127.0.0.1:56123/local-music/'+'c'.repeat(48),
    path:'C:\\private\\song.flac',file:'/private/song.flac',rawCover:'https://p3.music.126.net/artist.jpg'};
  const session = makeSession([track,{id:'4',title:'online'}],0,23);
  const raw = JSON.stringify(session);
  assert.doesNotMatch(raw,/http|private|127\.0\.0\.1|local-art|local-music|music\.126\.net/);
  assert.equal(parseSession(raw).songs[0].id,id);
  assert.equal(parseSession(raw).seconds,23);
  const dirty = {...track,title:'C:\\private\\song.mp3',artist:'file:///private/artist',album:'/private/album'};
  assert.doesNotMatch(JSON.stringify(makeSession([dirty],0,1)),/private/);
  for (const bad of [{id:'local-invalid'},{provider:'netease'},{sourceId:'netease-web'},{id:'55'}]) {
    assert.equal(makeSession([{...track,...bad}],0,1),null);
  }
  const online = [];
  let scans = 0;
  replaceGlobal(t,'window',{animeBox:{
    music:{trackCovers:rows => {online.push(...rows);return [{id:'4',cover:'https://p3.music.126.net/online.jpg'}];}},
    localMusic:{list:() => {scans++;return {tracks:[track]};}},
  }});
  const [first,second] = await Promise.all([requestCovers(session.songs),requestCovers(session.songs)]);
  assert.deepEqual(online.map(row => row.id),['4']);
  assert.equal(scans,1);
  for (const map of [first,second]) {
    const rows = applyCovers(session.songs,map);
    assert.equal(rows[0].cover,cover);
    assert.equal(rows[1].cover,'https://p3.music.126.net/online.jpg');
    assert.doesNotMatch(JSON.stringify(makeSession(rows,0,2)),/127\.0\.0\.1|local-art/);
  }
  const bus = createSpectrum();
  assert.equal(bus.canEqualize(track.playUrl),true);
  for (const url of [cover,track.playUrl+'?file=x',track.playUrl+'/other',
    track.playUrl.replace('127.0.0.1','other.invalid'),track.playUrl.replace('56123','70000')]) {
    assert.equal(bus.canEqualize(url),false);
  }
});

test('recent playback keeps the latest 200 distinct songs and preferences reject malformed input', t => {
  const store = new Map();
  replaceGlobal(t,'localStorage',{
    getItem:key => store.get(key),
    setItem:(key,value) => store.set(key,value),
    removeItem:key => store.delete(key),
  });
  for (let id = 1; id <= 203; id++) recordRecent({id,title:String(id)},id);
  recordRecent({id:18,title:'again',queuedNext:true},204);
  const heard = loadRecent();
  assert.equal(heard.length,200);
  assert.equal(heard.at(-1).id,'4');
  assert.equal(heard[0].id,'18');
  assert.equal(heard[0].playedAt,204);
  assert.equal(heard[0].queuedNext,false);
  assert.equal(heard.filter(s => s.id === '18').length,1);
  clearRecent();
  assert.deepEqual(loadRecent(),[]);
  const defaults = restoreAudioPreferences();
  saveAudioPreferences({quality:'unknown',lyricOffset:20000,eqPreset:'custom',eqBands:[Infinity],cookie:'private'});
  assert.deepEqual(restoreAudioPreferences(),defaults);
  assert.doesNotMatch([...store.values()].join(''),/private/);
  for (const [action,value] of [['quality',0],['lyricOffset',Infinity],['eqPreset','unknown'],
    ['eqBand',{index:0,gain:12.1}],['eqBand',{index:-1,gain:1}]]) {
    assert.equal(updateAudioPreferences(defaults,action,value),defaults);
  }
});

test('positive lyric offsets advance the line, negative offsets delay it and neither edits cue times', () => {
  const lines = [{time:1},{time:3}];
  assert.equal(lyricIndex(lines,0.25),-1);
  assert.equal(lyricIndex(lines,0.25,800),0);
  assert.equal(lyricIndex(lines,3.25,-500),0);
  assert.equal(lyricIndex(lines,3.25),1);
  assert.deepEqual(lines,[{time:1},{time:3}]);
});

function audioElement(src = 'http://127.0.0.1:20321/proxy-audio?url=track') {
  return Object.assign(new EventTarget(),{
    getAttribute:() => src, readyState:4, paused:false, muted:false, volume:0.6,
  });
}

test('EQ has one audible path across viewer changes, pauses and presets, with headroom before boosts', t => {
  const audio = audioElement();
  const contexts = [];
  const param = () => ({value:0,setTargetAtTime(value){this.value = value;}});
  const node = () => ({
    targets:new Set(), gain:param(), frequency:param(), Q:param(),
    connect(target){ this.targets.add(target); },
    disconnect(target){ this.targets.delete(target); },
  });
  replaceGlobal(t,'AudioContext',class {
    constructor() { contexts.push(this); }
    state = 'running';
    sampleRate = 48000;
    currentTime = 0;
    filters = [];
    sources = [];
    destination = node();
    createGain() { return this.input = node(); }
    createBiquadFilter() {
      const filter = node();
      this.filters.push(filter);
      return filter;
    }
    createMediaElementSource(element) {
      assert.equal(element,audio);
      this.sources.push(node());
      return this.sources.at(-1);
    }
    createAnalyser() { return this.analyser = {frequencyBinCount:2048}; }
    async close() { this.state = 'closed'; }
  });
  t.mock.method(globalThis,'setInterval',() => 1);
  t.mock.method(globalThis,'clearInterval',() => {});
  const bus = createSpectrum();
  bus.setEqualizer(EQ_PRESETS[2].bands);
  const pause = bus.attach(audio);
  const context = contexts[0];
  assert.equal(contexts.length,1);
  assert.ok(context.input.gain.value > 0 && context.input.gain.value < 1);
  assert.deepEqual(context.filters.map(n => n.frequency.value),EQ_FREQUENCIES);
  assert.deepEqual(context.filters.map(n => n.gain.value),EQ_PRESETS[2].bands);
  assert.deepEqual([...context.sources[0].targets],[context.input]);
  const output = context.filters.at(-1);
  const off = bus.watch(() => {});
  assert.deepEqual([...output.targets],[context.destination,context.analyser]);
  off();
  assert.deepEqual([...output.targets],[context.destination]);
  pause();
  bus.setEqualizer(EQ_PRESETS[0].bands);
  bus.attach(audio);
  assert.equal(context.input.gain.value,1);
  assert.equal(context.sources.length,1);
  assert.equal(contexts.length,1);
  assert.equal(audio.volume,0.6);
  assert.equal(audio.muted,false);
  assert.equal(context.state,'running');
  bus.release(audio);
  assert.equal(context.state,'closed');
});

test('a direct CDN stream, a suspended context and missing filters all leave the native player untouched', async t => {
  const events = [];
  let state = 'suspended';
  replaceGlobal(t,'AudioContext',class {
    constructor(){ events.push('created'); this.state = state; }
    async resume(){ throw Error('blocked'); }
    createMediaElementSource(){ events.push('takeover'); }
    createGain(){ throw Error('unsupported'); }
    async close(){ events.push('closed'); }
  });
  const bus = createSpectrum();
  bus.setEqualizer(EQ_PRESETS[1].bands);
  bus.attach(audioElement('https://example.music.126.net/song.mp3'));
  assert.deepEqual(events,[]);
  const first = audioElement();
  bus.attach(first);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events,['created','closed']);
  state = 'running';
  bus.attach(audioElement());
  assert.deepEqual(events,['created','closed','created','closed']);
  assert.equal(first.muted,false);
  assert.equal(first.paused,false);
});
