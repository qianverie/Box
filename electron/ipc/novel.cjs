const {
  DEFAULT_NOVEL_SOURCES,
  searchNovelsAll,
  fetchNovelDiscover,
  fetchNovelDetails,
  fetchNovelChapterContent,
  parseLegadoBookSources,
} = require('../services/novelEngine.cjs');
const { TTS_VOICES, synthesizeTts } = require('../services/ttsEngine.cjs');

const { createNovelCache } = require('../services/novelCache.cjs');

function register(handle, { store, streamProxy, downloadManager }) {
  const cache = createNovelCache(store?.dataDir);
  const getNovelSourcesFiltered = () => {
    const stored = store.getJsonList('novelSources', []);
    const merged = stored.length ? stored : DEFAULT_NOVEL_SOURCES;
    const existingIds = new Set(merged.map((s) => s.id));
    const full = [...merged];
    for (const d of DEFAULT_NOVEL_SOURCES) {
      if (!existingIds.has(d.id)) full.push(d);
    }
    return full
      .filter((s) => s.category !== 'nsfw')
      .sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99));
  };

  const requireSource = id => {
    const src = getNovelSourcesFiltered().find(s => s.id === id);
    if (!src) throw Error('书源已移除，请在书架中换源，原进度已保留');
    return src;
  };
  handle('novel:sourcesList', () => getNovelSourcesFiltered());
  handle('novel:sourcesSave', (incoming) => {
    store.saveJsonList('novelSources', (incoming || []).filter((s) => s.category !== 'nsfw'));
    return getNovelSourcesFiltered();
  });
  handle('novel:importLegado', (rawJson) => {
    const imported = parseLegadoBookSources(rawJson);
    if (!imported.length) throw new Error('未解析出有效 Legado 书源（需包含 bookSourceName、bookSourceUrl、searchUrl）');
    const cur = store.getJsonList('novelSources', DEFAULT_NOVEL_SOURCES);
    const byId = new Map(cur.map((s) => [s.id, s]));
    for (const item of imported) byId.set(item.id, item);
    store.saveJsonList('novelSources', Array.from(byId.values()));
    return { importedCount: imported.length, sources: getNovelSourcesFiltered() };
  });
  handle('novel:discover', refresh => fetchNovelDiscover(streamProxy, cache, refresh === true));
  handle('novel:searchAll', ({ keyword }) =>
    searchNovelsAll(getNovelSourcesFiltered(), keyword, { streamProxy })
  );
  handle('novel:details', ({ sourceId, novelItem, refresh }) => {
    const src = requireSource(sourceId);
    return cache.details(sourceId, novelItem.detailUrl, () => fetchNovelDetails(src, novelItem, streamProxy), refresh);
  });
  handle('novel:chapterContent', ({ sourceId, chapter, bookUrl }) => {
    const src = requireSource(sourceId);
    return cache.chapter(sourceId, bookUrl, chapter, () => fetchNovelChapterContent(src, chapter));
  });
  handle('novel:cachedChapters', ({sourceId, bookUrl, chapters}) => {
    requireSource(sourceId);
    return cache.cached(sourceId, bookUrl, chapters);
  });
  handle('novel:clearCache', ({sourceId, bookUrl}) => {
    requireSource(sourceId);
    return cache.clear(sourceId, bookUrl);
  });
  handle('downloads:novelExport', ({ novelTitle, author, chapters, sourceId, format }) => {
    const src = requireSource(sourceId);
    return downloadManager.enqueueNovelExport({ novelTitle, author, chapters, source: src, format });
  });
  handle('tts:voices', () => TTS_VOICES);
  handle('tts:synthesize', (payload) => synthesizeTts(payload || {}));
}

module.exports = { id: 'novel', register };
