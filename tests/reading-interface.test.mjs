import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React, { createElement as el, act } from 'react';
import { createRoot } from 'react-dom/client';
import { load } from './music-renderer.mjs';
import * as works from '../src/core/readingWorks.mjs';

function mount(t) {
  const {window} = new JSDOM('<main></main>');
  const {document} = window;
  const globals = {window,document,IS_REACT_ACT_ENVIRONMENT:true};
  const before = Object.getOwnPropertyDescriptors(globalThis);
  Object.assign(globalThis,globals);
  const root = createRoot(document.querySelector('main'));
  t.after(() => {
    act(()=>root.unmount());
    window.close();
    for (const key of Object.keys(globals)) {
      if (before[key]) Object.defineProperty(globalThis,key,before[key]);
      else delete globalThis[key];
    }
  });
  return {window,document,render:element=>act(async()=>root.render(element))};
}

const hook = load('core/useReadingCandidates.js',{'./readingWorks.mjs':works});
const make = id => ({sourceId:id,sourceName:'私有站点'+id,detailUrl:'https://'+id+'.invalid/work',title:'故事',author:'林'});
const first = make('first'), next = make('second');
const directory = {chapters:[{name:'第一章',url:'one'}]};

for (const kind of ['novel','comic']) test(kind+' accepts a late matching search result only after the earlier directory fails', async t => {
  const {render} = mount(t);
  const name = kind === 'novel' ? 'Novel' : 'Comic';
  let props;
  const Entry = load('modules/'+kind+'/Entry.jsx', {
    ['../../components/'+name+'Reader.jsx']:p=>{ props=p; return null; },
    ['../../components/'+name+'View.jsx']:()=>null,
    '../../core/useReadingCandidates.js':hook,
  }).default;
  const view = (items,searchLoading=true) => render(el(Entry,{
    navigation:{subPage:'search',detail:{item:first}},library:{},player:{},
    search:{searchLoading,searchResults:items.map(item=>({sourceId:item.sourceId,items:[item]}))},
  }));
  const calls = [];
  const api = {
    sourcesList:async()=>[{id:'first'},{id:'second'}],
    details:async id=>{calls.push(id);return id==='first'?{chapters:[]}:directory;},
  };
  await view([first]);
  const pending = works.loadReadingDirectory(api,props[kind+'Item'],false,()=>false,props.moreCandidates);
  await act(async()=>{});
  assert.deepEqual(calls,['first']);
  await view([first,{...next,author:'另一个作者'}]);
  assert.deepEqual(calls,['first']);
  await view([first,next],false);
  assert.equal((await pending).resolvedSourceId,'second');
  assert.deepEqual(calls,['first','second']);
  assert.equal(props[kind+'Item'].readingAlternates[0].sourceId,'second');

  await view([first]);
  const success = await works.loadReadingDirectory({...api,details:async()=>directory},props[kind+'Item'],false,()=>false,props.moreCandidates);
  assert.equal(success.resolvedSourceId,'first','successful primary must never wait for a slow search');
  const interrupted = works.loadReadingDirectory(api,props[kind+'Item'],false,()=>false,props.moreCandidates);
  const rejected = assert.rejects(interrupted,/目录暂不可用/);
  await act(async()=>{});
  await render(null);
  await rejected;
  assert.deepEqual(calls,['first','second','first']);
});

test('manual edition changes preserve author, chapter selection and undo without exposing provider data',async t=>{
  const {window,document,render} = mount(t);
  window.HTMLDialogElement.prototype.showModal = function(){this.open=true;};
  window.HTMLDialogElement.prototype.close = function(){this.open=false;};
  const Dialog = load('components/ProgressDialog.jsx',{'../core/readingWorks.mjs':works}).default;
  let failed = true;
  let applied;
  const updates = [];
  window.animeBox={progress:{
    canUndo:async()=>false,
    search:async()=>({token:'token',hasHistory:true,previous:'第二章',candidates:[{...next,remarks:'私有站点'}]}),
    preview:async()=>{
      if (failed) throw Error('私有站点 http://private.invalid/ diagnostic');
      return {title:'故事',author:'张',sameTitle:true,previewId:'preview',options:[
        {name:'私有站点1',labels:['第一章','第二章'],match:1},
        {name:'私有站点2',labels:['序章','第一章','第二章'],match:2},
      ]};
    },
    apply:async change=>{applied=change;return {key:'new'};},
    undo:async key=>{assert.equal(key,'new');return {key:'old'};},
  }};
  await render(el(Dialog,{item:{...first,key:'old'},onChange:row=>updates.push(row.key),onClose:()=>{}}));
  const button = label=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes(label));
  const click = label=>act(async()=>button(label).click());
  const clean = ()=>assert.doesNotMatch(document.body.innerHTML,/私有站点|private.invalid|diagnostic|来源|书源|漫源/);
  clean();
  await click('搜索版本');
  assert.match(button('版本 1').textContent,/林/);
  await click('版本 1');
  assert.ok(document.querySelector('[role=alert]'));
  clean();
  failed = false;
  await click('版本 1');
  assert.match(document.body.textContent,/上次进度 · 第二章/);
  assert.match(document.body.textContent,/作者不同/);
  assert.ok(button('备份并迁移').disabled);
  const road = document.querySelector('[aria-label=目标线路]');
  act(()=>{road.value='1';road.dispatchEvent(new window.Event('change',{bubbles:true}));});
  assert.equal(document.querySelector('[aria-label=目标章节]').value,'2');
  clean();
  act(()=>document.querySelector('[type=checkbox]').click());
  await click('备份并迁移');
  assert.deepEqual(applied,{token:'token',previewId:'preview',road:1,index:2});
  clean();
  await click('撤销上次切换');
  assert.deepEqual(updates,['new','old']);
  clean();
});

test('offline tasks keep file actions without printing sites, file paths or request errors',async t=>{
  const {render,document} = mount(t);
  const Downloads = load('components/DownloadsView.jsx').default;
  const filePath = 'C:/私有站点/故事.cbz';
  const base = {animeTitle:'故事',episodeName:'第二章',sourceName:'私有站点'};
  const opened = [];
  await render(el(Downloads,{onShowInFolder:path=>opened.push(path),downloads:[
    {...base,id:'one',status:'completed',filePath},
    {...base,id:'two',status:'failed',error:'私有站点 http://private.invalid/ diagnostic'},
  ]}));
  assert.doesNotMatch(document.body.innerHTML,/私有站点|private.invalid|diagnostic/);
  assert.match(document.body.textContent,/故事 · 第二章/);
  assert.match(document.body.textContent,/下载失败/);
  act(()=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes('定位文件')).click());
  assert.deepEqual(opened,[filePath]);
});
