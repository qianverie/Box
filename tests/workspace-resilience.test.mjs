import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { JSDOM } from 'jsdom';
import React, { createElement as el, act } from 'react';
import { createRoot } from 'react-dom/client';
import { load } from './music-renderer.mjs';
import * as navigation from '../src/core/navigation.mjs';
import { createWorkspaceData } from '../src/core/workspaceData.mjs';
import { manageWindowRecovery } from '../electron/services/windowRecovery.cjs';
import { fetchIndexCatalog } from '../electron/services/discoverFeeds.cjs';

test('independent reads, targeted retry, and pushes outranking stale reads', async () => {
  const seen = {}, failures = [];
  let finish, count = 0;
  const store = createWorkspaceData({
    history:{list:() => { if (!count++) throw Error('I/O'); return ['fixed']; }},
    favorites:{list:async () => ['kept']},
    settings:{get:() => new Promise(resolve => {finish=resolve;})},
  }, Object.fromEntries(['history','favorites','settings'].map(id => [id, value => {seen[id]=value;}])),
  issues => failures.push(issues));
  const all = store.reload();
  store.update('settings', {theme:'light'});
  finish({theme:'dark'});
  await all;
  assert.deepEqual(seen,{settings:{theme:'light'},favorites:['kept']});
  assert.deepEqual(failures, [['历史']]);
  await store.retry();
  assert.deepEqual(seen.history,['fixed']);
  assert.deepEqual(failures.at(-1), []);
  const late = store.reload(['settings']);
  store.cancel();
  finish({theme:'dark'});
  await late;
  assert.equal(seen.settings.theme,'light');
  store.update('history',{bad:true});
  assert.deepEqual(failures.at(-1),['历史']);
  assert.deepEqual(seen.history,['fixed']);
});

test('partial or invalid index is not cached as an empty catalogue', async t => {
  const sources=[{id:'lzzy',searchApiConfig:{request:{url:'https://catalog.invalid/api'}}}];
  const query={channel:'movie',genre:'all',sources};
  let mode=0, count=0;
  t.mock.method(globalThis,'fetch', async () => {
    count++;
    const empty = mode===0 || (mode===1 && count%2);
    return Response.json(empty ? {bad:true} : {list:[{vod_name:'例 '+count,vod_id:count}],total:1,pagecount:1});
  });
  await assert.rejects(fetchIndexCatalog(query),/请求失败/);
  mode=1;
  const partial=await fetchIndexCatalog(query);
  assert.equal(partial.partial,true);
  assert.ok(partial.items.length);
  mode=2;
  const full=await fetchIndexCatalog(query);
  assert.equal(full.partial,false);
  assert.ok(full.items.length>partial.items.length);
  assert.equal(await fetchIndexCatalog(query),full);
});

test('search feedback separates empty matches, partial sources and failures without exposing raw errors', () => {
  const {searchIssue} = navigation;
  const ok={sourceId:'ok',items:[]};
  const bad={sourceId:'bad',error:'timeout secret'};
  assert.equal(searchIssue({query:'a',results:[ok]}),null);
  assert.equal(searchIssue({query:'a',loading:true,results:[]}),null);
  const mixed=searchIssue({query:'a',results:[ok,bad]});
  assert.equal(mixed.unavailable,false);
  assert.deepEqual(mixed.failures,[{name:'bad',reason:'请求超时'}]);
  for(const results of [[],[bad],[{sourceId:'x',blocked:true}]]) {
    assert.equal(searchIssue({query:'a',results}).unavailable,true);
  }
});

function render(t, Component) {
  const {window}=new JSDOM('<div id="mount"></div>');
  const globals={window,document:window.document,IS_REACT_ACT_ENVIRONMENT:true};
  const saved=Object.getOwnPropertyDescriptors(globalThis);
  Object.assign(globalThis,globals);
  const root=createRoot(document.getElementById('mount'));
  t.after(()=>{
    act(()=>root.unmount());
    window.close();
    for(const key of Object.keys(globals)) {
      if(saved[key]) Object.defineProperty(globalThis,key,saved[key]);
      else delete globalThis[key];
    }
  });
  return () => act(()=>{root.render(el(React.StrictMode,null,el(Component)));});
}
for(const popup of [true,false]) test('background search preserves reader, draft and progress on '+(popup?'detach':'return'),async t=>{
  const mod={id:'novel',enabled:true,accepts:()=>true,search:{provider:'novel'}};
  const registry={get:()=>mod,searchTarget:()=>mod,all:[mod]};
  const {useWorkspace}=load('core/useWorkspace.js',{'./navigation.mjs':navigation,'../modules':{useModules:()=>registry}});
  const snapshot={domain:'novel',page:'library',detail:{item:{title:'书'}},state:{text:'正文'},views:{library:{top:47}},
    search:{query:'旧搜索',draft:'新草稿',loading:true,scope:'all',results:[]}};
  let state, event, asked=0, finish;
  const mount=render(t,()=>{state=useWorkspace(popup?snapshot:null);return null;});
  window.animeBox={
    windows:{onEvent:listener=>{event=listener;return ()=>{};},command:async()=>true},
    novel:{searchAll:async q=>{asked++;assert.equal(q,'旧搜索');return new Promise(r=>{finish=r;});}},
  };
  mount();
  if (!popup) act(()=>event({type:'closed',id:'novel',snapshot}));
  assert.equal(asked,1);
  await act(async()=>{finish([{items:[{title:'搜到'}]}]);});
  assert.equal(state.subPage,'library');
  assert.equal(state.detail.item.title,'书');
  assert.equal(state.handoff.state.text,'正文');
  assert.equal(state.search.draft,'新草稿');
  assert.equal(state.views.library.top,47);
  assert.equal(state.search.results[0].items[0].title,'搜到');
  assert.equal(state.search.loading,false);
});

test('a disabled module forgets both submitted and draft queries and rejects late results',()=>{
  const {searchReducer} = navigation;
  const token=Symbol();
  const current=searchReducer({}, {id:'comic',type:'start',query:'submitted',scope:'all',token});
  const draft=searchReducer(current,{id:'comic',type:'draft',value:'draft'});
  const off=searchReducer(draft,{id:'comic',type:'forget'});
  assert.deepEqual(off,{});
  assert.equal(searchReducer(off,{id:'comic',type:'finish',token,results:[{}]}),off);
});

test('shell shortcuts leave fields, dialogs, player escapes and webview focus alone',async t=>{
  const {useNavigationKeys}=load('core/useNavigationKeys.js');
  let back=0;
  const mount=render(t,()=>{
    useNavigationKeys({domain:'comic',detail:{item:{}},leave:()=>back++});
    return null;
  });
  mount();
  // Inputs inside an Electron guest/portal aren't managed by this React root.
  const field=document.createElement('input');
  const guest=document.createElement('webview');
  guest.tabIndex=0;
  document.body.append(field,guest);
  const key=async (k,target=window,params={})=>{
    target.dispatchEvent(new window.KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:k,...params}));
    await Promise.resolve();
  };
  await key('Escape',field);
  const dialog=document.createElement('dialog');
  document.body.appendChild(dialog);
  dialog.setAttribute('open','');
  await key('Escape');
  dialog.remove();
  guest.focus();
  await key('BrowserBack');
  guest.blur();
  window.addEventListener('keydown',e=>e.preventDefault(),{once:true});
  await key('Escape');
  await key('Escape',window,{isComposing:true});
  assert.equal(back,0);
  await key('Escape');
  await key('ArrowLeft',window,{altKey:true});
  window.dispatchEvent(new window.MouseEvent('mouseup',{button:3}));
  await Promise.resolve();
  assert.equal(back,3);
});

test('rapid video visits share work and an older page cannot replace a forced refresh',async t=>{
  const {useVideo}=load('modules/video/useVideo.js');
  let result, visible=true;
  const jobs=[];
  const mount=render(t,()=>{
    result=useVideo({enabled:true,needsHome:visible,settings:{}});
    return null;
  });
  window.animeBox={bangumi:{calendar:async()=>[]},discover:{feeds:async page=>new Promise(resolve=>jobs.push({page,resolve}))}};
  mount();
  await act(async()=>{});
  assert.equal(jobs.length,1);
  visible=false;mount();
  visible=true;mount();
  await act(async()=>{});
  assert.equal(jobs.length,1);
  await act(async()=>{void result.loadFeeds(3,true);});
  assert.equal(jobs.length,2);
  await act(async()=>{jobs[1].resolve({page:3});});
  await act(async()=>{jobs[0].resolve({page:1});});
  assert.equal(result.feeds.page,3);
  assert.equal(result.feedsPage,3);
  assert.equal(result.feedsLoading,false);
});

test('renderer loss retries once, avoids a loop and never reopens a quitting window',async()=>{
  const webContents=new EventEmitter();
  let loads=0, released=0, prompted=0, now=100, quitting=false, answer;
  const gone=()=>webContents.emit('render-process-gone',{},{reason:'crashed'});
  await manageWindowRecovery({webContents,isDestroyed:()=>false},{
    now:()=>now,load:async()=>{loads++;},release:()=>{released++;},
    confirm:()=>{prompted++;return new Promise(r=>{answer=r;});},
    quit:()=>{quitting=true;},stopping:()=>quitting
  });
  gone();
  assert.equal(released,1);
  assert.equal(loads,2);
  gone();gone();
  assert.equal(loads,2);
  assert.equal(prompted,1);
  answer(true);
  await Promise.resolve();
  assert.equal(loads,3);
  now+=61000;
  gone();
  assert.equal(loads,4);
  gone();
  answer(false);
  await Promise.resolve();
  assert.equal(quitting,true);
  gone();
  assert.equal(loads,4);
});

test('missing entry page prompts once and cancellation exits instead of reloading',async()=>{
  let prompts=0,quits=0;
  await manageWindowRecovery({webContents:new EventEmitter(),isDestroyed:()=>false},{
    stopping:()=>false,load:async()=>{throw Error('missing file');},release:()=>{},
    confirm:async()=>{prompts++;return false;},quit:()=>{quits++;}
  });
  assert.deepEqual([prompts,quits],[1,1]);
});
