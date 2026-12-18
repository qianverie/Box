import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React, { act, createElement as el } from 'react';
import { createRoot } from 'react-dom/client';
import { load } from './music-renderer.mjs';
import * as reading from '../src/core/readingWorks.mjs';
import * as identity from '../src/core/searchIdentity.mjs';
import * as searchTools from '../src/core/workSearch.mjs';
import * as grouping from '../electron/services/videoGrouping.mjs';

const frame = load('core/ViewFrame.jsx');
const deps = {
  '../core/ViewFrame.jsx':frame,
  '../core/readingWorks.mjs':reading,
  '../core/useDiscovery':{ useDiscovery:() => ({}) },
  '../core/searchIdentity.mjs':identity,'../core/workSearch.mjs':searchTools,
  '../utils/animeGrouping.js':load('utils/animeGrouping.js', { '../../electron/services/videoGrouping.mjs':grouping,
    '../core/searchIdentity.mjs':identity,'../core/workSearch.mjs':searchTools }),
  './AnimeCard.jsx':load('components/AnimeCard.jsx'),
  './BookDiscovery.jsx':{},
  './ReadingRuleUpdates.jsx':() => null,
};
deps['./SearchResults.jsx'] = load('components/SearchResults.jsx', deps);
const groups = ['A','B'].map(id => ({
  sourceId:id, sourceName:'来源'+id,
  items:[{ sourceId:id, sourceName:'来源'+id, title:'故事', author:'作者甲', remarks:'来源'+id, detailUrl:'offline:'+id }],
}));

for (const name of ['NovelView','ComicView','SearchView']) {
  test(name + ' shows works across all sources, with no legacy filter, names, counts or links', async t => {
    const View = load('components/'+name+'.jsx', deps).default;
    const {window} = new JSDOM('<main></main>');
    const {document} = window;
    const stubs = {window, document, IS_REACT_ACT_ENVIRONMENT:true, ResizeObserver:class { observe(){} disconnect(){} }};
    const before = Object.getOwnPropertyDescriptors(globalThis);
    Object.assign(globalThis, stubs);
    const root = createRoot(document.querySelector('main'));
    t.after(() => {
      act(() => root.unmount());
      window.close();
      for (const key of Object.keys(stubs)) {
        if (before[key]) Object.defineProperty(globalThis, key, before[key]);
        else delete globalThis[key];
      }
    });
    const sources = groups.map(g => ({id:g.sourceId}));
    const provider = {sourcesList:async () => sources};
    window.animeBox = {novel:provider, comic:provider};
    const query = '故事', scope = JSON.stringify([query,'all']);
    const views = { search:{scope, selectedSourceId:'A'} };
    const opened = [], scopes = [];
    const open = item => opened.push(item);
    let history = [];
    const render = (results, loading = false, subPage='search') => act(async () => {
      root.render(el(frame.default, {views, page:subPage, scope},
        el(View, {
          subPage, settings:{}, favorites:[], history,
          searchQuery:query, searchResults:results, searchLoading:loading,
          query, results, loading, sources, scope:'all',
          onOpenNovel:open, onOpenComic:open, onSelectAnime:open, onScopeChange:s=>scopes.push(s),
        })));
    });
    const cards = () => Array.from(document.querySelectorAll('[data-view-item]'));
    const clean = () => {
      assert.equal(document.querySelector('.il-source-filter, [aria-label="筛选来源"], a, details'),null);
      assert.doesNotMatch(document.body.innerHTML,/来源[AB]|筛选来源|片源|书源|漫源|去重|条结果|拒绝访问|diagnostic|verify-url/);
    };
    await render([],true);
    assert.equal(cards().length,0);
    await render(groups.slice(1),true);
    assert.equal(cards().length,1,'new results must render while an old filter is pending');
    const first = cards()[0];
    clean();
    await render([{...groups[0], error:'diagnostic', verificationUrl:'https://verify-url/', items:[]},groups[1]]);
    assert.ok(cards()[0] === first);
    assert.equal(cards().length,1);
    clean();
    await render(groups);
    assert.ok(cards()[0] === first,'adding a second match keeps the same card and focus target');
    assert.equal(cards().length,1);
    clean();
    act(()=>first.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Enter',bubbles:true})));
    assert.equal(opened.length,1);
    assert.equal(opened[0].sourceId,'A','configured priority is respected');
    if (name === 'SearchView') {
      assert.deepEqual(opened[0].matchedSources.map(s=>s.sourceId),['A','B']);
      const buttons = [...document.querySelectorAll('button')];
      assert.deepEqual(buttons.map(b=>b.textContent),['全部','动漫','影视']);
      act(()=>buttons[2].click());
      assert.deepEqual(scopes,['movie']);
      act(()=>cards()[0].click());
    } else {
      assert.deepEqual(opened[0].readingAlternates.map(s=>s.sourceId),['B']);
      assert.match(first.textContent,/作者甲/);
      const other = { ...groups[0].items[0],author:'作者乙',detailUrl:'offline:other' };
      await render([{...groups[0],items:[...groups[0].items,other]},groups[1]]);
      assert.equal(cards().length,2,'same title with a different author is a different work');
      assert.match(document.body.textContent,/作者乙/);
      const mediaType=name==='NovelView'?'novel':'comic';
      history = [{ ...groups[1].items[0],mediaType,key:'history',episodeName:'第二章',chapterIndex:1 }];
      await render(groups);
      act(()=>cards()[0].click());
      assert.equal(opened.at(-1).sourceId,'B','resume the existing record even after a priority change');
      assert.deepEqual(opened.at(-1).readingAlternates.map(s=>s.sourceId),['A']);
      await render(groups,false,'library');
      assert.match(cards()[0].textContent,/第二章/);
      assert.match(cards()[0].textContent,/切换版本/);
      clean();
    }
    act(()=>root.render(null));
    await render(groups.slice(1));
    assert.equal(cards().length,1);
    assert.ok(document.activeElement === cards()[0]);
    clean();
  });
}
