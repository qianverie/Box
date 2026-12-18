const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const library = require('../electron/ipc/library.cjs');

const source = readFileSync(require.resolve('../electron/ipc/musicActivity.cjs'), 'utf8');
const minute = 60000;
const auth = userId => ({cookie:'fixture', profile:{userId}});
const song = {mediaType:'music', key:'music::netease-web::42', id:'42'};
const local = {side:'local', liked:true, item:song, userId:'71'};

// Give only the activity module a virtual clock. Timers can start work that
// remains pending across a logout, restore, or stop without delaying the test.
function clock() {
  const timers = new Set();
  let now = 100000000;
  const add = (fn, delay, interval = 0) => {
    const timer = {fn, at:now+delay, interval};
    timers.add(timer);
    return timer;
  };
  const clear = timer => timers.delete(timer);
  async function tick(ms) {
    const end = now + ms;
    while (true) {
      const next = [...timers].sort((a,b) => a.at-b.at)[0];
      if (!next || next.at > end) break;
      now = next.at;
      if (next.interval) next.at += next.interval;
      else clear(next);
      next.fn();
      await new Promise(resolve => setImmediate(resolve));
    }
    now = end;
  }
  return {timers, tick, globals:{Date:{now:() => now}, setTimeout:add, clearTimeout:clear,
    setInterval:(fn, delay) => add(fn,delay,delay), clearInterval:clear}};
}

function setup() {
  const f = {
    ...clock(), account:auth(71), enabled:true, writing:false, main:{id:1}, api:{},
    notes:[], runs:[], scans:[], events:[], records:[], invalidations:0,
  };
  const hearts = {
    status:() => f.status || {enabled:true},
    note:(change, current) => { f.notes.push([change,current.profile.userId]); return true; },
    invalidate:() => { f.invalidations++; if (f.diskFull) throw Error('disk full'); },
    run:async (params, current, check) => {
      f.runs.push(params);
      if (f.run) return f.run(params,check);
      check();
      return {ok:true};
    },
  };
  const services = {
    '../services/musicHeartSync.cjs':{createHeartSync:() => hearts},
    '../services/musicUpdates.cjs':{createMusicUpdates:() => ({
      run:async (params, current, check) => {
        f.scans.push(params);
        if (f.scan) return f.scan(params,check);
        check();
        return {unread:2};
      },
    })},
    '../services/musicStats.cjs':{createMusicStats:() => ({
      record:value => { f.records.push(value); return true; },
      clear:() => ({ok:true}),
    })},
  };
  const target = {exports:{}};
  new Function('require','module', ...Object.keys(f.globals), source)(id => {
    assert.ok(Object.hasOwn(services,id), 'Unexpected service ' + id);
    return services[id];
  },target,...Object.values(f.globals));
  let rows = [];
  const store = {
    dataDir:'fixture', getNeteaseAuth:() => f.account, getFavorites:() => rows,
    upsertFavorite:item => rows = [item], removeFavorite:() => rows = [],
  };
  const handle = (name, fn) => { f.api[name] = fn; };
  f.tasks = target.exports.register(handle,{
    store, getWindow:() => ({webContents:f.main}), modules:{enabled:() => f.enabled},
    windows:{broadcast:(channel,event,except) => f.events.push({channel,event,except})},
    withAccount:fn => {
      const current = f.account;
      return fn(current, () => { if (current !== f.account) throw Error('账号已切换'); });
    },
    isWriting:() => f.writing,
    exclusive:async fn => {
      if (f.writing) throw Error('busy');
      f.writing = true;
      try { return await fn(); } finally { f.writing = false; }
    },
  });
  library.register(handle, {store, musicTasks:f.tasks, filterClean:items => items});
  f.hearts = action => f.api['music:hearts']({action,userId:'71'},f.main);
  return f;
}

test('favorite IPC only attributes edits whose captured user still matches the current account', async () => {
  const f = setup();
  f.tasks.start();
  const add = f.api['favorites:upsert'], remove = f.api['favorites:remove'];
  add(song);
  remove(song.key);
  add({item:song, musicUser:72});
  remove({key:song.key, musicUser:'72'});
  f.account.stale = true;
  add({item:song, musicUser:71});
  f.account = null;
  remove({key:song.key, musicUser:'71'});
  f.account = auth(71);
  add({item:{...song,mediaType:'comic'},musicUser:71});
  assert.deepEqual(f.notes,[]);
  await f.tick(2000);
  assert.deepEqual(f.runs,[]);
  add({item:song,musicUser:'71'});
  remove({key:song.key,musicUser:71});
  assert.deepEqual(f.notes, [[local,71],[{...local,liked:false,userId:71},71]]);
});

test('rapid heart changes coalesce, wait for a writer, and do not follow a new login', async () => {
  const f = setup();
  f.tasks.start();
  f.tasks.note(local);
  await f.tick(1000);
  f.tasks.note({side:'cloud',id:'42',liked:false});
  await f.tick(1499);
  assert.equal(f.runs.length,0);
  f.writing = true;
  await f.tick(1);
  f.writing = false;
  await f.tick(4999);
  assert.equal(f.runs.length,0);
  await f.tick(1);
  assert.deepEqual(f.runs,[{action:'sync',userId:'71'}]);
  f.tasks.note(local);
  f.account = auth(72);
  await f.tick(1500);
  assert.equal(f.runs.length,1);
  f.tasks.note({...local,userId:72});
  f.tasks.accountChanged();
  await f.tick(1500);
  assert.equal(f.runs.length,1);
});

test('one pair of periodic clocks respects opt-in and stop clears every timer and blocks new work', async () => {
  const f = setup();
  f.tasks.start();
  f.tasks.start();
  assert.equal(f.timers.size,2);
  await f.tick(89999);
  assert.equal(f.runs.length,0);
  await f.tick(1);
  assert.equal(f.runs.length,1);
  assert.deepEqual(f.scans.map(p => p.action),['list','refresh']);
  await f.tick(14*minute);
  assert.equal(f.runs.length,1);
  await f.tick(5*minute);
  assert.equal(f.runs.length,2);
  for (const status of [{enabled:false},{enabled:true,paused:true},{enabled:true,needsConfirmation:true}]) {
    f.status = status;
    f.tasks.note(local);
    await f.tick(1500);
  }
  assert.equal(f.runs.length,2);
  f.status = {enabled:true};
  f.tasks.note(local);
  f.tasks.stop();
  assert.equal(f.timers.size,0);
  f.tasks.note(local);
  await f.tick(180*minute);
  assert.equal(f.runs.length,2);
  assert.equal(f.scans.length,2);
  assert.equal(f.notes.length,4);
  await assert.rejects(f.hearts('sync'),/关闭/);
});

test('restore, account change and stop invalidate in-flight work before its next write', async () => {
  for (const action of ['invalidate','accountChanged','stop']) {
    const f = setup();
    let finish, wrote = false;
    const gate = new Promise(resolve => { finish = resolve; });
    f.run = async (_,check) => { await gate; check(); wrote = true; return {}; };
    const pending = f.hearts('sync');
    f.tasks[action]();
    finish();
    await assert.rejects(pending,/变化/);
    assert.equal(wrote,false);
    assert.equal(f.invalidations,Number(action === 'invalidate'));
  }
  const f = setup();
  f.diskFull = true;
  assert.throws(() => f.tasks.invalidate(), /未能安全暂停/);
});

test('status, cancel and disable bypass an outstanding write while other mutations remain exclusive', async () => {
  const f = setup();
  f.tasks.start();
  f.tasks.note(local);
  let finish;
  const gate = new Promise(resolve => { finish = resolve; });
  f.run = async ({action}) => {
    if (action !== 'sync') return {};
    await gate;
    return {localChanged:true,cloudChanged:true};
  };
  const pending = f.hearts('sync');
  await assert.rejects(f.hearts('enable'), /busy/);
  for (const action of ['status','cancel','disable']) await f.hearts(action);
  assert.equal(f.writing,true);
  finish();
  await pending;
  await f.tick(1500);
  assert.deepEqual(f.runs.map(p => p.action),['sync','status','cancel','disable']);
  assert.ok(f.events.some(({event}) => event.type==='refresh' && event.section==='favorites'));
  assert.ok(f.events.some(({event,except}) => event.type==='music-cloud-changed' && except===f.main));
});

test('only the current main webContents may report listening time', () => {
  const f = setup();
  const record = f.api['music:statsRecord'];
  const data = {seconds:12};
  const old = f.main;
  for (const sender of [null,undefined,{id:1},{id:2}]) assert.throws(() => record(data,sender),/主窗口/);
  assert.deepEqual(f.records,[]);
  assert.equal(record(data,old),true);
  f.main = {id:3};
  assert.throws(() => record(data,old),/主窗口/);
  assert.equal(record(data,f.main),true);
  assert.deepEqual(f.records,[data,data]);
  f.api['music:statsClear']();
  assert.deepEqual(f.events.at(-1).event,{type:'music-stats-changed'});
});
