import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React, { createElement as el, act } from 'react';
import { createRoot } from 'react-dom/client';
import { load } from './music-renderer.mjs';
import * as navigation from '../src/core/navigation.mjs';
import * as reading from '../src/core/readingWorks.mjs';
import * as identity from '../src/core/searchIdentity.mjs';
import * as searchTools from '../src/core/workSearch.mjs';
import * as grouping from '../electron/services/videoGrouping.mjs';

const shared = {
  '../core/ViewFrame.jsx':load('core/ViewFrame.jsx'),
  '../core/navigation.mjs':navigation,
  '../core/readingWorks.mjs':reading,
  '../core/searchIdentity.mjs':identity,'../core/workSearch.mjs':searchTools,
  '../utils/animeGrouping.js':load('utils/animeGrouping.js', { '../../electron/services/videoGrouping.mjs':grouping,
    '../core/searchIdentity.mjs':identity,'../core/workSearch.mjs':searchTools }),
  './AnimeCard.jsx':load('components/AnimeCard.jsx'),
};
const results = load('components/SearchResults.jsx', shared);
const {default:Video} = load('components/SearchView.jsx', {...shared, './SearchResults.jsx':results});
const {SearchFeedback} = load('components/SearchField.jsx', {...shared, '../modules':{}, './Overlay':{}});

function fixture(t, id, boot) {
  const {window} = new JSDOM('<div id="mount"></div>');
  const saved = Object.getOwnPropertyDescriptors(globalThis);
  const globals = {window, document:window.document, IS_REACT_ACT_ENVIRONMENT:true};
  Object.assign(globalThis, globals);
  const root = createRoot(document.getElementById('mount'));
  t.after(() => {
    act(() => root.unmount());
    window.close();
    for (const name of Object.keys(globals)) {
      if (saved[name]) Object.defineProperty(globalThis, name, saved[name]);
      else delete globalThis[name];
    }
  });
  const mod = {id, enabled:true, accepts:()=>true, search:{provider:id==='video'?'anime':id, scoped:true}};
  const registry = {get:()=>mod, searchTarget:()=>mod, all:[mod]};
  const {useWorkspace} = load('core/useWorkspace.js', {
    './navigation.mjs':navigation, '../modules':{useModules:()=>registry},
  });
  const jobs = [], opened = [];
  window.animeBox = {
    windows:{onEvent:()=>()=>{}, command:async()=>true},
    browser:{openSiteWindow:url=>opened.push(url)},
    search:{stream(payload, deliver) {
      const {promise, resolve, reject} = Promise.withResolvers();
      const job = {payload, deliver, resolve, reject, cancelled:false};
      jobs.push(job);
      return {done:promise, cancel:()=>{ job.cancelled=true; }};
    }},
  };
  let workspace;
  function App() {
    workspace = useWorkspace(boot);
    const {search} = workspace;
    const props = {results:search.results, query:search.query, loading:search.loading, sources:[]};
    return el(React.Fragment, null,
      el(SearchFeedback, {search, onRetry:() => workspace.runSearchForDomain(id,search.query,search.scope)}),
      id==='video' ? el(Video,{...props, scope:search.scope})
        : el(results.ReadingSearchResults,{...props, kind:id==='comic'?'漫画':'小说'}));
  }
  act(()=>root.render(el(React.StrictMode, null, el(App))));
  return {
    jobs, opened,
    get current() {return workspace;},
    run(query, scope='all') {act(()=>{ void workspace.runSearchForDomain(id, query, scope); });},
  };
}

const hit = sourceId => ({sourceId, sourceName:sourceId, items:[
  {sourceId, title:'作品'+sourceId, detailUrl:'https://example.invalid/'+sourceId},
]});
const failure = (sourceId, issue, extra) => ({
  sourceId, sourceName:sourceId, items:[], error:'raw diagnostic hidden', issue, ...extra,
});
const get = selector => document.querySelector(selector);

for (const id of ['video','comic','novel']) test(id+' renders the first result, retries one failed site and preserves the submitted scope', async t => {
  const state = fixture(t,id);
  const scope = id==='video'?'movie':'all';
  state.run('作品',scope);
  const fast = hit('甲');
  const gated = failure('乙','verify',{verificationUrl:'https://example.invalid/check'});
  const denied = failure('丙','forbidden',{verificationUrl:'https://example.invalid/'});
  const job = state.jobs[0];
  act(()=>job.deliver({group:denied,total:3}));
  assert.equal(get('.il-empty'),null);
  assert.equal(get('[data-search-progress]').textContent,'正在搜索');
  act(()=>job.deliver({group:fast,total:3}));
  assert.equal(get('[data-search-progress]'),null);
  const card = get('[data-view-item]');
  assert.match(card.textContent,/作品甲/);
  await act(async()=>job.resolve([fast,gated,denied]));
  assert.equal(get('[data-view-item]'),card);
  assert.equal(get('.il-retry'),null);
  assert.equal(get('[data-search-progress]'),null);
  assert.equal(get('summary, [data-retry-source], .il-source-filter, a'),null);
  assert.doesNotMatch(document.body.textContent,/raw diagnostic|拒绝访问|验证|乙|丙|来源|片源|去重|条结果/);
  assert.deepEqual(state.opened,[]);
  act(()=>state.current.setSearchQuery('未提交草稿'));
  act(()=>{ void state.current.retrySource('乙'); });
  assert.equal(state.jobs.length,2);
  assert.deepEqual(state.jobs[1].payload,{id,keyword:'作品',scope,sourceId:'乙'});
  act(()=>{ void state.current.retrySource('丙'); });
  assert.equal(state.jobs.length,2,'a second simultaneous retry must be refused');
  assert.equal(get('[data-view-item]'),card);
  await act(async()=>state.jobs[1].resolve([hit('乙')]));
  assert.equal(state.current.search.draft,'未提交草稿');
  assert.deepEqual(state.current.search.results,[fast,hit('乙'),denied]);
  assert.equal(get('[data-retry-source="乙"]'),null);
  assert.equal(get('[data-retry-source="丙"]'),null);
  assert.equal(document.querySelectorAll('[data-view-item]').length,2);
  assert.equal(get('.il-source-filter'),null);
  assert.match(document.body.textContent,/作品乙/);
});

test('replacing or clearing a search cancels work and ignores stray progress and final responses', async t=>{
  const state = fixture(t,'video');
  state.run('旧','anime');
  state.run('新','movie');
  const [old, next] = state.jobs;
  assert.ok(old.cancelled);
  act(()=>next.deliver({group:hit('新'),total:3}));
  await act(async()=>{
    old.deliver({group:hit('旧'),total:7});
    old.resolve([hit('旧')]);
  });
  assert.deepEqual(state.current.search.results,[hit('新')]);
  assert.equal(state.current.search.total,3);
  act(()=>state.current.resetSearch());
  assert.ok(next.cancelled);
  await act(async()=>{
    next.deliver({group:hit('迟'),total:3});
    next.resolve([hit('新'),hit('迟')]);
  });
  assert.deepEqual(state.current.search.results,[]);
  assert.equal(state.current.search.scope,'movie');
  assert.equal(get('[data-view-item]'),null);
});

for (const interrupted of ['cancelled', 'rejected']) test(interrupted+' searches and failed retries keep usable groups', async t=>{
  const state=fixture(t,'comic');
  state.run('作品');
  const job=state.jobs[0];
  const good=hit('甲'), bad=failure('乙','timeout');
  act(()=>{
    job.deliver({group:good,total:3});
    job.deliver({group:bad,total:3});
  });
  await act(async()=>interrupted==='cancelled' ? job.resolve([]) : job.reject(Error('private IPC fault')));
  assert.equal(get('.il-retry'),null);
  assert.equal(state.current.search.failed,true);
  act(()=>{ void state.current.retrySource('乙'); });
  await act(async()=>state.jobs[1].reject(Error('unavailable')));
  assert.deepEqual(state.current.search.results,[good,bad]);
  assert.equal(state.current.search.loading,false);
  assert.match(get('[data-view-item]').textContent,/作品甲/);
});

test('popup resumes just the in-flight retry, ignoring the new draft', async t=>{
  const snapshot={domain:'novel',page:'search',search:{
    query:'作品',draft:'草稿',scope:'all',loading:true,retrying:'乙',results:[hit('甲'),failure('乙','cooldown')],
  }};
  const state=fixture(t,'novel',snapshot);
  await act(async()=>{});
  assert.equal(state.jobs.length,1);
  assert.equal(state.jobs[0].cancelled,false);
  assert.equal(state.jobs[0].payload.sourceId,'乙');
  assert.equal(state.jobs[0].payload.keyword,'作品');
  await act(async()=>state.jobs[0].resolve([hit('乙')]));
  assert.deepEqual(state.current.search.results,[hit('甲'),hit('乙')]);
  assert.equal(state.current.search.draft,'草稿');
});

test('retrying a partially available catalogue keeps earlier matches until the whole source succeeds', async t=>{
  const state=fixture(t,'novel');
  state.run('作品');
  const first=hit('甲').items[0], next={...first,title:'作品二',detailUrl:'https://example.invalid/2'};
  await act(async()=>state.jobs[0].resolve([failure('甲','network',{items:[first]})]));
  const retry = async group => {
    act(()=>{ void state.current.retrySource('甲'); });
    await act(async()=>state.jobs.at(-1).resolve([group]));
    return state.current.search.results[0].items;
  };
  assert.deepEqual(await retry(failure('甲','timeout')),[first]);
  assert.deepEqual(await retry(failure('甲','network',{items:[next,first]})),[first,next]);
  assert.deepEqual(await retry({...hit('甲'),items:[next]}),[next]);
  assert.equal(get('.il-retry'),null);
});

test('complete failures expose actions but no raw error text, non-web links or false no-match notice', async t=>{
  const state=fixture(t,'novel');
  state.run('作品');
  await act(async()=>state.jobs[0].resolve([
    failure('甲','verify',{verificationUrl:'some-app://handler'}),
    failure('乙','verify',{verificationUrl:'https://user:secret@example.invalid'}),
    failure('丙','network'), failure('丁','rateLimit'), failure('戊','parse'), failure('己','cooldown'),
  ]));
  assert.equal(get('.il-retry [role=status]').textContent,'暂时无法搜索');
  assert.equal(get('.il-empty'),null);
  assert.equal(get('details, a, [data-retry-source], .il-source-filter'),null);
  assert.doesNotMatch(document.body.innerHTML,/raw diagnostic|原站验证|连接失败|请求过于频繁|解析失败|暂缓请求|secret|some-app|来源|甲|乙|丙|丁|戊|己/);
  assert.equal(document.querySelectorAll('.il-retry button').length,1);
  act(()=>get('.il-retry button').click());
  assert.deepEqual(state.jobs[1].payload,{id:'novel',keyword:'作品',scope:'all',sourceId:undefined});
  await act(async()=>state.jobs[1].resolve([hit('甲')]));
  assert.equal(get('.il-retry'),null);
  assert.match(get('[data-view-item]').textContent,/作品甲/);
});

test('a completed empty search has a single retry for the submitted query and scope', async t=>{
  const state=fixture(t,'video');
  state.run('片名','anime');
  await act(async()=>state.jobs[0].resolve([{sourceId:'x',sourceName:'站点',items:[]}]));
  assert.equal(get('.il-retry [role=status]').textContent,'未找到匹配的作品');
  assert.equal(get('details, a, [data-retry-source], .il-source-filter'),null);
  act(()=>state.current.setSearchQuery('新草稿'));
  act(()=>get('.il-retry button').click());
  assert.deepEqual(state.jobs[1].payload,{id:'video',keyword:'片名',scope:'anime',sourceId:undefined});
  await act(async()=>state.jobs[1].resolve([hit('甲')]));
  assert.equal(get('.il-retry'),null);
});
