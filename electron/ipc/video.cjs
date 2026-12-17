const fs = require('fs');
const { RuleUpdates } = require('../services/ruleUpdates.cjs');
const {
  updateSourceBaseUrl,
  searchSource,
  fetchSourceDetails,
  probeSourceConnectivity,
  fetchKazumiRegistry,
  fetchKazumiRule,
} = require('../services/sourceEngine.cjs');
const { fetchWeeklyCalendar } = require('../services/bangumi.cjs');
const { fetchDiscoverFeeds, fetchIndexCatalog, getVideoShelf } = require('../services/discoverFeeds.cjs');
const { pickBestPlayableSource } = require('../services/bestSource.cjs');

function register(handle, {
  store, streamProxy, downloadManager, getWindow, registerSearch,
  dialog, resolveEpisodeStream, cancelActiveSniff, isAdBlockEnabled,
}) {
  const visibleSources = (list) => list.filter((s) => s.category !== 'nsfw');

  // Sources
  const rules = new RuleUpdates(store);
  handle('rules:status', () => rules.status());
  handle('rules:checkDue', () => rules.checkDue());
  handle('rules:check', () => rules.check());
  handle('rules:open', async (_, sender) => {
    const result = await dialog.showOpenDialog(getWindow(sender), {
      title: '预览影视规则包', filters: [{ name: 'Interlude 影视规则', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const file = result.filePaths[0];
    if ((await fs.promises.stat(file)).size > 512 * 1024) throw new Error('规则包超过 512 KB');
    return rules.check(await fs.promises.readFile(file, 'utf8'));
  });
  handle('rules:apply', (token) => visibleSources(rules.apply(token)));
  handle('rules:rollback', () => visibleSources(rules.rollback()));
  handle('sources:list', () => visibleSources(store.getSources()));
  handle('sources:save', (incomingSources) => {
    return visibleSources(store.saveSources(visibleSources(incomingSources || [])));
  });
  handle('sources:reset', () => visibleSources(store.resetDefaultSources()));
  handle('sources:updateBaseUrl', ({ sourceId, newBaseUrl }) => {
    const list = store.getSources();
    const updated = list.map((src) => (src.id === sourceId ? updateSourceBaseUrl(src, newBaseUrl) : src));
    return visibleSources(store.saveSources(updated));
  });
  handle('sources:probe', async (sourceId) => {
    const src = store.getSources().find((s) => s.id === sourceId);
    if (!src) return { ok: false, message: '片源不存在' };
    return probeSourceConnectivity(src);
  });
  handle('sources:kazumiIndex', () => fetchKazumiRegistry());
  handle('sources:kazumiInstall', async (name) => {
    const rule = await fetchKazumiRule(name);
    const list = store.getSources();
    const idx = list.findIndex((s) => s.id === rule.id || s.name === rule.name);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...rule, enabled: list[idx].enabled };
    } else {
      list.push(rule);
    }
    return visibleSources(store.saveSources(list));
  });

  // Search & Details & Stream Sniffing
  const searchPlan = (payload) => {
    const keyword = typeof payload === 'string' ? payload : payload?.keyword || '';
    const scope = typeof payload === 'string' ? 'all' : payload?.scope || 'all';
    const cfg = store.getSettings();
    const movieOn = cfg.enableMovieSources !== false;

    const enabled = store.getSources().filter((s) => {
      if (s.enabled === false) return false;
      const cat = s.category || 'anime';
      if (cat === 'nsfw') return false;
      if (cat === 'movie' && !movieOn) return false;
      if (scope === 'anime') return cat === 'anime';
      if (scope === 'movie') return cat === 'movie';
      return cat === 'anime' || (cat === 'movie' && movieOn);
    });
    return enabled.map(src => ({
      sourceId: src.id,
      sourceName: src.title || src.name || src.id,
      run: signal => searchSource(src, keyword, 12000, signal),
    }));
  };
  registerSearch?.('video', searchPlan);
  handle('anime:searchAll', async payload => Promise.all(searchPlan(payload).map(source => source.run())));

  handle('anime:searchOne', async ({ sourceId, keyword }) => {
    const src = store.getSources().find((s) => s.id === sourceId);
    if (!src) throw new Error('片源不存在');
    return searchSource(src, keyword);
  });

  handle('anime:details', async ({ sourceId, animeItem }) => {
    const src = store.getSources().find((s) => s.id === sourceId);
    if (!src) throw new Error('片源不存在');
    const timeoutMs = store.getSettings().autoSelectBestSource === false ? 12000 : 5000;
    return fetchSourceDetails(src, animeItem, timeoutMs);
  });

  handle('anime:resolveStream', async ({ sourceId, episode }, sender) => {
    const src = store.getSources().find((s) => s.id === sourceId);
    const settings = store.getSettings();
    const result = await resolveEpisodeStream({
      owner: sender?.id ?? 'player',
      episode,
      source: src,
      adBlockEnabledFn: isAdBlockEnabled,
      timeoutMs: settings.sniffTimeoutMs || 16000,
    });
    if (result.ok && result.streamUrl && settings.useStreamProxy !== false && streamProxy) {
      return {
        ...result,
        rawStreamUrl: result.streamUrl,
        playUrl: streamProxy.buildProxyUrl(result.streamUrl, result.referer, result.userAgent),
      };
    }
    return {
      ...result,
      rawStreamUrl: result.streamUrl || '',
      playUrl: result.streamUrl || '',
    };
  });

  handle('anime:cancelSniff', (_, sender) => {
    cancelActiveSniff(sender?.id ?? 'player');
    return true;
  });

  handle('anime:pickBestSource', async ({ animeItem, matchedSources = [], episodeIndex = 0, episodeName, excludeSourceIds, discover }) => {
    const cfg = store.getSettings();
    return pickBestPlayableSource({
      sources: store.getSources(),
      animeItem,
      matchedSources,
      episodeIndex,
      episodeName,
      excludeSourceIds,
      discover: discover === true,
      includeMovies: cfg.enableMovieSources !== false,
    });
  });

  // Bangumi Calendar & Discover Feeds
  handle('bangumi:calendar', (forceRefresh) => fetchWeeklyCalendar(store, forceRefresh));
  handle('discover:peekFeeds', page => getVideoShelf(store)?.peek({
    page, sources:store.getSources(), includeMovies:store.getSettings().enableMovieSources !== false,
  }) ?? null);
  handle('discover:feeds', ({ page = 1, force = false } = {}) => {
    const cfg = store.getSettings();
    return fetchDiscoverFeeds({
      store,
      sources: store.getSources(),
      includeMovies: cfg.enableMovieSources !== false,
      page,
      force,
    });
  });
  handle('discover:index', (params = {}) => {
    const cfg = store.getSettings();
    return fetchIndexCatalog({
      ...params,
      sources: store.getSources(),
      includeMovies: cfg.enableMovieSources !== false,
    });
  });

  handle('animePrefs:get', (key) => store.getAnimePref(key));
  handle('animePrefs:set', ({ key, patch }) => store.setAnimePref(key, patch));

  handle('downloads:start', ({ animeTitle, episode, sourceId, streamInfo }) => {
    const src = store.getSources().find((s) => s.id === sourceId);
    return downloadManager.enqueue({ animeTitle, episode, source: src, streamInfo });
  });
}

module.exports = { id: 'video', register };
