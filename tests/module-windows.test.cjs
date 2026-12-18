const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { ModuleWindows, fitBounds, snapToEdge } = require('../electron/services/moduleWindows.cjs');

const area = { x:-1440, y:24, width:1440, height:876 };
test('restores off-screen rectangles to a smaller display with negative coordinates', () => {
  const huge = { x:3400, y:-900, width:3100, height:1580 };
  assert.deepEqual(fitBounds(area, huge, 'novel', false).bounds, area);
  const tiny = { x:0, y:0, width:620, height:456 };
  const fitted = fitBounds(tiny, null, 'video', false);
  assert.deepEqual(fitted.bounds, tiny);
  assert.equal(fitted.minWidth, tiny.width);
  const music = fitBounds(area, {width:NaN}, 'music', true);
  assert.equal(music.bounds.y + music.bounds.height, 852);
  assert.equal(music.bounds.x + music.bounds.width/2, -720);
});

test('edge snapping respects taskbar offsets, ignores deliberate gaps and only moves near edges', () => {
  const docked = fitBounds(area, null, 'comic', true, true).bounds;
  assert.equal(docked.x + docked.width, -24);
  assert.deepEqual(snapToEdge(area, docked), {x:docked.x, y:docked.y});
  assert.deepEqual(snapToEdge(area, {x:-476,y:30,width:480,height:500}), {x:-480,y:24});
  assert.deepEqual(snapToEdge(area, {x:-1446,y:407,width:480,height:500}), {x:-1440,y:400});
});

class Window extends EventEmitter {
  constructor(bounds = area) {
    super();
    this.bounds = bounds;
    this.messages = [];
    this.webContents = Object.assign(new EventEmitter(), {
      isDestroyed: () => this.dead,
      send: (name, event) => this.messages.push([name, event]),
    });
  }
  getBounds() { return this.bounds; }
  getNormalBounds() { return this.bounds; }
  setBounds(bounds) { this.bounds = bounds; }
  setMinimumSize() {}
  isFullScreen() { return false; }
  isMinimized() { return false; }
  isMaximized() { return false; }
  isDestroyed() { return !!this.dead; }
  show() { this.shown = true; }
  showInactive() { this.show(); }
  hide() { this.shown = false; }
  focus() { this.focused = true; }
  destroy() { this.dead = true; this.emit('closed'); }
}

function setup(t) {
  const main = new Window();
  const config = { enabled:() => true };
  const screen = Object.assign(new EventEmitter(), {getDisplayMatching:() => ({workArea:area})});
  const manager = new ModuleWindows({
    store:{dataDir:__dirname, _writeJson:(_,value) => { main.saved = structuredClone(value); }},
    screen, modules:config, getWindow:() => main, showMain:() => main.show(),
    create:bounds => new Window(bounds), load:async () => {},
  });
  t.after(() => manager.closeAll());
  const send = (action, id, data) => manager.command({action,id,data}, main.webContents);
  async function launch(id, activate = true) {
    const startup = send('prepare',id);
    const win = manager.entries.get(id).win;
    const child = (action,data) => manager.command({action,id,data},win.webContents);
    const waiting = child('receive');
    assert.ok(await startup);
    const snapshot = {domain:id,page:'library',state:{text:'private text'}};
    assert.ok(send('commit',id,snapshot));
    assert.deepEqual(await waiting,snapshot);
    if (activate) child('ready');
    return {child,win};
  }
  return {main,manager,send,launch,config};
}

test('only the main window can start one instance of an enabled built-in', async t => {
  const {send,manager,launch,config} = setup(t);
  assert.throws(() => manager.command({action:'prepare',id:'novel'}, {}), /未知窗口/);
  assert.throws(() => send('prepare','local-extra'), /不能独立/);
  const {win,child} = await launch('novel');
  assert.equal(send('prepare','novel'), false);
  assert.equal(manager.entries.size,1);
  assert.ok(win.focused);
  assert.equal(manager.owner(win.webContents),win);
  child('return',{domain:'comic'});
  assert.ok(!win.dead);
  config.enabled = () => false;
  manager.reconcile();
  assert.ok(win.dead);
  assert.throws(() => send('prepare','comic'),/不能独立/);
});

test('native close waits for latest chapter, stores geometry only, and does not orphan children', async t => {
  const {main,manager,launch} = setup(t);
  const {win,child} = await launch('novel');
  child('compact', true);
  const small = win.getBounds();
  child('compact', false);
  assert.ok(win.getBounds().width > small.width);
  win.emit('close', { preventDefault() {} });
  assert.equal(win.messages.at(-1)[1].type,'recall');
  const snapshot = {domain:'novel',detail:{context:{chapterIndex:7}}};
  child('return', snapshot);
  assert.ok(win.dead && main.shown);
  assert.deepEqual(main.messages.at(-1)[1].snapshot, snapshot);
  assert.equal(manager.entries.size,0);
  assert.equal(main.saved['novel-mini'].width, small.width);
  assert.doesNotMatch(JSON.stringify(main.saved),/chapterIndex|private text/);
});

test('boss hide keeps windows alive and media commands only come from music', async t => {
  const {main,manager,launch} = setup(t);
  const music = await launch('music');
  const video = await launch('video');
  let muted = false;
  main.webContents.setAudioMuted = value => {muted=value};
  main.webContents.isAudioMuted = () => muted;
  manager.hide();
  assert.ok(muted);
  assert.equal(main.messages.at(-1)[0],'app:bossHide');
  assert.equal(music.win.shown,false);
  assert.equal(video.win.messages.at(-1)[0],'app:bossHide');
  manager.restore();
  assert.ok(music.win.shown && video.win.shown);
  assert.equal(muted,false);
  assert.equal(main.messages.at(-1)[0],'app:bossRestore');
  const delivered=main.messages.length;
  video.child('audio','toggle');
  video.child('enqueueNext',{id:'wrong'});
  assert.equal(main.messages.length,delivered);
  music.child('enqueueNext',{id:'next'});
  assert.deepEqual(main.messages.at(-1),['windows:event',{type:'enqueueNext',data:{id:'next'}}]);
  music.child('audio','toggle');
  assert.deepEqual(main.messages.at(-1),['app:audioAction','toggle']);
  manager.closeAll();
  assert.ok(video.win.dead && music.win.dead);
  assert.ok(!main.shown);
});

test('startup failure returns the unconsumed snapshot and a later crash frees the slot', async t => {
  const {main,manager,launch} = setup(t);
  const first = await launch('video',false);
  first.win.webContents.emit('render-process-gone');
  assert.equal(main.messages.at(-1)[1].snapshot.page,'library');
  assert.equal(manager.entries.size,0);
  const second = await launch('video');
  second.win.webContents.emit('render-process-gone');
  assert.equal(main.messages.at(-1)[1].failed,true);
  assert.equal(main.messages.at(-1)[1].snapshot,undefined);
  assert.equal(manager.entries.size,0);
});

test('failure loading the window never takes ownership of the original view', async t => {
  const {manager,send} = setup(t);
  manager.load = async () => { throw Error('fixture load failure'); };
  assert.equal(await send('prepare','music'), false);
  assert.equal(manager.entries.size,0);
});

test('popup dragging writes no bounds until release, and fractional DPI never accumulates rounding across snaps', async t => {
  const {manager, launch} = setup(t);
  const {win, child} = await launch('music');
  const requested = win.getBounds();
  const writes = [];
  win.setBounds = bounds => {
    writes.push(bounds);
    win.bounds = { ...bounds, width:bounds.width + 2, height:bounds.height + 1, x:bounds.x - 1 };
    win.emit('moved');
  };
  for (let i = 0; i < 30; i++) {
    win.bounds = { ...win.bounds, width:requested.width + (i % 2 ? 2 : 0), x:area.x + 9 };
    win.emit('move');
    assert.equal(writes.length, i);
    win.emit('moved');
    assert.equal(writes.length, i + 1);
    assert.equal(writes[i].x, area.x);
    assert.equal(writes[i].width, requested.width);
    assert.equal(writes[i].height, requested.height);
  }
  win.emit('moved');
  assert.equal(writes.length, 30);
  win.bounds = { ...win.bounds, width:810, height:590, x:area.x + 4 };
  win.emit('moved');
  assert.equal(writes.at(-1).width, 810);
  assert.equal(writes.at(-1).height, 590);
  child('dock');
  assert.equal(writes.at(-1).width, 810);
  assert.equal(writes.at(-1).height, 590);
  manager.closeAll();
  assert.equal(manager.saved.music.width, 810);
  assert.equal(manager.saved.music.height, 590);
});

test('only the music popup can relay supported controls with valid values', async t => {
  const {main,launch} = setup(t);
  const music = await launch('music');
  const comic = await launch('comic');
  const before = main.messages.length;
  comic.child('music-control', {action:'toggle'});
  for (const data of [null, {}, {action:'unknown'}, {action:'seek',value:Infinity},
    {action:'volume',value:1.02}, {action:'seek',value:-1}, {action:'volume',value:'0.8'}]) {
    music.child('music-control', data);
  }
  assert.equal(main.messages.length, before);
  for (const data of [{action:'volume',value:0}, {action:'volume',value:1}, {action:'seek',value:42.5}]) {
    music.child('music-control', data);
    assert.deepEqual(main.messages.at(-1), ['windows:event',{type:'music-control',data}]);
  }
  music.child('music-control',{action:'next',value:'discard'});
  assert.deepEqual(main.messages.at(-1), ['windows:event',{type:'music-control',data:{action:'next',value:undefined}}]);
});

test('music queue, EQ, quality and offset commands validate popup data and discard stream secrets', async t => {
  const {main,launch} = setup(t);
  const {child} = await launch('music');
  const before = main.messages.length;
  for (const [action,value] of [
    ['quality','hi-res'],['eqPreset','custom'],['eqBand',{index:5,gain:0}],
    ['eqBand',{index:1,gain:12.5}],['eqBand',{index:0,gain:NaN}],
    ['lyricOffset',-10001],['lyricOffset',0.5],['queueAppend',{title:'invalid'}],
    ['queueAppend',{id:'0',title:'zero'}],['queueAppend',{id:'1',sourceId:'third-party',title:'invalid'}],
    ['queueAppend',[{id:'1',title:'song'},null]],['queueRemove',-1],['queueMove',{from:1,to:0.1}],
  ]) child('music-control',{action,value});
  assert.equal(main.messages.length,before);
  for (const [action,value] of [
    ['quality','lossless'],['eqPreset','vocal'],['eqBand',{index:4,gain:-12}],
    ['lyricOffset',-10000],['queueRemove',0],['queueMove',{from:1,to:0}],['queueClear'],['recentClear'],
  ]) {
    child('music-control',{action,value});
    assert.deepEqual(main.messages.at(-1)[1],{type:'music-control',data:{action,value}});
  }
  child('music-control',{action:'queueAppend',value:{id:'5',title:'song',playUrl:'secret',
    cookie:'secret',artists:[{id:'6',name:'artist',cookie:'secret'}]}});
  assert.deepEqual(main.messages.at(-1)[1].data.value,{id:'5',title:'song',artists:[{id:'6',name:'artist'}]});
});

test('radio and bulk queue commands validate the sender, local IDs and batch boundaries',async t => {
  const {main,launch} = setup(t);
  const {child} = await launch('music');
  const other = await launch('comic');
  const local = {id:'local-'+'a'.repeat(64),provider:'local',sourceId:'local',title:'本地歌曲'};
  const track = {id:'102',title:'在线歌曲'};
  const dirty = {...local,cookie:'secret',path:'C:\\secret\\song.mp3',playUrl:'secret',cover:'file:///secret'};
  const before = main.messages.length;
  const start = {action:'startRadio',value:{userId:'42',tracks:[track],index:0}};
  other.child('music-control',start);
  for (const [action,value] of [
    ['queueRemoveMany',[]],['queueRemoveMany',[0,1.1]],['queueRemoveMany',[-1]],
    ['queueAppend',{...local,id:'local-a'}],['queueAppend',{...local,provider:'netease'}],
    ['startRadio',{userId:'42',tracks:[local]}],['startRadio',{userId:'42',tracks:[track],index:1}],
    ['startRadio',{userId:'0',tracks:[track]}],['startRadio',{userId:'wrong',tracks:[track]}],
  ]) child('music-control',{action,value});
  child('play',[{...local,id:'local-../secret'}]);
  assert.equal(main.messages.length,before);
  for (const data of [start,{action:'queueRemoveMany',value:[3,0,1]},
    {action:'stopRadio',value:undefined},{action:'retryRadio',value:undefined}]) {
    child('music-control',data);
    assert.deepEqual(main.messages.at(-1)[1].data,data);
  }
  child('music-control',{action:'queueAppend',value:[dirty,track]});
  assert.deepEqual(main.messages.at(-1)[1].data.value,[local,track]);
  child('play',[dirty,[track,dirty],1]);
  assert.deepEqual(main.messages.at(-1)[1].data,[local,[track,local],1]);
  child('enqueueNext',dirty);
  assert.deepEqual(main.messages.at(-1)[1].data,local);
});
