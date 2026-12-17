const {
  DEFAULT_COMIC_SOURCES,
  searchComicsAll,
  fetchComicDiscover,
  getComicDiscoveryCache,
  peekComicDiscover,
  fetchComicDetails,
  fetchComicPages,
} = require('../services/comicEngine.cjs');
const { registerReadingRules, readingSearch, readingSearchPlan, readingDetails, readingLink } = require('../services/readingRules.cjs');

function register(handle, context) {
  const { store, streamProxy, downloadManager } = context;
  const getComicSourcesFiltered = () => {
    const stored = store.getJsonList('comicSources', []);
    const merged = stored.length ? stored : DEFAULT_COMIC_SOURCES;
    const defMap = new Map(DEFAULT_COMIC_SOURCES.map((d) => [d.id, d]));
    const out = merged.map((s) => (defMap.has(s.id) ? { ...defMap.get(s.id), enabled: s.enabled, priority: s.priority } : s));
    const existingIds = new Set(out.map((s) => s.id));
    for (const d of DEFAULT_COMIC_SOURCES) {
      if (!existingIds.has(d.id)) out.push(d);
    }
    return out
      .filter((s) => s.category !== 'nsfw')
      .sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99));
  };

  const requireSource = id => {
    const src = getComicSourcesFiltered().find(s => s.id === id);
    if (!src) throw Error('漫画源已移除，请在书架中换源，原进度已保留');
    return src;
  };
  registerReadingRules(handle, context, 'comic', DEFAULT_COMIC_SOURCES, getComicSourcesFiltered);
  handle('comic:sourcesList', () => getComicSourcesFiltered());
  handle('comic:sourcesSave', (incoming) => {
    store.saveJsonList('comicSources', (incoming || []).filter((s) => s.category !== 'nsfw'));
    return getComicSourcesFiltered();
  });
  const cache = getComicDiscoveryCache(store);
  handle('comic:discover', refresh => fetchComicDiscover({ streamProxy, cache, refresh:refresh === true }));
  handle('comic:peekDiscovery', () => peekComicDiscover(streamProxy, cache));
  context.registerSearch?.('comic', ({ keyword }) =>
    readingSearchPlan(getComicSourcesFiltered(), keyword, streamProxy, searchComicsAll));
  handle('comic:searchAll', ({ keyword }) => {
    const sources = getComicSourcesFiltered();
    return readingSearch(sources, searchComicsAll(sources, keyword, { streamProxy }));
  });
  handle('comic:details', ({ sourceId, comicItem }) => {
    const src = requireSource(sourceId);
    return readingDetails(src, fetchComicDetails(src, readingLink(src, comicItem, 'detailUrl'), streamProxy));
  });
  handle('comic:pages', ({ sourceId, chapter }) => {
    const src = requireSource(sourceId);
    return fetchComicPages(src, readingLink(src, chapter, 'url'), streamProxy);
  });
  handle('downloads:comicChapter', ({ comicTitle, chapter, sourceId, format }) => {
    const src = requireSource(sourceId);
    return downloadManager.enqueueComicChapter({ comicTitle, chapter: readingLink(src, chapter, 'url'), source: src, format });
  });
}

module.exports = { id: 'comic', register };
