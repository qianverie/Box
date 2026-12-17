const {
  DEFAULT_NOVEL_SOURCES,
  searchNovelsAll,
  fetchNovelDiscover,
  peekNovelDiscover,
  fetchNovelDetails,
  fetchNovelChapterContent,
  parseLegadoBookSources,
  mergeLegadoBookSources,
} = require('../services/novelEngine.cjs');
const { TTS_VOICES, synthesizeTts } = require('../services/ttsEngine.cjs');

const { getNovelCache } = require('../services/novelCache.cjs');
const { registerReadingRules, readingSearch, readingSearchPlan, readingDetails, readingLink, ruleHash } = require('../services/readingRules.cjs');

// Derive the same canonical address IDs used for imports, including the original shelf identity.
function addressIds(source) {
  const addresses = [source.legado];
  if (source._readingOrigin) {
    addresses.push({ ...source.legado, bookSourceUrl: readingLink(source, source, 'baseURL', true).baseURL });
  }
  return parseLegadoBookSources(addresses).map(s => s.id);
}

function validateImports(sources, imported) {
  const incoming = new Set(imported.map(s => s.id));
  const owners = new Map();
  for (const source of sources) {
    if (source.mode !== 'legado') continue;
    const [live, original = live] = addressIds(source);
    if (original !== live && incoming.has(original)) throw Error('此书源已换域名，请用当前地址导入或先回退规则');
    if (!incoming.has(live)) continue;
    // Legacy duplicates of one original site share updates. Independent sites must never do so.
    if (owners.has(live) && owners.get(live) !== original) throw Error('书源地址存在冲突，已取消整批导入');
    owners.set(live, original);
  }
}

function validateMoves(sources, staged) {
  const moved = sources.filter(s => s.mode === 'legado' && staged.has(s.id) && staged.get(s.id).baseURL !== s.baseURL);
  if (!moved.length) return;
  const reserved = new Map();
  for (const source of sources) {
    if (source.mode !== 'legado') continue;
    for (const id of addressIds(source)) {
      reserved.set(id, reserved.has(id) ? null : source.id);
    }
  }
  for (const source of moved) {
    const [next] = parseLegadoBookSources(staged.get(source.id).legado);
    if (!next || (reserved.has(next.id) && reserved.get(next.id) !== source.id)) {
      throw Error('规则包无效，目标地址与其他 Legado 书源冲突');
    }
    reserved.set(next.id, source.id);
  }
}

function register(handle, context) {
  const { store, streamProxy, downloadManager } = context;
  const cache = getNovelCache(store);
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
  registerReadingRules(handle, context, 'novel', DEFAULT_NOVEL_SOURCES, getNovelSourcesFiltered, validateMoves);
  // Direct Legado imports can change selectors without a versioned package.
  const revision = src => (src.mode === 'legado' || src._readingVersion) ? ruleHash(src) : '';
  handle('novel:sourcesList', () => getNovelSourcesFiltered());
  handle('novel:sourcesSave', (incoming) => {
    store.saveJsonList('novelSources', (incoming || []).filter((s) => s.category !== 'nsfw'));
    return getNovelSourcesFiltered();
  });
  handle('novel:importLegado', (rawJson) => {
    const imported = parseLegadoBookSources(rawJson);
    if (!imported.length) throw new Error('未解析出有效 Legado 书源（需包含 bookSourceName、bookSourceUrl、searchUrl）');
    const cur = store.getJsonList('novelSources', DEFAULT_NOVEL_SOURCES);
    validateImports(cur, imported);
    store.saveJsonList('novelSources', mergeLegadoBookSources(cur, imported));
    return { importedCount: imported.length, sources: getNovelSourcesFiltered() };
  });
  handle('novel:discover', refresh => fetchNovelDiscover(streamProxy, cache, refresh === true));
  handle('novel:peekDiscovery', () => peekNovelDiscover(streamProxy, cache));
  context.registerSearch?.('novel', ({ keyword }) =>
    readingSearchPlan(getNovelSourcesFiltered(), keyword, streamProxy, searchNovelsAll));
  handle('novel:searchAll', ({ keyword }) => {
    const sources = getNovelSourcesFiltered();
    return readingSearch(sources, searchNovelsAll(sources, keyword, { streamProxy }));
  });
  handle('novel:details', ({ sourceId, novelItem, refresh }) => {
    const src = requireSource(sourceId);
    const live = readingLink(src, novelItem, 'detailUrl');
    return cache.details(sourceId, novelItem.detailUrl,
      () => readingDetails(src, fetchNovelDetails(src, live, streamProxy)), refresh, revision(src));
  });
  handle('novel:chapterContent', ({ sourceId, chapter, bookUrl }) => {
    const src = requireSource(sourceId);
    return cache.chapter(sourceId, bookUrl, chapter,
      () => fetchNovelChapterContent(src, readingLink(src, chapter, 'url')), revision(src));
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
    const live = src._readingOrigin ? chapters.map(ch => readingLink(src, ch, 'url')) : chapters;
    return downloadManager.enqueueNovelExport({ novelTitle, author, chapters: live, source: src, format });
  });
  handle('tts:voices', () => TTS_VOICES);
  handle('tts:synthesize', (payload) => synthesizeTts(payload || {}));
}

module.exports = { id: 'novel', register };
