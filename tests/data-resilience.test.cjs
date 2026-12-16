const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { AppStore } = require('../electron/services/store.cjs');
const { RuleUpdates } = require('../electron/services/ruleUpdates.cjs');

function fixture(t) {
  const root = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(root, 'box-p7-data-'));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(dir)),root);
    fs.rmSync(dir,{recursive:true,force:true});
  });
  const store = new AppStore(dir);
  store.upsertFavorite({key:'old'});
  store.upsertHistory({key:'old'});
  return {store,dir};
}
const picked = {fromFile:true};

test('reject unrelated, future and malformed backups before the first data write', t => {
  const {store}=fixture(t);
  const valid=store.exportBackup();
  const before=fs.readFileSync(store.files.favorites);
  for (const bad of [null, {}, {history:[],favorites:[]}, {...valid,app:'other'}, {...valid,version:99},
      {...valid,history:[null]}, {...valid,sources:[null]}, {...valid,settings:{customBlockDomains:{}}},
      {...valid,animePrefs:{key:3}}, {...valid,novelSources:[false]}]) {
    assert.throws(()=>store.importBackup(bad,picked),/备份/);
    assert.deepEqual(fs.readFileSync(store.files.favorites),before);
  }
});

test('a failed backup import restores all earlier writes, settings and previously absent files', t => {
  const {store,dir}=fixture(t);
  const old=store.exportBackup();
  const next={...old, history:[],favorites:[],settings:{adBlockEnabled:false},
    animePrefs:{new:{speed:2}}, comicSources:[{id:'demo'}], musicPlaylists:[{name:'p'}]};
  const write=store._writeJson.bind(store);
  for(const fail of ['sources','favorites','history','settings','animePrefs','comicSources','novelSources','musicSources','platforms','iptvSources','musicPlaylists']){
    store._writeJson=(file,value)=>{
      if(file===store.files[fail]) throw Error('disk full');
      write(file,value);
    };
    assert.throws(()=>store.importBackup(next,picked),/disk full/);
    assert.equal(store.networkSettings.adBlockEnabled,true);
    assert.deepEqual(store.getFavorites(),old.favorites);
    assert.deepEqual(store.getHistory(),old.history);
    assert.equal(fs.existsSync(store.files.comicSources),false);
    assert.equal(fs.readdirSync(store.dataDir).some(f=>f.endsWith('.restore')||f==='data-pending.json'),false);
  }
  store._writeJson=write;
  store.importBackup(next,picked);
  const reopened=new AppStore(dir);
  assert.equal(reopened.networkSettings.adBlockEnabled,false);
  assert.equal(reopened.getHistory().length,0);
  assert.deepEqual(reopened.getJsonList('musicPlaylists'),next.musicPlaylists);
});

test('a process exit between backup writes restores the original files before startup defaults', t => {
  const {dir,store}=fixture(t);
  const child=spawnSync(process.execPath,['-e',`
    const {AppStore}=require(process.argv[1]);
    const s=new AppStore(process.argv[2]);
    const save=s._writeJson.bind(s);
    s._writeJson=(p,v)=>{save(p,v);if(p===s.files.settings)process.exit(73)};
    s.importBackup({...s.exportBackup(),favorites:[],history:[],settings:{theme:'light'}},{fromFile:true});
  `,require.resolve('../electron/services/store.cjs'),dir],{windowsHide:true});
  assert.equal(child.status,73,child.stderr.toString());
  assert.deepEqual(JSON.parse(fs.readFileSync(store.files.history,'utf8')),[]);
  assert.ok(fs.existsSync(path.join(store.dataDir,'data-pending.json')));
  for(let i=0;i<2;i++){
    const restored=new AppStore(dir);
    assert.equal(restored.getHistory()[0].key,'old');
    assert.equal(restored.getFavorites()[0].key,'old');
    assert.equal(restored.getSettings().theme,undefined);
  }
});

test('preserve truncated data and non-list download indexes before fallback writes',t=>{
  const {store,dir}=fixture(t);
  const bad={history:'[{"key":"recover',favorites:'[null]',settings:'{"theme":',downloads:'{}',sources:'[null]'};
  for(const [key,text] of Object.entries(bad)) fs.writeFileSync(store.files[key],text);
  const next=new AppStore(dir);
  next.upsertFavorite({key:'new'});
  next.upsertHistory({key:'new'});
  assert.deepEqual(next.getDownloads(),[]);
  assert.ok(next.getSources().length);
  const saved=fs.readdirSync(store.dataDir).filter(f=>f.endsWith('.damaged'))
    .map(f=>fs.readFileSync(path.join(store.dataDir,f),'utf8'));
  assert.deepEqual(saved.sort(),Object.values(bad).sort());
});

test('a failed rule update keeps the last successful rollback usable after restart',async t=>{
  const {store,dir}=fixture(t);
  const source=store.getSources().find(s=>s.id==='moonci');
  const rules=new RuleUpdates(store);
  async function apply(version){
    const preview=await rules.check(JSON.stringify({schema:1,sources:[{...source,version}]}));
    return rules.apply(preview.token);
  }
  await apply('81.1');
  const write=store._writeJson.bind(store);
  store._writeJson=(p,v)=>{if(p===store.files.sources)throw Error('disk full');write(p,v)};
  await assert.rejects(apply('81.2'),/disk full/);
  const reopened=new RuleUpdates(new AppStore(dir));
  assert.ok(reopened.status().canRollback);
  assert.equal(reopened.rollback().find(s=>s.id===source.id).version,source.version);
});

test('clearing video history removes legacy video keys and preserves comic and novel progress',t=>{
  const {store}=fixture(t);
  for(const mediaType of ['video','comic','novel'])store.upsertHistory({key:mediaType,mediaType});
  assert.deepEqual(store.clearHistory('video').map(h=>h.key),['novel','comic']);
  assert.deepEqual(store.getHistory().map(h=>h.key),['novel','comic']);
});
