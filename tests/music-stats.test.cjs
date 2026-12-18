const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {createRequire} = require('node:module');
const {createMusicStats} = require('../electron/services/musicStats.cjs');

const at = value => new Date(value).getTime();
const original = {
  id:'42',provider:'netease',sourceId:'netease-web',title:'天际',artist:'甲 / 乙',
  artists:[{id:'8',name:'甲',cookie:'forbidden'},{id:'9',name:'乙'},{id:'8',name:'甲'}],
  album:'黎明',albumId:'11',playUrl:'https://forbidden',cover:'http://127.0.0.1/forbidden',lyric:'forbidden',
};
function fixture(t) {
  const base = fs.realpathSync(os.tmpdir());
  const dataDir = fs.mkdtempSync(path.join(base,'interlude-listening-'));
  t.after(()=>{
    assert.equal(path.dirname(fs.realpathSync(dataDir)),base);
    assert.ok(path.basename(dataDir).startsWith('interlude-listening-'));
    fs.rmSync(dataDir,{recursive:true,force:true,maxRetries:3});
  });
  let now = at('2026-12-20T12:00:00');
  const restart = () => createMusicStats({dataDir},null,()=>now);
  const service = restart();
  const record = (startMs,ms,sessionId,sequence=1,track=original) =>
    service.record({startMs,endMs:startMs+ms,sessionId,sequence,track});
  return {service,record,restart,dir:path.join(dataDir,'music-stats-v1'),advance:ms=>{now+=ms;},now};
}

test('one play crosses hours, midnight, months and years without duplicating starts',t=>{
  const {record,service,restart} = fixture(t);
  const start = at('2025-12-31T23:59:54');
  assert.equal(record(start,10000,'one').addedMs,10000);
  assert.equal(record(start,10000,'one').addedMs,0);
  assert.equal(record(start+8000,4000,'one',2).addedMs,2000);
  record(at('2026-01-01T00:59:59'),2000,'two');
  const previous = service.summary({period:'day',date:'2025-12-31'});
  assert.equal(previous.hours[23],6000);
  assert.equal(previous.plays,1);
  const next = service.summary({period:'day',date:'2026-01-01'});
  assert.equal(next.hours[0],7000);
  assert.equal(next.hours[1],1000);
  assert.equal(next.plays,1);
  const week = restart().summary({period:'week',date:'2026-01-01'});
  assert.deepEqual([week.start,week.end],['2025-12-29','2026-01-04']);
  assert.deepEqual([week.totalMs,week.activeDays,week.longestStreak,week.plays,week.repeatPlays],[14000,2,2,2,1]);
  assert.equal(week.timeline.length,7);
  assert.equal(week.repeats[0].track.id,'42');
  assert.equal(week.artistCount,2);
  assert.deepEqual(week.artists.map(a=>a.ms),[14000,14000]);
  assert.equal(week.albums[0].plays,2);
  assert.deepEqual(week.peakDay,{date:'2026-01-01',ms:8000});
  assert.equal(week.peakHour,0);
  const year = service.summary({period:'year',date:'2026-01-01'});
  assert.equal(year.timeline.length,12);
  assert.equal(year.timeline[0].ms,8000);
  assert.equal(service.summary({period:'month',date:'2024-02-11'}).timeline.length,29);
  assert.throws(()=>service.summary({period:'month',date:'2025-02-29'}),/日期/);
  assert.throws(()=>service.summary({period:'constructor'}),/周期/);
});

test('daily journals append, compact, survive restart and never retain locations or stream credentials',t=>{
  const {record,service,restart,dir} = fixture(t);
  const start = at('2026-12-08T17:30:00');
  const local = {id:'local-'+'e'.repeat(64),provider:'local',sourceId:'local',title:'私藏',
    artist:'C:\\forbidden\\album.mp3',album:'file:///forbidden',path:'/forbidden/song.mp3',rawCover:'forbidden',
    token:'forbidden',cookie:'forbidden',artists:original.artists};
  record(start,1000,'example');
  const file = path.join(dir,'2026-12-08.jsonl');
  const header = fs.readFileSync(file,'utf8');
  record(start+1000,1000,'example',2);
  assert.ok(fs.readFileSync(file,'utf8').startsWith(header));
  for (let i=3;i<=135;i++) record(start+(i-1)*1000,1000,'example',i);
  record(start+150000,10000,'second',1,local);
  record(start+165000,8000,'third',1,local);
  const data = fs.readFileSync(file,'utf8');
  assert.ok(data.split('\n').length<20);
  assert.doesNotMatch(data,/forbidden|playUrl|cookie|sessionId|sessionToken|http:|127\.0\.0\.1|example/);
  const report = restart().summary({period:'month'});
  assert.equal(report.totalMs,153000);
  assert.equal(report.songs[0].track.id,local.id);
  assert.equal(service.summary({period:'month',sort:'time'}).songs[0].track.id,'42');
  assert.equal(report.repeats[0].plays,2);
  assert.equal(report.plays,3);
  assert.equal(report.albumCount,1);
});

test('clear clips a late heartbeat, keeps unrelated files, and rejects invalid intervals and identities',t=>{
  const {record,service,now,advance,restart,dir} = fixture(t);
  record(now-30000,15000,'first');
  fs.writeFileSync(path.join(dir,'notes.txt'),'other');
  service.clear();
  assert.equal(record(now-15000,10000,'first',2).addedMs,0);
  advance(6000);
  assert.equal(record(now-5000,10000,'first',3).addedMs,5000);
  assert.equal(service.summary().totalMs,5000);
  assert.equal(restart().summary().plays,1);
  assert.equal(restart().record({track:original,sessionId:'late',sequence:1,startMs:now-10000,endMs:now}).addedMs,0);
  assert.equal(fs.readFileSync(path.join(dir,'notes.txt'),'utf8'),'other');
  for (const args of [[now,-100,'event'],[now,70000,'event'],[now,1,'../x'],[now,1,'event',0],
    [now,1,'event',1,{id:'local-invalid',provider:'local',sourceId:'local'}],
    [now,1,'event',1,{id:'12',provider:'external'}]]) assert.throws(()=>record(...args),/片段/);
});

test('a corrupt or unknown daily file is excluded and protected from automatic overwrites',t=>{
  const {service,record,dir,now} = fixture(t);
  service.summary();
  const file = path.join(dir,'2026-12-20.jsonl');
  for (const contents of ['invalid','{"version":7}\n','{"version":1,"day":"2026-12-20"}\n']) {
    fs.writeFileSync(file,contents);
    assert.match(service.summary().warning,/保留/);
    assert.throws(()=>record(now-1000,1000,'one'),/保留/);
    assert.equal(fs.readFileSync(file,'utf8'),contents);
  }
});

test('personal rankings are scoped to the current account, read-only, and never invent play counts',async()=>{
  const file = require.resolve('../electron/services/musicStats.cjs');
  const load = createRequire(file), mod = {exports:{}};
  const calls = [];
  let reply;
  const client = {...load('./musicNetease.cjs'),verifyMusicAccount:async(_auth,check)=>check(),
    neteaseRequest:async (...args)=>{ calls.push(args);return reply(); }};
  new Function('require','module',fs.readFileSync(file,'utf8'))(
    id=>id==='./musicNetease.cjs'?client:load(id),mod);
  const service = mod.exports.createMusicStats({});
  const auth = {cookie:'test-only',profile:{userId:13}};
  const read = (period,check=()=>{})=>service.rank({userId:'13',period},auth,check);
  await assert.rejects(service.rank({userId:'14',period:'week'},auth),/账号/);
  await assert.rejects(service.rank({userId:'13',period:'week'},null),/登录/);
  await assert.rejects(read('month'),/最近一周/);
  assert.equal(calls.length,0);
  const song = {id:41,name:'甲',ar:[{id:22,name:'歌手'}]};
  reply = ()=>({weekData:[{playCount:14,score:89,song}]});
  assert.equal((await read('week')).items[0].playCount,14);
  reply = ()=>({allData:[{score:55,song}]});
  const all = await read('all');
  assert.equal(all.items[0].playCount,null);
  assert.equal(all.items[0].score,55);
  assert.deepEqual(calls,[
    ['/weapi/v1/play/record',{uid:13,type:1},auth.cookie],
    ['/weapi/v1/play/record',{uid:13,type:0},auth.cookie],
  ]);
  let checks = 0;
  await assert.rejects(read('all',()=>{if (++checks>1) throw Error('账号已更换');}),/更换/);
  reply = ()=>{throw Object.assign(Error('denied'),{status:-2});};
  await assert.rejects(read('week'),/隐私/);
  reply = ()=>({weekData:null});
  await assert.rejects(read('week'),/暂未提供/);
});
