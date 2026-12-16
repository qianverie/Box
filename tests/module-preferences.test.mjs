import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppStore } from '../electron/services/store.cjs';
import { ModulePreferences, builtins, webManifest } from '../electron/services/modulePreferences.cjs';
import { mountIpc } from '../electron/ipc/index.cjs';
import { configuredRegistry } from '../src/core/modulePolicy.mjs';
import { initialRoute, navigate } from '../src/core/navigation.mjs';

const bundled = builtins.map(id => ({
  ...JSON.parse(fs.readFileSync(new URL('../src/modules/'+id+'/module.json',import.meta.url),'utf8')),
  load: () => assert.fail('must not eagerly run modules'),
}));
const example = {schema:'interlude.web/v1',id:'local-test',name:'测试',url:'https://example.invalid/',version:'1.0.0'};
const registry = m => configuredRegistry(bundled,m.state.local,m.state.prefs,()=>{},null);

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'module-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const store = new AppStore(dir);
  const modules = new ModulePreferences(store);
  const update = (action,id,value) => modules.update({action,id,value});
  return { store, modules, update };
}

test('settings survive restart, hidden entries stay accessible and disabled entries cannot launch',t=>{
  const {store,update} = setup(t);
  update('move','comic',-1);
  update('hidden','comic',true);
  update('disabled','video',true);
  update('preferred','novel',true);
  update('landing','novel','library');
  const r = registry(new ModulePreferences(store));
  assert.equal(r.preferred.id,'novel');
  assert.equal(navigate(r,initialRoute,r.preferred.id).pages.novel,'library');
  assert.equal(r.list[0].id,'comic');
  assert.ok(!r.visible.some(m=>m.id==='comic'));
  assert.equal(navigate(r,initialRoute,'comic').domain,'comic');
  assert.equal(navigate(r,initialRoute,'video'),initialRoute);
  assert.equal(r.searchTarget('video'),undefined);
  assert.equal(r.searchTarget('welcome').id,'comic');
  assert.ok(!r.sourceManagers.some(m=>m.id==='video'));
});

test('all off supports recovery, bad landing is ignored and reset preserves library',t=>{
  const {store,modules,update} = setup(t);
  store.upsertHistory({ key:'h' });
  update('landing','comic','unknown');
  assert.equal(registry(modules).get('comic').landing,'discover');
  for(const id of builtins) update('disabled',id,true);
  assert.equal(registry(modules).preferred,undefined);
  assert.equal(registry(modules).searchTarget('welcome'),undefined);
  update('reset');
  assert.deepEqual(registry(modules).visible.map(m=>m.id),builtins);
  assert.equal(store.getHistory()[0].key,'h');
});

test('local manifests are opt in, removable and excluded from backups',t=>{
  const {store,modules,update} = setup(t);
  modules.install(example);
  assert.ok(!registry(modules).get(example.id));
  assert.throws(()=>modules.install(example));
  update('disabled',example.id,false);
  assert.equal(registry(new ModulePreferences(store)).get(example.id).kind,'web');
  assert.ok(!JSON.stringify(store.exportBackup()).includes(example.url));
  update('reset');
  assert.ok(!registry(modules).get(example.id));
  assert.throws(()=>update('remove','video'));
  update('remove',example.id);
  assert.equal(modules.state.local.length,0);
});

test('reject untrusted package fields, invalid schemes and identity conflicts',()=>{
  for(const changes of [
    {entry:'x.js'}, {schema:'interlude.web/v2'}, {id:'comic'}, {id:'local-../bad'},
    {url:'file:///fixture'}, {url:'http://example.invalid'}, {url:'https://a:b@example.invalid/'},
    {version:'dev'}, {name:''}, {id:['local-sample']},
  ]) assert.throws(()=>webManifest({...example,...changes}));
});

test('failed writes keep last state, broken configuration is retained on first repair',t=>{
  const {store,modules,update} = setup(t);
  update('disabled','video',true);
  const write = store._writeJson;
  store._writeJson = () => {throw Error('simulated failure');};
  assert.throws(()=>update('reset'));
  assert.equal(modules.enabled('video'),false);
  store._writeJson = write;
  fs.writeFileSync(modules.file,'{');
  const fallback = new ModulePreferences(store);
  assert.ok(fallback.state.warning);
  assert.equal(fs.readFileSync(modules.file,'utf8'),'{');
  fallback.update({action:'reset'});
  assert.ok(fs.readdirSync(store.dataDir).some(f=>f.endsWith('.bak')));
});

test('disabled backend services reject new work, shared data and cleanup remain accessible',t=>{
  const {store,modules,update} = setup(t);
  const routes = new Map();
  const off = mountIpc({handle:(id,fn)=>routes.set(id,fn),removeHandler:id=>routes.delete(id)},
    {store, modules, syncAudio(){}, cancelActiveSniff(){}, filterClean:x=>x});
  update('disabled','video',true);
  update('disabled','music',true);
  assert.throws(()=>routes.get('anime:searchAll')({},{}),/停用/);
  assert.throws(()=>routes.get('music:neteaseStatus')({}),/停用/);
  assert.equal(routes.get('anime:cancelSniff')({}),true);
  assert.deepEqual(routes.get('history:list')({}),[]);
  update('disabled','music',false);
  assert.ok(routes.get('music:sourcesList')({}).length);
  off();
});
