import test from 'node:test';
import assert from 'node:assert/strict';
import {createListeningClock} from '../src/modules/music/listeningClock.mjs';

const song = {id:'42',provider:'netease',title:'歌曲',cookie:'no',playUrl:'no',file:'no',artists:[{id:'1',name:'甲',url:'no'}]};
function fixture() {
  let epoch = 1700000000000, perf = 0, serial = 0;
  const reports = [];
  const audio = {currentTime:0,playbackRate:1,paused:false,seeking:false,readyState:4,volume:1,muted:false};
  const clock = createListeningClock(payload=>reports.push(payload),{
    wall:()=>epoch,monotonic:()=>perf,newId:()=>String(++serial),
  });
  const advance = (ms,mediaMs=ms) => {
    epoch += ms;
    perf += ms;
    audio.currentTime += mediaMs/1000;
    clock.tick(audio);
  };
  const total = () => reports.reduce((sum,r)=>sum+r.endMs-r.startMs,0);
  clock.load(song);
  return {clock,audio,reports,advance,total};
}

test('the media clock requires playing and progress, excludes seeking, waiting, muted and suspended time',()=>{
  const {clock,audio,reports,advance,total} = fixture();
  advance(3000);
  assert.equal(total(),0);
  clock.playing(audio);
  clock.playing(audio);
  advance(1250);
  assert.equal(total(),1250);
  advance(1750);
  clock.hold(audio);
  advance(60000,0);
  clock.playing(audio);
  advance(1500);
  audio.seeking = true;
  advance(10,120000);
  clock.hold();
  audio.seeking = false;
  clock.seeked(audio);
  advance(1000);
  audio.muted = true;
  clock.checkpoint(audio);
  assert.equal(total(),5500);
  advance(12000);
  audio.muted = false;
  clock.checkpoint(audio);
  advance(1000);
  advance(3600000,0);
  advance(1000);
  advance(50,50000);
  clock.hold(audio);
  assert.equal(total(),7500);
  assert.ok(reports.every(r=>r.sessionId==='1'));
  assert.doesNotMatch(JSON.stringify(reports),/cookie|playUrl|file|url/);
});

test('background playback is counted and long delayed events split into bounded deltas',()=>{
  const {clock,audio,reports,advance,total} = fixture();
  clock.playing(audio);
  advance(450);
  clock.checkpoint(audio);
  assert.equal(total(),450);
  advance(135000);
  assert.equal(total(),135450);
  assert.ok(reports.every(r=>r.endMs-r.startMs<=60000));
  assert.deepEqual(reports.map(r=>r.sequence),[1,2,3,4]);
  clock.checkpoint(audio);
  clock.hold(audio);
  assert.equal(total(),135450);
});

test('a remote clear drops buffered time and never turns a hidden pause into a new listen',()=>{
  const {clock,audio,advance,total,reports} = fixture();
  clock.playing(audio);
  advance(1200);
  advance(4200);
  audio.paused = true;
  clock.cleared(audio);
  advance(600000,0);
  clock.checkpoint(audio);
  assert.equal(total(),1200);
  audio.paused = false;
  clock.playing(audio);
  advance(600);
  clock.cleared(audio);
  advance(1500);
  clock.checkpoint(audio);
  assert.equal(total(),2700);
  assert.notEqual(reports[0].sessionId,reports[1].sessionId);
});

test('quality changes, pause and resume continue one play, but looping and choosing the same track anew do not',()=>{
  const {clock,audio,reports,advance,total} = fixture();
  clock.playing(audio);
  advance(1500);
  clock.hold(audio);
  advance(2000,0);
  clock.load(song,true);
  clock.playing(audio);
  advance(1000);
  clock.hold(audio);
  clock.playing(audio);
  advance(3000);
  clock.ended(audio);
  audio.currentTime = 0;
  clock.playing(audio);
  advance(1800);
  clock.hold(audio);
  clock.load(song);
  clock.playing(audio);
  advance(900);
  clock.hold(audio);
  assert.deepEqual(reports.map(r=>r.sessionId),['1','1','1','2','3']);
  assert.equal(total(),8200);
});

test('a reporting failure does not interrupt the current play or replay deltas',()=>{
  let t = 0;
  const events = [];
  const clock = createListeningClock(payload=>{
    events.push(payload);
    if (payload.sequence===1) throw Error('closing');
    return Promise.reject(Error('disk full'));
  },{wall:()=>t,monotonic:()=>t,newId:()=> 'fixture'});
  const audio = {currentTime:0,volume:1};
  clock.load(song);
  clock.playing(audio);
  t = 2000;
  audio.currentTime = 2;
  clock.tick(audio);
  t = 5000;
  audio.currentTime = 5;
  clock.ended(audio);
  assert.deepEqual(events.map(r=>[r.startMs,r.endMs]),[[0,2000],[2000,5000]]);
});
