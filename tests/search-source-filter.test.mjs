import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React, { act, createElement as el } from 'react';
import { createRoot } from 'react-dom/client';
import { load } from './music-renderer.mjs';
import * as navigation from '../src/core/navigation.mjs';

const frame = load('core/ViewFrame.jsx');
const deps = {
  '../core/ViewFrame.jsx':frame,
  '../core/navigation.mjs':navigation,
  '../core/useDiscovery':{ useDiscovery:() => ({}) },
  '../utils/animeGrouping.js':load('utils/animeGrouping.js'),
  './AnimeCard.jsx':({title}) => el('article', null, title),
  './BookDiscovery.jsx':{},
  './ReadingRuleUpdates.jsx':() => null,
};
deps['./SearchResults.jsx'] = load('components/SearchResults.jsx', deps);
const groups = ['A','B'].map((id,i) => ({
  sourceId:id, sourceName:'来源'+id,
  items:[{ sourceId:id, title:i ? '故事乙' : '故事甲', detailUrl:'offline:'+id }],
}));

for (const name of ['NovelView','ComicView','SearchView']) {
  test(name + ' retains a pending or failed source and forgets it when removed', async t => {
    const View = load('components/'+name+'.jsx', deps).default;
    const {window} = new JSDOM('<main></main>');
    const {document} = window;
    const stubs = {window, document, IS_REACT_ACT_ENVIRONMENT:true};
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
    const views = {};
    const query = '故事';
    const render = (results, loading = false) => act(async () => {
      root.render(el(frame.default, {views, page:'search', scope:JSON.stringify([query,'all'])},
        el(View, {
          subPage:'search', settings:{}, favorites:[], history:[],
          searchQuery:query, searchResults:results, searchLoading:loading,
          query, results, loading, sources, scope:'all',
        })));
    });
    const titles = () => Array.from(document.querySelectorAll('article'), el => el.textContent);

    await render(groups);
    act(() => Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('来源A')).click());
    assert.deepEqual(titles(), ['故事甲']);
    act(() => root.render(null));
    await render([], true);
    assert.equal(views.search.selectedSourceId, 'A');
    await render(groups.slice(1), true);
    assert.equal(views.search.selectedSourceId, 'A');
    assert.deepEqual(titles(), [], 'partial results from B must not appear under A');
    assert.ok(document.querySelector('.il-source-filter button:not(:disabled)'));
    await render([]);
    assert.equal(views.search.selectedSourceId, 'A');
    assert.doesNotMatch(document.body.textContent, /暂无结果|没有找到匹配/);
    await render([{...groups[0], error:'offline', items:[]}, groups[1]]);
    assert.match(document.body.textContent, /该[书漫片]源暂时不可用/);
    assert.deepEqual(titles(), []);
    assert.match(document.querySelector('.il-source-filter [aria-pressed=true]').textContent, /来源A/);
    await render(groups);
    assert.deepEqual(titles(), ['故事甲'], 'a successful retry should keep the selected source');

    act(() => root.render(null));
    await render(groups.slice(1));
    assert.deepEqual(titles(), ['故事乙']);
    assert.equal(views.search.selectedSourceId, 'ALL');
    await render(groups);
    assert.deepEqual(titles().sort(), ['故事乙','故事甲'].sort());
  });
}
