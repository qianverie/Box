import test from 'node:test';
import assert from 'node:assert/strict';
import {
  groupReadingWorks, loadReadingDirectory, locateReadingChapter, preferredReadingWork, readingCredit,
  readingMetadata, readingRecordMatches, readingVersion, readingWorkInSearch,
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

const alice = item('tw',{category:'comic',title:'彌留之國的愛麗絲 9.8分',author:'作者：麻生羽呂',
  cover:'https://cover.invalid/a.jpg',detailUrl:'https://tw.invalid/view?book=%2Fa&v=1'});
const mirror = item('cn',{category:'comic',title:'弥留之国的爱丽丝 [评分 9.8]',author:'麻生羽吕',
  cover:'https://cover.invalid/b.png',detailUrl:'https://cn.invalid/book?q=1&v=%2f'});
const groups = (...items) => items.map(row => ({sourceId:row.sourceId,sourceName:row.sourceName,items:[row]}));
const sources = (...rows) => async () => rows.map(row => ({id:row.sourceId}));

test('ratings and traditional script normalize only the identity, preserving spelling, keys and signed addresses', async () => {
  const works = groupReadingWorks([alice,mirror]);
  assert.equal(works.length,1);
  const {item:book,key} = works[0];
  assert.equal(book.title,'彌留之國的愛麗絲');
  assert.equal(book.author,'麻生羽呂');
  assert.equal(book.detailUrl,alice.detailUrl);
  assert.equal(book.readingAlternates[0].title,'弥留之国的爱丽丝');
  assert.equal(book.readingAlternates[0].detailUrl,mirror.detailUrl);
  assert.equal(groupReadingWorks([mirror,alice])[0].key,key);
  assert.equal(alice.title,'彌留之國的愛麗絲 9.8分');
  const historic = {...mirror,title:'弥留之国的爱丽丝',key:'comic::cn::'+mirror.detailUrl,
    readingVersion:readingVersion(alice),episodeName:'第二章',chapterIndex:1};
  const restored = preferredReadingWork(book,[historic],[]);
  assert.equal(restored.key,historic.key);
  assert.equal(restored.detailUrl,mirror.detailUrl);
  const calls = [];
  const loaded = await loadReadingDirectory({
    sourcesList:sources(alice,mirror),
    details:async (id,hit) => {
      calls.push([id,hit.detailUrl]);
      return {...valid,title:alice.title,author:'麻生羽吕'};
    },
  },restored);
  assert.deepEqual(calls,[['tw',alice.detailUrl]]);
  assert.equal(loaded.title,'彌留之國的愛麗絲');
  assert.equal(locateReadingChapter(restored,loaded,historic),1);
  assert.equal(readingMetadata(restored,loaded).editionKind,'original');
});

test('original credit, drawing credit, installment and edition are independent hard boundaries', () => {
  const art = {category:'comic',title:'龍族',author:'江南',originalAuthor:'江南',artist:'画师Ａ',editionKind:'adaptation'};
  const one = item('a',art);
  const two = item('b',{...art,title:'龙族 9.8分',artist:'畫師A',cover:'https://image.invalid/2.jpg'});
  const variants = [
    {author:'另一个人'}, {originalAuthor:'不同原著'}, {artist:'画师B'}, {artist:''},
    {editionKind:'original'}, {editionKind:'remake'}, {editionKind:'extra'}, {editionKind:'sequel'},
    {editionKind:'unknown'}, {title:'龙族 第１卷'}, {title:'龙族 第2卷'}, {category:'novel'},
    {title:'另一部',aliases:['龙族'],intro:'龙族'},
  ].map((patch,i) => item('v'+i,{...art,...patch}));
  const works = groupReadingWorks([one,two,...variants]);
  assert.equal(works.length,1+variants.length);
  assert.deepEqual(works[0].item.readingAlternates.map(v => v.sourceId),['b']);
  const metadata = readingMetadata({...one,readingAlternates:[two,...variants]},null);
  assert.equal(metadata.artist,'画师Ａ');
  assert.equal(metadata.originalAuthor,'江南');
  assert.equal(metadata.editionKind,'adaptation');
  assert.deepEqual(metadata.readingAlternates.map(v=>v.artist),['畫師A']);
  assert.equal(metadata.readingAlternates[0].editionKind,'adaptation');
  assert.deepEqual(readingWorkInSearch(one,groups(...variants,two)).readingAlternates.map(v=>v.sourceId),['b']);
});

test('a proxy can prove a shared anonymous cover but neither a title nor a placeholder can bridge credits or editions', () => {
  const cover = 'https://img.invalid/books/978.jpg?width=480';
  const anonymous = {author:'匿名',title:'魂環',cover,editionKind:'original'};
  const a = item('a',anonymous);
  const b = item('b',{...anonymous,title:'魂环',author:'暫無作者',
    cover:'http://127.0.0.1:9000/proxy-image?url='+encodeURIComponent(cover)+'&referer=test'});
  const others = [
    item('c',{...anonymous,author:'林'}),item('d',{...anonymous,author:'夏'}),
    item('e',{...anonymous,editionKind:'remake'}),item('f',{...anonymous,cover:cover+'0'}),
  ];
  const works = groupReadingWorks([a,...others,b]);
  assert.equal(works.length,5);
  assert.deepEqual(works[0].item.readingAlternates.map(v=>v.sourceId),['b']);
  for (const address of ['', 'https://images.invalid/no%2Dcover.jpg', 'https://images.invalid/placeholder.png',
    'http://localhost:8080/img/123.jpg','data:image/png;base64,abc','https://user:pass@img.invalid/book.jpg']) {
    const shared = {cover:address,detailUrl:'https://shared.invalid/book'};
    assert.equal(groupReadingWorks([{...a,...shared},{...b,...shared}]).length,2);
  }
});

test('prior metadata cannot turn an anonymous group into a bridge to a different author', () => {
  const shared = {author:'',cover:'https://images.invalid/book-1.jpg'};
  const a = item('a',shared), b = item('b',shared);
  const [{item:book}] = groupReadingWorks([a,b]);
  const history = [{...b,author:'林',key:'old-b'}];
  const kept = preferredReadingWork(book,history,[]);
  assert.equal(kept.sourceId,'a');
  assert.equal(kept.readingAlternates.length,0);
  assert.equal(readingWorkInSearch(kept,groups(b)).readingAlternates.length,0);
  const direct = preferredReadingWork(book,[{...a,author:'夏',key:'old-a'}],[]);
  assert.equal(direct.author,'夏');
  assert.equal(direct.key,'old-a');
  assert.equal(direct.readingAlternates.length,0);
  assert.equal(locateReadingChapter(direct,valid,{...a,author:'林',chapterIndex:1}),-1);
});

test('an old same-address record keeps progress but a known changed title or edition never reuses it', () => {
  const primary = item('a',{title:'龍族',editionKind:'original'});
  const detail = {...valid,title:'龙族 9.8分'};
  const legacy = {sourceId:primary.sourceId,detailUrl:primary.detailUrl,chapterIndex:1,key:'old-key'};
  assert.equal(preferredReadingWork(primary,[legacy],[]).key,'old-key');
  assert.equal(locateReadingChapter(primary,detail,legacy),1);
  for (const patch of [{title:'龙族2'},{author:'非林'},{editionKind:'extra'}]) {
    const known = {...legacy,...patch,episodeName:'第二章'};
    assert.equal(preferredReadingWork(primary,[known],[]).key,undefined);
    assert.equal(locateReadingChapter(primary,detail,known),-1);
  }
  const cross = {...detail,resolvedSourceId:'other',resolvedDetailUrl:'another'};
  assert.equal(locateReadingChapter(primary,cross,legacy),-1);
  assert.equal(locateReadingChapter(primary,cross,{...legacy,episodeName:'第二章 9.8分'}),-1);
  assert.equal(locateReadingChapter(primary,{...cross,chapters:[{name:'第二话'}]},
    {...legacy,episodeName:'第二話'}),-1);
  assert.equal(locateReadingChapter(primary,{...cross,chapters:[{name:'第二章'},{name:'第二章'}]},
    {...legacy,episodeName:'第二章'}),-1);
});

test('fresh details cannot introduce conflicting art or version evidence into a trusted fallback',async () => {
  const work = {editionKind:'adaptation',originalAuthor:'作者甲',artist:'画师甲'};
  const rows = ['one','two','three','four','five'].map(id=>item(id,work));
  const [{item:book}] = groupReadingWorks(rows);
  const attempts = [];
  const result = await loadReadingDirectory({
    sourcesList:sources(...rows),
    details:async id => {
      attempts.push(id);
      if (id === 'one') throw Error('offline');
      if (id === 'two') return {...valid,artist:'画师乙'};
      if (id === 'three') return {...valid,originalAuthor:'作者乙'};
      if (id === 'four') return {...valid,editionKind:'remake'};
      return {...valid,title:'书 1',artist:'畫師甲'};
    },
  },book);
  assert.deepEqual(attempts,rows.map(row=>row.sourceId));
  assert.equal(result.resolvedSourceId,'five');
});

test('an anonymous candidate is disqualified if a directory uncovers a byline or a changed image', async () => {
  const info = {author:'',cover:'https://images.invalid/978.jpg'};
  const a = item('a',info), b = item('b',info);
  const [{item:book}] = groupReadingWorks([a,b]);
  for (const evidence of [{author:'夏'}, {cover:'https://images.invalid/999.jpg'}, {editionKind:'remake'}]) {
    await assert.rejects(loadReadingDirectory({sourcesList:sources(a,b),
      details:async id=>id==='a'?{chapters:[]}:{...valid,...evidence}},book), /目录暂不可用/);
  }
  const calls=[];
  await assert.rejects(loadReadingDirectory({sourcesList:sources(a,b),details:async id=>{
    calls.push(id);
    return id==='a'?{author:'林',chapters:[]}:valid;
  }},book), /目录暂不可用/);
  assert.deepEqual(calls,['a']);
  assert.equal(readingMetadata(book,{author:'林'}).readingAlternates.length,0);
});

test('late validated results keep the original locator and a changed listing invalidates an old alternate', async () => {
  const book = readingWorkInSearch(alice,groups(mirror));
  const replaced = readingWorkInSearch(book,groups({...mirror,title:'另一部作品'}));
  assert.equal(replaced.readingAlternates.length,0);
  const late = item('last',{...mirror,sourceId:'last',detailUrl:'https://last.invalid/id'});
  const calls=[];
  const result = await loadReadingDirectory({sourcesList:sources(alice,mirror,late),
    details:async id=>{calls.push(id); return id==='last'?valid:{chapters:[]};}},
    replaced,false,()=>false,async current=>readingWorkInSearch(current,groups({...mirror,author:'别人'},late)));
  assert.deepEqual(calls,['tw','last']);
  assert.equal(readingVersion(replaced,result),JSON.stringify(['last',late.detailUrl]));
  assert.equal(replaced.detailUrl,alice.detailUrl);
});

test('one address carrying contradictory editions is never a fallback, regardless of duplicate order', async () => {
  const other = item('two');
  const conflict = {...other,editionKind:'extra'};
  for (const rows of [[other,conflict],[conflict,other]]) {
    const works = groupReadingWorks([entry,...rows]);
    assert.equal(works.length,2);
    for (const work of works) {
      assert.deepEqual(work.item.readingAlternates,[]);
      assert.deepEqual(readingWorkInSearch(work.item,groups(entry,...rows)).readingAlternates,[]);
    }
    const calls=[];
    assert.deepEqual(preferredReadingWork({...entry,readingAlternates:rows},[],[]).readingAlternates,[]);
    await assert.rejects(loadReadingDirectory({sourcesList:sources(entry,other),
      details:async id=>{ calls.push(id); return id==='two'?valid:{chapters:[]}; }},
      {...entry,readingAlternates:rows}),/目录暂不可用/);
    assert.deepEqual(calls,['one']);
  }
});

test('legacy alternates inherit a missing reader domain but cannot change it',async () => {
  const other = item('two',{title:'书 1 9.8分'});
  const unrelated = item('three',{category:'comic'});
  const saved = {...entry,mediaType:'novel',category:'novel',readingAlternates:[other,unrelated],
    readingVersion:readingVersion(other)};
  const calls=[];
  const detail = await loadReadingDirectory({sourcesList:sources(entry,other,unrelated),
    details:async id=>{ calls.push(id); return valid; }},saved);
  assert.deepEqual(calls,['two']);
  assert.equal(locateReadingChapter(saved,detail,{chapterIndex:1}),1);
  assert.deepEqual(readingMetadata(saved,detail).readingAlternates.map(row=>row.sourceId),['two']);
});

test('a label-only edition survives history saving without storing descriptions or fuzzy aliases',() => {
  const one = item('one',{title:'长篇',remarks:'重绘版'});
  const mirror = item('two',{title:'長篇',editionKind:'remake',intro:'长简介',aliases:['同名书']});
  const [{item:book}] = groupReadingWorks([one,mirror,item('original',{title:'长篇',isOriginal:true})]);
  assert.equal(book.readingAlternates.length,1);
  const saved = readingMetadata(book,valid);
  assert.equal(saved.editionKind,'remake');
  assert.equal(saved.readingAlternates[0].editionKind,'remake');
  assert.equal(saved.readingAlternates[0].intro,undefined);
  assert.equal(saved.readingAlternates[0].aliases,undefined);
});

test('a contradicted primary cannot return as a fallback when another address resumes',async()=>{
  const a=item('a'), b=item('b');
  const [{item:book}]=groupReadingWorks([a,b]);
  const resumed=preferredReadingWork(book,[{...a,author:'乙'},b],[]);
  assert.equal(resumed.sourceId,'b');
  assert.deepEqual(resumed.readingAlternates,[]);
  assert.deepEqual(readingWorkInSearch(resumed,[{sourceId:'a',items:[a]}]).readingAlternates,[]);
  const calls=[];
  await assert.rejects(loadReadingDirectory({sourcesList:async()=>[{id:'a'},{id:'b'}],
    details:async id=>{calls.push(id);return {chapters:[]};}},resumed));
  assert.deepEqual(calls,['b']);
});

test('readingRecordMatches binds a record to the exact locator and rejects known identity conflicts', () => {
  const hit = {...alice,originalAuthor:'麻生羽呂',artist:'画师一',key:'original-entry'};
  const legacy = {sourceId:hit.sourceId,detailUrl:hit.detailUrl};
  assert.equal(readingRecordMatches(hit,legacy),true);
  assert.equal(readingRecordMatches(hit,{...legacy,title:'弥留之国的爱丽丝',author:'麻生羽吕'}),true);
  assert.equal(readingRecordMatches(hit,{...hit,artist:'畫師一'}),true);
  assert.equal(readingRecordMatches(hit,null),false);
  for (const patch of [{sourceId:'other'}, {detailUrl:hit.detailUrl+'&variant=2'}, {title:'另一部作品'},
    {author:'乙'}, {artist:'画师二'}, {originalAuthor:'他人'}, {editionKind:'extra'}, {category:'novel'}]) {
    assert.equal(readingRecordMatches(hit,{...hit,...patch}),false,JSON.stringify(patch));
  }
  const second = {...mirror, originalAuthor:'麻生羽吕',artist:'畫師一',key:'alternate-entry'};
  const [{item:book}] = groupReadingWorks([hit,second]);
  const [other] = book.readingAlternates;
  assert.equal(book.key,'original-entry');
  assert.equal(other.key,'alternate-entry');
  assert.equal(readingRecordMatches(other,second,book),true);
  assert.equal(readingRecordMatches(other,{...second,artist:'画师二'},book),false);
  const anonymous = {...second,author:'',artist:'',originalAuthor:'',cover:hit.cover};
  assert.equal(readingRecordMatches(anonymous,second,book),false);
});
