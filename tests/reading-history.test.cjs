const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const React = require('react');
const { act } = React;

async function mountReader(t, type, write) {
  const { window } = new JSDOM('<main></main>');
  const { document } = window;
  window.HTMLElement.prototype.scrollIntoView = () => {};
  const main = document.querySelector('main');
  Object.defineProperty(main, 'clientHeight', { value: 400 });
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
  const stubs = {
    '../core/useWorkspace': { useHandoff: () => null },
    '../core/locateChapter.mjs': await import('../src/core/locateChapter.mjs'),
    '../modules/novel/readingLayout.mjs': await import('../src/modules/novel/readingLayout.mjs'),
    './CrossMediaBar.jsx': () => null,
    './ChapterTickRail.jsx': () => null,
  };
  new Function('require', 'module', code)(id => stubs[id] || require(id), mod);
  const chapters = [{ name: '第一章', url: 'one' }, { name: '第二章', url: 'two' }];
  const details = async () => ({ chapters });
  window.animeBox = {
    tts: { voices: async () => [] }, appEvents: { onBossHide: () => () => {} },
    novel: { details, chapterContent: async (_, chapter) => ({ ok: true, text: '正文 ' + chapter.name }) },
    comic: {
      details, pages: async (_, chapter) => ({
        ok: true,
        pages: Array.from({ length: chapter.url === 'one' ? 4 : 2 }, (_, index) => ({
          index, url: 'https://fixture.invalid/' + chapter.url + '/' + index,
        })),
      }),
    },
  };
  const calls = [];
  root = require('react-dom/client').createRoot(main);
  await act(async () => root.render(React.createElement(mod.exports.default, {
    [type + 'Item']: { sourceId: 'sample', title: '作品', detailUrl: 'https://fixture.invalid/' },
    settings: { comicReadMode: 'page' }, favorites: [],
    onSaveHistory: row => { calls.push(row); return write(calls.length, row); },
  })));
  const article = main.querySelector('article');
  if (article) {
    Object.defineProperty(article, 'offsetHeight', { value: 1400 });
    article.getBoundingClientRect = () => ({ top: -main.scrollTop });
  }
  return {
    calls, close, main,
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
