import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { residentTabs, prioritize } from '../src/core/tabResidency.mjs';
import { configurePlatformWindows } from '../electron/services/platformWindows.cjs';
import { AppStore } from '../electron/services/store.cjs';
import blocker from '../electron/services/adBlocker.cjs';
const {recordBlocked, resetBlockedCount, setStatsListener} = blocker;

test('opening many links keeps only the most recent three, plus protected pages', () => {
  let recent = [];
  for (let i=0;i<40;i++) recent = prioritize(recent, String(i));
  const tabs = recent.map(id => ({id})).concat({id:'pending'});
  const keep = new Set(['3','5']);
  assert.deepEqual([...residentTabs('39',recent,tabs,keep,true)],['39','38','37','3','5']);
  const next = prioritize(recent,'3');
  assert.equal(prioritize(next,'3'),next);
  assert.deepEqual([...residentTabs('3',next,tabs,keep,true)],['3','39','38','5']);
  assert.ok(!residentTabs('3',next,tabs,keep,true).has('pending'));
  assert.equal(residentTabs('3',next,tabs,keep,false).size,41);
  assert.equal(residentTabs('new-site',next,tabs,new Set(),true).size,3);
});

test('platform session protects input and dialogs without sending key contents to the host', () => {
  const events = [];
  const host = { isDestroyed:()=>false, send:(_type,msg)=>events.push(msg) };
  const view = Object.assign(new EventEmitter(), {
    hostWebContents:host,id:7,isDestroyed:()=>false,setWindowOpenHandler:()=>{},
  });
  const theme = new EventEmitter();
  configurePlatformWindows(view,theme);
  view.emit('before-input-event',{}, {key:'secret'});
  view.emit('before-input-event',{}, {key:'secret'});
  assert.deepEqual(events,[{type:'guest-protection',guestId:7,keep:true}]);
  const login = Object.assign(new EventEmitter(), {webContents:Object.assign(new EventEmitter(),{setWindowOpenHandler:()=>{}})});
  view.emit('did-create-window',login);
  view.emit('did-navigate');
  assert.ok(events.at(-1).keep);
  login.emit('closed');
  assert.equal(events.at(-1).keep,false);
  view.emit('render-process-gone');
  assert.deepEqual(events.at(-1),{type:'guest-exit',guestId:7});
  view.emit('destroyed');
  login.webContents.emit('destroyed');
  assert.equal(theme.listenerCount('updated'),0);
});

test('request policy changes only after a successful settings write, including backup imports', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'interlude-policy-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const store = new AppStore(dir);
  const domains = ['ads.invalid'];
  store.updateSettings({customBlockDomains:domains,adBlockEnabled:false});
  domains.push('ignored.invalid');
  assert.deepEqual(store.networkSettings.customBlockDomains,['ads.invalid']);
  assert.equal(store.networkSettings.adBlockEnabled,false);
  store.importBackup({settings:{adBlockEnabled:true,filterM3u8Ads:false}});
  assert.equal(store.networkSettings.filterM3u8Ads,false);
  assert.equal(store.networkSettings.adBlockEnabled,true);
  store._writeJson=()=>{throw Error('disk full')};
  assert.throws(()=>store.updateSettings({adBlockEnabled:false}),/disk full/);
  assert.equal(store.networkSettings.adBlockEnabled,true);
});

test('block notifications are coalesced, idle is silent and clearing cancels stale updates', async t => {
  const events=[];
  resetBlockedCount();
  setStatsListener(value=>events.push(value));
  t.after(()=>{setStatsListener(null);resetBlockedCount()});
  for (let i=0;i<100;i++) recordBlocked('network','https://fixture.invalid/');
  assert.equal(events.length,0);
  await new Promise(resolve=>setTimeout(resolve,1100));
  assert.equal(events.length,1);
  assert.equal(events[0].recentBlocked.length,80);
  assert.equal(events[0].blockedCount,100);
  recordBlocked('network','https://fixture.invalid/');
  assert.deepEqual(resetBlockedCount(),{blockedCount:0,recentBlocked:[]});
  await new Promise(resolve=>setTimeout(resolve,1100));
  assert.equal(events.length,2);
  assert.equal(events.at(-1).blockedCount,0);
});
