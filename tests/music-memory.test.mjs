import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSession, parseSession, resumeSecond, insertNext, stepIndex, restoreControls } from '../src/modules/music/playbackMemory.mjs';

const songs=Array.from({length:400},(_,id)=>({id:String(id),title:'歌曲'+id,sourceId:'netease',artist:'测试'}));
const roundTrip=(q,i,t=18)=>parseSession(JSON.stringify(makeSession(q,i,t)));

test('Nemu-style bounded queue preserves current and next songs far beyond the first 200', () => {
  for (const i of [0,35,199,220,376,399]) {
    const restored=roundTrip(songs,i);
    assert.equal(restored.songs.length,200);
    assert.equal(restored.songs[restored.index].title,songs[i].title);
    if(i<399)assert.equal(restored.songs[restored.index+1].title,songs[i+1].title);
    assert.equal(restored.seconds,18);
  }
});

test('restore excludes credentials, ephemeral links and untrusted excess fields', () => {
  const input={...songs[2],cookie:'private',playUrl:'secret',cover:'http://127.0.0.1/temp',rawCover:'http://example.invalid',lyric:'private',urlId:'https://example.invalid'};
  const data=roundTrip([null,input,{},songs[3]],1);
  assert.equal(data.songs.length,2);
  assert.equal(data.index,0);
  assert.doesNotMatch(JSON.stringify(data),/private|http|secret/);
  assert.equal(data.songs[0].id,'2');
});

test('restart stores only an unsigned NetEase artwork reference, including padded image paths',()=>{
  const ref='p4.music.126.net/D66-nF_mD==/109951165808911480.jpg';
  const local='http://127.0.0.1:51266/proxy-image?url='+encodeURIComponent('https://'+ref+'?signature=private');
  const saved=roundTrip([{...songs[2],cover:local},{...songs[3],rawCover:'https://'+ref},
    {...songs[4],cover:'https://m8.music.126.net/playback.mp3'},
    {...songs[5],coverRef:'p1.music.126.net/a.jpg?credentials=private'}],1);
  assert.deepEqual(saved.songs.map(row=>row.coverRef),[ref,ref,undefined,undefined]);
  assert.doesNotMatch(JSON.stringify(saved),/127\.0\.0\.1|private|http|playback/);
});

test('invalid or expired sessions produce no queue or playback', () => {
  const record=makeSession(songs,250,1,1000);
  for(const payload of ['{','null','{}',JSON.stringify({...record,index:400}),JSON.stringify({...record,songs:[null]})]){
    assert.equal(parseSession(payload),null);
  }
  assert.equal(parseSession(JSON.stringify(record),1000+7*86400000+1),null);
  assert.equal(parseSession(JSON.stringify(record),999),null);
  assert.equal(makeSession([],0,1),null);
  assert.equal(makeSession([{}],0,1),null);
});

test('seek protects against an expired track duration and local storage is optional', () => {
  assert.equal(resumeSecond(50,50),0);
  assert.equal(resumeSecond(49.5,50),0);
  assert.equal(resumeSecond(30,50),30);
  assert.equal(resumeSecond(50,NaN),0);
  assert.deepEqual(restoreControls(),{mode:'list',volume:0.85,muted:false});
});

test('insert-next preserves the current song, moves a duplicate and honors source boundaries', () => {
  const list={songs:songs.slice(0,4),index:2};
  const next=insertNext(list,songs[0]);
  assert.deepEqual(next.songs.map(s=>s.id),['1','2','0','3']);
  assert.equal(next.songs[next.index],songs[2]);
  assert.equal(insertNext(next,songs[2]).songs,next.songs);
  assert.deepEqual(insertNext(next,songs[0]),next);
  assert.equal(insertNext(next,{...songs[0],sourceId:'other'}).songs.length,5);
  assert.deepEqual(insertNext({songs:[],index:0},songs[1]),{songs:[songs[1]],index:0});
  assert.equal(songs[0].queuedNext,undefined);
});

test('explicit next takes precedence over shuffle after restart and normal shuffle avoids current', () => {
  const q=insertNext({songs:songs.slice(0,5),index:1},songs[4]);
  const restored=roundTrip(q.songs,q.index);
  assert.equal(stepIndex(restored.songs,1,1,'shuffle',()=>0),2);
  assert.equal(restored.songs[2].id,'4');
  assert.equal(stepIndex(songs,0,1,'shuffle',()=>0),1);
  assert.equal(stepIndex(songs,399,1,'list'),0);
  assert.equal(stepIndex(songs,0,-1,'list'),399);
});
