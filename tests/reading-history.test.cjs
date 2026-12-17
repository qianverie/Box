const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const React = require('react');
const { act } = React;

async function mountReader(t, type, write, options = {}) {
  const { window } = new JSDOM('<main></main>');
  const { document } = window;
  window.HTMLElement.prototype.scrollIntoView = () => {};
  const main = document.querySelector('main');
  Object.defineProperty(main, 'clientHeight', { value: 400 });
  options.measure?.(window, main);
  const globals = { window, document, Image: window.Image, IS_REACT_ACT_ENVIRONMENT: true };
  const before = Object.getOwnPropertyDescriptors(global);
  Object.assign(global, globals);
  let root;
  const close = async () => {
    if (root) await act(async () => root.unmount());
    root = null;
  };
  t.after(async () => {
    await close();
    window.close();
    for (const key of Object.keys(globals)) {
      if (before[key]) Object.defineProperty(global, key, before[key]);
      else delete global[key];
    }
  });

  const path = type === 'novel' ? '../src/components/NovelReader.jsx' : '../src/components/ComicReader.jsx';
  const source = fs.readFileSync(require.resolve(path), 'utf8');
  const { code } = require('esbuild').transformSync(source, { loader: 'jsx', format: 'cjs' });
  const mod = { exports: {} };
  let capture, handoff;
  const stubs = {
    '../core/useWorkspace': { useHandoff: read => { capture = read; return handoff; } },
    '../core/readingWorks.mjs': await import('../src/core/readingWorks.mjs'),
    '../modules/novel/readingLayout.mjs': await import('../src/modules/novel/readingLayout.mjs'),
    './CrossMediaBar.jsx': () => null,
    './ChapterTickRail.jsx': () => null,
    './ReaderPanel.jsx': (() => {
      const module = {exports:{}};
      const jsx = fs.readFileSync(require.resolve('../src/components/ReaderPanel.jsx'),'utf8');
      new Function('require','module',require('esbuild').transformSync(jsx,{loader:'jsx',format:'cjs'}).code)(require,module);
      return module.exports;
    })(),
  };
  new Function('require', 'module', code)(id => stubs[id] || require(id), mod);
  const chapters = [{ name: '第一章', url: 'one' }, { name: '第二章', url: 'two' }];
  const details = async () => ({ chapters });
  window.animeBox = {
    tts: { voices: async () => [] }, appEvents: { onBossHide: () => () => {} },
    novel: { details, cachedChapters:async () => [], chapterContent: async (_, chapter) => ({ ok: true, text: '正文 ' + chapter.name }) },
    comic: {
      details, pages: async (_, chapter) => ({
        ok: true,
        pages: Array.from({ length: chapter.url === 'one' ? 4 : 2 }, (_, index) => ({
          index, url: 'https://fixture.invalid/' + chapter.url + '/' + index,
        })),
      }),
    },
  };
  Object.assign(window.animeBox[type], options.api);
  const calls = [];
  root = require('react-dom/client').createRoot(main);
  function Frame({context}) {
    // The actual ViewFrame resets the shared <main> after its child mounts.
    React.useLayoutEffect(() => { main.scrollTop = 0; }, []);
    return React.createElement(mod.exports.default, {
      [type + 'Item']: options.item || { sourceId: 'sample', title: '作品', detailUrl: 'https://fixture.invalid/' },
      initialContext:context,
      settings: { comicReadMode: 'page', ...options.settings }, favorites: [],
      onSaveHistory: row => { calls.push(row); return write(calls.length, row); },
    });
  }
  const mount = context => act(async () => root.render(React.createElement(Frame,{context})));
  await mount(options.context);
  const article = main.querySelector('article');
  if (article && !options.measure) {
    Object.defineProperty(article, 'offsetHeight', { value: 1400 });
    article.getBoundingClientRect = () => ({ top: -main.scrollTop });
  }
  return {
    calls, close, main, capture:() => capture(),
    reopen:async (saved=capture(), context=saved.context) => {
      await act(async () => root.render(null));
      handoff = structuredClone(saved);
      await mount(context);
    },
    scroll: ratio => {
      main.scrollTop = ratio * 1000;
      main.dispatchEvent(new window.Event('scroll'));
    },
    hide: () => act(async () => { window.dispatchEvent(new window.Event('pagehide')); }),
    click: name => act(async () => {
      [...main.querySelectorAll('button')].find(b => b.textContent.trim() === name).click();
    }),
  };
}

test('returning to a novel restores the exact scroll before and inside the article without loading again', async t => {
  let requests = 0;
  const reader = await mountReader(t,'novel',()=>true,{
    context:{chapterIndex:1},
    api:{chapterContent:async () => ({ok:true,text:'原文 ' + (++requests)})},
    measure(win,main) {
      Object.defineProperty(win.HTMLElement.prototype,'offsetHeight',{get(){return this.tagName==='ARTICLE' ? 1400 : 0;}});
      win.HTMLElement.prototype.getBoundingClientRect = function() {
        return {top:this.tagName==='ARTICLE' ? 130 - main.scrollTop : 0};
      };
    },
  });
  for (const top of [28,475,940]) {
    reader.main.scrollTop = top;
    await reader.reopen();
    assert.equal(reader.main.scrollTop, top);
    assert.equal(reader.main.querySelector('article h2').textContent,'第二章');
    assert.match(reader.main.textContent,/原文 1/);
    assert.equal(requests,1);
  }
  await reader.click('上一章');
  assert.match(reader.main.textContent,/原文 2/);
  assert.equal(reader.main.scrollTop,0);
});

test('a strip returns to the same point inside an image, including the first, before scroll events fire', async t => {
  const reader = await mountReader(t,'comic',()=>true,{
    settings:{comicReadMode:'strip'},
    measure(win,main) {
      win.HTMLImageElement.prototype.getBoundingClientRect = function() {
        const top = 110 + (Number(this.alt.slice(1))-1)*500 - main.scrollTop;
        return {top,height:500,bottom:top+500};
      };
    },
  });
  for (const [top,page] of [[170,0],[870,1],[1270,2]]) {
    reader.main.scrollTop = top;
    await reader.reopen();
    assert.equal(reader.main.scrollTop,top);
    assert.equal(reader.calls.at(-1).pageIndex,page);
  }
});

test('leaving while a selected chapter is loading keeps the choice without reusing any previous text', async t => {
  let offline = true;
  const reader = await mountReader(t,'novel',()=>true,{
    context:{chapterIndex:0,scrollRatio:.6},
    api:{chapterContent:async (_,chapter) => offline ? new Promise(()=>{}) : {ok:true,text:chapter.url}},
  });
  await reader.click('目录 (2)');
  await reader.click('第二章');
  const saved = reader.capture();
  assert.equal(saved.text,'');
  assert.equal(saved.context.chapterIndex,1);
  assert.equal(saved.context.scrollRatio,0);
  offline = false;
  await reader.reopen(saved);
  assert.equal(reader.main.querySelector('article p').textContent,'two');
});

test('comic page mode preserves the spread and direction and drops the old pages on chapter change', async t => {
  const reader = await mountReader(t,'comic',()=>true);
  await reader.click('阅读设置');
  await reader.click('单页');
  await reader.click('右→左 (日漫)');
  await reader.click('下一页');
  await reader.reopen();
  assert.deepEqual([...reader.main.querySelectorAll('img')].map(img=>img.alt),['P3','P4']);
  await reader.click('下一话');
  assert.match(reader.main.querySelector('img').src,/two\/0$/);
  assert.equal(reader.calls.at(-1).pageIndex,0);
});

for (const media of ['novel','comic']) test(media+' refuses a different chapter at the same saved index', async t => {
  const reader = await mountReader(t,media,()=>true);
  const saved = reader.capture();
  saved.detail.chapters[0].url = 'changed';
  saved.text = 'stale';
  saved.pages = [{index:0,url:'https://fixture.invalid/stale'}];
  await reader.reopen(saved);
  if (media === 'novel') assert.match(reader.main.querySelector('article').textContent,/正文 第一章/);
  else assert.match(reader.main.querySelector('img').src,/changed\/0$/);
});

const backup = {sourceId:'second', sourceName:'隐私站乙', title:'作品', author:'作者', detailUrl:'https://second.invalid/book'};
const original = {sourceId:'first', sourceName:'隐私站甲', title:'作品', author:'作者', detailUrl:'https://first.invalid/book', readingAlternates:[backup]};
const resume = {episodeName:'第二章', chapterIndex:1, pageIndex:1, scrollRatio:0.45};
const directory = [{name:'第二章', url:'two'}, {name:'第三章', url:'three'}];
const sourcesList = async () => [{id:'first'}, {id:'second'}];

for (const media of ['novel','comic']) {
  test(media + ' directory locates the active chapter and handles back and selection in place', async t => {
    const chapters = Array.from({length:451}, (_,i) => ({name:'第'+(i+1)+'章',url:'chapter-'+i}));
    const {main,click} = await mountReader(t,media,()=>true,{
      api:{details:async()=>({chapters})},context:{chapterIndex:421,episodeName:'第422章'}
    });
    const doc = main.ownerDocument;
    main.scrollTop = 550;
    await click('目录 (451)');
    assert.equal(main.querySelector('[aria-current=step]').textContent,'第422章');
    assert.equal(main.querySelector('[aria-label=章节范围]').value,'2');
    await click('正序');
    assert.equal(main.querySelector('[aria-label=章节范围]').value,'0');
    assert.equal(main.querySelector('.il-reader-chapters button').textContent,'第451章');
    const back = new window.KeyboardEvent('keydown',{key:'ArrowLeft',altKey:true,cancelable:true,bubbles:true});
    await act(async()=>doc.activeElement.dispatchEvent(back));
    assert.ok(back.defaultPrevented);
    assert.equal(main.querySelector('.il-reader-panel'),null);
    assert.equal(main.scrollTop,550);
    await click('目录 (451)');
    const mouse = new window.MouseEvent('mouseup',{button:3,cancelable:true,bubbles:true});
    await act(async()=>doc.activeElement.dispatchEvent(mouse));
    assert.ok(mouse.defaultPrevented);
    assert.equal(main.querySelector('.il-reader-panel'),null);
    const opener = [...main.querySelectorAll('[data-reader-trigger]')].find(b => b.textContent.trim() === (media==='comic'?'章节目录':'目录 (451)'));
    opener.focus();
    await act(async()=>opener.click());
    await click('第423章');
    assert.equal(main.querySelector('.il-reader-panel'),null);
    assert.equal(doc.activeElement,main.firstElementChild);
    assert.equal(main.scrollTop,0);
  });
  test(media + ' loads and prefetches from a matching backup edition while keeping the original progress key', async t => {
    const calls = [], content = [], caches = [];
    const api = {
      sourcesList,
      async details(id, item) {
        calls.push([id,item.detailUrl]);
        if (id === 'first') throw Error('隐私站甲: https://first.invalid/ unavailable');
        return {chapters:directory};
      },
      async chapterContent(id, chapter, book) {
        content.push([id,chapter.url,book]);
        return {ok:true,text:'正文'};
      },
      async cachedChapters(id, book) { caches.push([id,book]); return [0]; },
      async pages(id, chapter) {
        content.push([id,chapter.url]);
        return {ok:true, pages:[{index:0,url:'https://fixture.invalid/1'},{index:1,url:'https://fixture.invalid/2'}]};
      },
    };
    const reader = await mountReader(t,media,()=>true,{api,item:original,context:resume});
    assert.deepEqual(calls,[['first',original.detailUrl],['second',backup.detailUrl]]);
    assert.deepEqual(content, directory.map(chapter => media === 'comic' ? ['second',chapter.url] : ['second',chapter.url,backup.detailUrl]));
    assert.doesNotMatch(reader.main.textContent,/隐私站|first.invalid|second.invalid|换源|书源|漫源/);
    const [row] = reader.calls;
    assert.equal(row.key,media+'::first::'+original.detailUrl);
    assert.equal(row.chapterIndex,0);
    assert.equal(row.episodeName,'第二章');
    assert.equal(row.readingVersion,JSON.stringify(['second',backup.detailUrl]));
    assert.deepEqual(row.readingAlternates.map(x=>x.sourceId),['second']);
    if (media === 'novel') {
      assert.equal(row.scrollRatio,0.45);
      await reader.click('目录 (2)');
      assert.deepEqual(caches,[['second',backup.detailUrl]]);
    } else assert.equal(row.pageIndex,1);
  });

  test(media + ' ambiguous backup chapter names cannot open a random chapter or overwrite the previous position', async t => {
    const api = {
      sourcesList,
      details: async id => ({chapters:id === 'first' ? [] : [directory[0],{name:'第二章',url:'other'},directory[1]]}),
    };
    const reader = await mountReader(t,media,()=>true,{api,item:original,context:resume});
    assert.match(reader.main.querySelector('[role=alert]').textContent,/确认上次进度/);
    assert.deepEqual(reader.calls,[]);
    await reader.click('第三章');
    assert.equal(reader.calls.length,1);
    assert.equal(reader.calls[0].episodeName,'第三章');
    assert.equal(media === 'novel' ? reader.calls[0].scrollRatio : reader.calls[0].pageIndex,0);
  });

  test(media + ' retries failed directories in place and never displays site exceptions', async t => {
    let opened = false;
    const api = {
      sourcesList,
      details: async () => {
        if (!opened) throw Error('隐私站甲 http://internal.invalid diagnostic');
        return {chapters:directory};
      },
    };
    const reader = await mountReader(t,media,()=>true,{api,item:original});
    assert.doesNotMatch(reader.main.textContent,/隐私站|internal.invalid|diagnostic/);
    assert.match(reader.main.querySelector('[role=alert]').textContent,/目录暂不可用/);
    assert.deepEqual(reader.calls,[]);
    opened = true;
    await reader.click('重新加载');
    assert.equal(reader.calls[0].episodeName,'第二章');
    assert.equal(reader.main.querySelector('[role=alert]'),null);
  });
}

test('a failed debounced scroll save retries the same ratio on exit, including a rejected retry', async t => {
  const reader = await mountReader(t, 'novel', async n => {
    if (n === 2) return false;
    if (n === 3) throw Error('disk full');
    return true;
  });
  reader.scroll(0.2);
  reader.scroll(0.65);
  await new Promise(resolve => setTimeout(resolve, 540));
  assert.deepEqual(reader.calls.map(r => r.scrollRatio), [0, 0.65]);
  await reader.close();
  assert.deepEqual(reader.calls.map(r => r.scrollRatio), [0, 0.65, 0.65]);
});

test('novel write errors do not hide the chapter and pagehide only retries unsaved progress', async t => {
  const reader = await mountReader(t, 'novel', n => {
    if (n === 1) throw Error('write failed');
    if (n === 2) return Promise.reject(Error('failed again'));
    // A legacy callback that returns nothing counts as success.
  });
  assert.match(reader.main.querySelector('article').textContent, /正文 第一章/);
  await reader.hide();
  await reader.hide();
  await reader.close();
  assert.deepEqual(reader.calls.map(r => r.scrollRatio), [0, 0, 0]);
});

test('a late failed novel write cannot supersede a newer scroll or a prefetched chapter', async t => {
  let reject;
  const pending = new Promise((_, fail) => { reject = fail; });
  const reader = await mountReader(t, 'novel', n => n === 2 ? pending : true);
  reader.scroll(0.2);
  await reader.hide();
  reader.scroll(0.8);
  await reader.click('下一章');
  await act(async () => { reject(Error('old write failed')); });
  await reader.close();
  assert.deepEqual(reader.calls.map(r => [r.chapterIndex, r.scrollRatio]), [[0, 0], [0, 0.2], [0, 0.8], [1, 0]]);
});

test('a late comic success cannot clear a failed newer page, and exit retries only the latest page', async t => {
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  const reader = await mountReader(t, 'comic', n => n === 1 ? pending : n !== 2);
  await reader.click('下一页');
  await act(async () => { resolve(true); });
  await reader.close();
  assert.deepEqual(reader.calls.map(r => r.pageIndex), [0, 1, 1]);
});

test('comic rejection stays handled and a prefetched chapter never saves the previous page count', async t => {
  const reader = await mountReader(t, 'comic', n => n === 1 ? Promise.reject(Error('offline')) : undefined);
  await reader.hide();
  await reader.click('下一话');
  await reader.close();
  assert.deepEqual(reader.calls.map(r => [r.chapterIndex, r.duration]), [[0, 4], [0, 4], [1, 2]]);
});
