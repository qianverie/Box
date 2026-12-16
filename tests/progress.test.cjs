const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { AppStore } = require('../electron/services/store.cjs');
const { createProgress, chapterMatch } = require('../electron/services/progress.cjs');
const { snapshot, commit } = require('../electron/services/progressJournal.cjs');
const { sourceKey } = require('../electron/services/workIdentity.cjs');

function seed(t, type = 'video') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'box-progress-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const store = new AppStore(dir);
  const item = { sourceId:'gone', detailUrl:'https://old.invalid/a', title:'作品', category:type === 'video' ? 'anime' : type };
  if (type !== 'video') item.mediaType = type;
  const key = item.key = sourceKey(type, item);
  const target = {...item, sourceId:'new', sourceName:'新站', detailUrl:'https://new.invalid/b'};
  const next = sourceKey(type, target);
  const history = {...item, episodeName:'第2章', chapterIndex:1, episodeIndex:1, currentTime:123, pageIndex:6, scrollRatio:0.6};
  const music = {key:'song', mediaType:'music', title:'music'};
  store.importBackup({version:2, history:[history], favorites:[{...item,status:'completed'},music],
    animePrefs:type === 'video' ? {[key]:{speed:1.25}} : {}});
  const chapters = ['序言','第1章','第2章'].map((name,i) => ({name,url:'u'+i}));
  const responses = {
    sources: [{id:'new'}],
    search: [{sourceId:'new',items:[target]}],
    detail: {roads:[{name:'新线路', episodes:chapters}], chapters},
    content: {ok:true,pages:[1,2,3],text:'正文'},
  };
  function invoke(channel) {
    if (/sourcesList|sources:list/.test(channel)) return responses.sources;
    if (channel.endsWith('searchAll')) return responses.search;
    if (channel === 'anime:resolveStream') return responses.stream || {ok:true,playUrl:'media'};
    if (channel.endsWith('details')) return responses.detail;
    if (/pages|chapterContent/.test(channel)) return responses.content;
    throw Error(channel);
  }
  const p = createProgress(store, invoke, 100);
  const search = () => p.search({key});
  async function plan() {
    const {token} = await search();
    const {previewId,options} = await p.preview({token,index:0});
    return {token,previewId,index:options[0].match,road:0};
  }
  return { p, store, dir, key, next, target, responses, plan, search, music, invoke };
}

for (const type of ['video','comic','novel']) {
  test(type + ' legacy record, removed host, shifted chapters, backup import and undo',async t => {
    const {p,store,key,next,plan,music,dir} = seed(t,type);
    const before = snapshot(store);
    const request = await plan();
    assert.equal(request.index,2);
    assert.equal(await p.apply(request),next);
    const after = snapshot(store);
    const h = after.history[0];
    assert.equal(h.key,next);
    assert.equal(after.favorites[0].workId,h.workId);
    assert.ok(h.workId);
    assert.equal(after.favorites[0].status,'completed');
    assert.deepEqual(after.favorites[1],music);
    if (type === 'video') {
      assert.equal(h.currentTime,123);
      assert.equal(h.episodeIndex,2);
      assert.equal(h.roadName,'新线路');
      assert.equal(store.getAnimePref(next).speed,1.25);
    } else {
      assert.equal(h.chapterIndex,2);
      if (type === 'comic') assert.equal(h.pageIndex,2);
      else assert.equal(h.scrollRatio,0.6);
    }
    const restored = new AppStore(path.join(dir,'other'));
    restored.importBackup(JSON.parse(JSON.stringify(store.exportBackup())));
    assert.deepEqual(snapshot(restored),after);
    restored.upsertHistory({...h,workId:undefined});
    assert.equal(restored.getHistory()[0].workId,h.workId);
    assert.ok(p.canUndo(next));
    p.undo(next);
    assert.deepEqual(snapshot(store),before);
    assert.ok(!p.canUndo(next));
    assert.equal(store.getFavorites()[0].key,key);
  });
}

test('missing, ambiguous, special and reordered chapters are never guessed by position',async () => {
  const list = names => names.map(name=>({name}));
  assert.equal(chapterMatch('第02集', list(['SP2','EP2'])),1);
  assert.equal(chapterMatch('第2集',list(['第1集','第3集'])),-1);
  assert.equal(chapterMatch('第2话',list(['第2话','第2话'])),-1);
  assert.equal(chapterMatch('第2章 上',list(['第2章 下'])),-1);
  const {locateChapter} = await import('../src/core/locateChapter.mjs');
  assert.equal(locateChapter(list(['b','a']),{chapterIndex:0,episodeName:'a'}),1);
  assert.equal(locateChapter(list(['b']),{chapterIndex:0,episodeName:'a'}),-1);
});

test('timeout, empty results, blocked or empty catalog, wrong host, invalid selections',async t=>{
  const {p,store,key,responses,plan,search} = seed(t);
  const before = snapshot(store);
  const groups = responses.search;
  responses.search = new Promise(()=>{});
  await assert.rejects(search(),/超时/);
  responses.search = [];
  assert.deepEqual((await search()).candidates,[]);
  responses.search = groups;
  const detail = responses.detail;
  for (const bad of [{blocked:true},{roads:[]},{...detail,resolvedSourceId:'other'}]) {
    responses.detail = bad;
    await assert.rejects(plan());
  }
  responses.detail = detail;
  const request = await plan();
  await assert.rejects(p.apply({...request,index:-1}));
  await p.search({key});
  await assert.rejects(p.apply(request),/失效/);
  assert.deepEqual(snapshot(store),before);
});

test('already existing target and progress changes during preview are preserved',async t=>{
  const {p,store,next,plan,key} = seed(t);
  const request = await plan();
  store.upsertHistory({...store.getHistory()[0], currentTime:789});
  await assert.rejects(p.apply(request),/变化/);
  assert.equal(store.getHistory()[0].currentTime,789);
  store.upsertHistory({key:next});
  await assert.rejects(plan(),/已有/);
  assert.equal(store.getHistory().length,2);
  store.removeHistory(next);
  const newer = await plan();
  store.removeFavorite(key);
  await assert.rejects(p.apply(newer),/变化/);
});

test('unavailable content or disabled source aborts before changing the original',async t=>{
  for (const type of ['novel','comic']) {
    const {p,store,plan,responses} = seed(t,type);
    const request = await plan();
    const before = snapshot(store);
    responses.content = {ok:true,text:' ',pages:[]};
    await assert.rejects(p.apply(request));
    responses.content = {ok:true,text:'ok',pages:[1]};
    responses.sources[0].enabled = false;
    await assert.rejects(p.apply(request),/停用/);
    assert.deepEqual(snapshot(store),before);
  }
});

test('undo protects unrelated items and refuses to overwrite later reading',async t=>{
  const {p,store,next,plan} = seed(t,'novel');
  await p.apply(await plan());
  store.upsertFavorite({key:'other'});
  p.undo(next);
  assert.equal(store.getFavorites()[0].key,'other');
  await p.apply(await plan());
  store.upsertHistory({...store.getHistory()[0],scrollRatio:0.85});
  assert.throws(()=>p.undo(next),/变化/);
  assert.equal(store.getHistory()[0].scrollRatio,0.85);
});

test('interrupted writes at each stage roll back without data loss',async t=>{
  for (const failAt of [1,2,3,4]) {
    const {store,dir,p,plan} = seed(t);
    const before = snapshot(store);
    const write = store._writeJson.bind(store);
    let calls = 0;
    store._writeJson = (...args) => {
      if (++calls === failAt) throw Error('disk full');
      write(...args);
    };
    await assert.rejects(p.apply(await plan()));
    assert.deepEqual(snapshot(store),before);
    assert.deepEqual(snapshot(new AppStore(dir)),before);
  }
});

test('persistent write failure blocks later writes until restart replays the journal',t=>{
  const {store,dir}=seed(t);
  const before = snapshot(store);
  const write = store._writeJson.bind(store);
  let count = 0;
  store._writeJson = (...args) => {
    if (++count >= 3) throw Error('disk unavailable');
    write(...args);
  };
  assert.throws(()=>commit(store,before,{...before,favorites:[]},null),/重启/);
  store._writeJson = write;
  assert.throws(()=>store.clearHistory(),/暂停/);
  assert.deepEqual(snapshot(new AppStore(dir)),before);
});

test('corrupted data stops migration without silently converting the file to an empty list',async t=>{
  const {store,search}=seed(t);
  fs.writeFileSync(store.files.history,'[{');
  await assert.rejects(search());
  assert.equal(fs.readFileSync(store.files.history,'utf8'),'[{');
});
test('forced process exit after changing favorites restores all records at startup', t => {
  const { spawnSync } = require('node:child_process');
  const { store,dir } = seed(t);
  const before = snapshot(store);
  const result = spawnSync(process.execPath, ['-e', `
    const { AppStore } = require('./electron/services/store.cjs');
    const { snapshot, commit } = require('./electron/services/progressJournal.cjs');
    const store = new AppStore(process.argv[1]);
    const before = snapshot(store);
    const write = store._writeJson.bind(store);
    store._writeJson = (file,data) => {
      write(file,data);
      if (file === store.files.favorites) process.exit(71);
    };
    commit(store,before,{...before,favorites:[],history:[]},null);
  `, dir], { cwd:path.resolve(__dirname,'..'), windowsHide:true, timeout:10000 });
  assert.equal(result.status,71);
  assert.equal(store.getFavorites().length,0);
  assert.deepEqual(snapshot(new AppStore(dir)),before);
  assert.deepEqual(snapshot(new AppStore(dir)),before);
});

test('migrating a favorite with no history creates no fictitious progress',async t=>{
  const {p,store,plan,next} = seed(t,'comic');
  store.clearHistory();
  const request = await plan();
  await p.apply({...request,index:0});
  assert.equal(store.getHistory().length,0);
  assert.equal(store.getFavorites()[0].key,next);
});

test('source change and a competing preview invalidate pending content verification',async t=>{
  const {p,store,responses,plan} = seed(t,'novel');
  const before = snapshot(store);
  const request = await plan();
  let finish;
  responses.content = new Promise(resolve=>{finish=resolve;});
  const pending = p.apply(request);
  await plan();
  finish({ok:true,text:'ok'});
  await assert.rejects(pending,/失效/);
  const next = await plan();
  responses.sources[0].name = 'changed';
  await assert.rejects(p.apply(next),/变化/);
  assert.deepEqual(snapshot(store),before);
});

test('missing chapter requires a manual selection, duplicate titles stay separate',async t=>{
  const {p,store,responses,search,target} = seed(t,'novel');
  responses.search[0].items.push({...target,detailUrl:'https://other.invalid/b'});
  responses.detail.chapters = [{name:'序章',url:'u1'},{name:'新章',url:'u2'}];
  const {token,candidates} = await search();
  assert.equal(candidates.length,2);
  const {options,previewId} = await p.preview({token,index:1});
  assert.equal(options[0].match,-1);
  await assert.rejects(p.apply({token,previewId,road:0,index:-1}));
  await p.apply({token,previewId,road:0,index:1});
  assert.equal(store.getHistory()[0].episodeName,'新章');
  assert.equal(store.getHistory()[0].detailUrl,'https://other.invalid/b');
});


test('a catalogue alone cannot replace playback progress when stream resolution fails',async t=>{
  const {p,store,responses,plan} = seed(t);
  responses.stream = {ok:false};
  const before = snapshot(store);
  await assert.rejects(p.apply(await plan()),/无法解析/);
  assert.deepEqual(snapshot(store),before);
});
