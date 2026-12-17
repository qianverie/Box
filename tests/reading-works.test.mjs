import test from 'node:test';
import assert from 'node:assert/strict';
import {
  groupReadingWorks, loadReadingDirectory, locateReadingChapter, preferredReadingWork, readingCredit,
  readingMetadata,
} from '../src/core/readingWorks.mjs';

const item = (sourceId, patch) => ({
  sourceId, sourceName:'站点'+sourceId, title:'书 １', author:'作者：林', detailUrl:'https://'+sourceId+'.invalid/book', ...patch,
});
const entry = item('one');
const valid = {chapters:[{name:'第一章',url:'one'}, {name:'第二章',url:'two'}]};

test('matching titles require the same author or independently verifiable anonymous editions', () => {
  const cover = 'https://covers.invalid/novel/978-7.jpg';
  const duplicate = item('two',{author:'林', title:'书 1', cover});
  const related = item('three',{author:'林', title:'书 1 番外', cover});
  const conflict = item('four',{author:'夏', cover});
  const unnamed = item('five',{author:'未知',cover});
  const proxy = item('six',{author:'',cover:'http://127.0.0.1:3999/proxy-image?url='+encodeURIComponent(cover)});
  const placeholder = 'https://covers.invalid/no-cover.jpg';
  const works = groupReadingWorks([
    entry, entry, duplicate, related, conflict, unnamed, proxy,
    item('seven',{author:'未知',cover:placeholder}),item('eight',{author:'佚名',cover:placeholder}),
  ]);
  assert.deepEqual(works.map(w=>w.item.sourceId),['one','three','four','five','seven','eight']);
  assert.deepEqual(works[0].item.readingAlternates.map(i=>i.sourceId),['two']);
  assert.deepEqual(works[3].item.readingAlternates.map(i=>i.sourceId),['six']);
  assert.equal(works[0].item.cover,cover);
  assert.equal(readingCredit(works[0].item),'林');
  assert.equal(readingCredit(item('one',{author:'站点one',remarks:'站点one'})),'');
  assert.equal(readingCredit(item('one',{author:'暂无',remarks:'第 11 章'})),'第 11 章');
  assert.equal(readingCredit(item('one',{author:'',remarks:'站点one · 第11章'})),'');
});

test('only enabled candidates for the same work are eligible after a directory failure', async () => {
  const calls = [];
  const selected = { ...entry, readingAlternates:[
    entry, item('two',{author:'另一个作者'}), item('three',{title:'书 2'}), item('four'), item('five'),
    item('six',{detailUrl:'file:///not-a-book'}), item('seven'), item('eight'), item('nine'), item('ten'), item('ten'),
  ]};
  const api = {
    sourcesList:async () => selected.readingAlternates.filter(i=>i.sourceId!=='five').map(i=>({id:i.sourceId, enabled:i.sourceId !== 'four'})),
    details:async (id, _, refresh) => {
      assert.equal(refresh,true);
      calls.push(id);
      if (id==='one') throw Error('offline');
      if (id==='seven') return {...valid,author:'不同作者'};
      if (id==='eight') return {...valid,title:'另一部作品'};
      if (id==='nine') return {chapters:[{}]};
      return valid;
    },
  };
  const result = await loadReadingDirectory(api, selected, true);
  assert.deepEqual(calls,['one','seven','eight','nine','ten']);
  assert.equal(result.resolvedSourceId,'ten');
  assert.equal(result.resolvedDetailUrl,item('ten').detailUrl);
  assert.equal(locateReadingChapter(selected,result,{chapterIndex:1}),-1);
  assert.equal(locateReadingChapter(selected,result,{episodeName:'第二章',chapterIndex:0}),1);
  assert.equal(locateReadingChapter(selected,result,{episodeName:'第三章',chapterIndex:0}),-1);
  assert.equal(locateReadingChapter(selected,result,null),0);
});

test('previously used editions remain attached to their original history record and a trusted refresh can restore them', async () => {
  const alternate = item('two',{detailUrl:'https://two.invalid/?bookId=2'});
  const [{item:selected}] = groupReadingWorks([entry,alternate]);
  const api = {
    sourcesList:async () => [{id:'one'},{id:'two'}],
    details:async id => id==='one' ? {chapters:[]} : valid,
  };
  const directory = await loadReadingDirectory(api,selected);
  const saved = {...entry, ...readingMetadata(selected,directory)};
  const [{item:reordered}] = groupReadingWorks([alternate,entry]);
  const restored = preferredReadingWork(reordered,[saved],[]);
  assert.equal(restored.sourceId,'one');
  assert.equal(restored.readingVersion,JSON.stringify(['two',alternate.detailUrl]));
  const calls = [];
  const loaded = await loadReadingDirectory({...api,details:async id => {calls.push(id);return valid;}},restored);
  assert.deepEqual(calls,['two']);
  assert.equal(locateReadingChapter(restored,loaded,{chapterIndex:1}),1);
  const missing = await loadReadingDirectory({...api,sourcesList:async()=>[],details:async()=>valid},restored);
  assert.equal(missing.resolvedSourceId,'one');
  assert.equal(locateReadingChapter(restored,missing,{chapterIndex:1}),-1);
});

test('closing the reader cancels additional attempts and a failed preference lookup cannot trigger an unknown site', async () => {
  const [{item:selected}] = groupReadingWorks([entry,item('two')]);
  const calls = [];
  let cancelled = false;
  const api = {
    sourcesList:async () => [{id:'one'},{id:'two'}],
    details:async id => { calls.push(id); cancelled = true; return {chapters:[]}; },
  };
  assert.equal(await loadReadingDirectory(api,selected,false,()=>cancelled),null);
  assert.deepEqual(calls,['one']);
  await assert.rejects(loadReadingDirectory({...api, sourcesList:async()=>{throw Error('ipc error');}},selected),/目录暂不可用/);
  assert.deepEqual(calls,['one','one']);
});
