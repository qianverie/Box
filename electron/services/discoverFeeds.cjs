const { createHash } = require('node:crypto');
const { createDiscoveryStore, discoveryCover } = require('./novelCache.cjs');
const { memoryCache } = require('./memoryCache.cjs');

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const FEED_CACHE_TTL_MS = 10 * 60 * 1000;
const feedCache = new Map();
const indexCache = new Map();
const videoListingsCache = memoryCache(() => {
  let bytes = 0;
  for (const cache of [feedCache, indexCache]) {
    for (const page of cache.values()) bytes += Buffer.byteLength(JSON.stringify(page));
  }
  return bytes;
}, () => {
  feedCache.clear();
  indexCache.clear();
});
function rememberPage(cache, key, data) {
  const cutoff = Date.now() - FEED_CACHE_TTL_MS;
  for (const [id, page] of cache) if (page.fetchedAt <= cutoff) cache.delete(id);
  cache.delete(key);
  cache.set(key, data);
  while (cache.size > 32) cache.delete(cache.keys().next().value);
}

async function fetchJson(url, timeoutMs = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      headers: { 'User-Agent': DEFAULT_UA, Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return await resp.json();
  } finally {
    clearTimeout(timer);
  }
}

function getProviders(sources) {
  const providers = {};
  for (const id of ['huazidm', 'giriGiriLove', 'lzzy', 'ikunzy', 'guangsuzy']) {
    const src = sources.find(s => s.id === id && s.enabled !== false && s.category !== 'nsfw');
    const apiUrl = src?.searchApiConfig?.request?.url;
    if (apiUrl) providers[id] = { id, name: src.title, apiUrl };
  }
  return providers;
}

function feedUrl(provider, params) {
  if (!provider) throw new Error('片源不可用');
  const url = new URL(provider.apiUrl);
  for (const [key, value] of new URLSearchParams(params)) url.searchParams.set(key, value);
  return url.toString();
}

async function fetchAnimeFeed(page, providers) {
  const limit = 12;
  const offset = (Math.max(1, page) - 1) * limit;
  try {
    const j = await fetchJson(feedUrl(providers.giriGiriLove, { offset, limit }));
    const rows = j?.info?.rows || [];
    if (rows.length > 0) {
      return rows.map((row) => ({
        title: row.vod_name,
        cover: row.vod_pic || '',
        remarks: row.vod_remarks || '热播新番',
        blurb: row.vod_blurb || '',
        sourceId: 'giriGiriLove',
        sourceName: 'GiriGiri 爱动漫',
        category: 'anime',
        detailUrl: String(row.vod_id),
      }));
    }
  } catch {
    // fallback to huazidm
  }

  try {
    const j = await fetchJson(feedUrl(providers.huazidm, { page, pageSize: limit }));
    return (j?.list || []).map((row) => ({
      title: row.vodName,
      cover: row.vodPic || '',
      remarks: row.vodRemarks || row.vodArea || '动漫推荐',
      blurb: row.vodBlurb || '',
      sourceId: 'huazidm',
      sourceName: '花子动漫',
      category: 'anime',
      detailUrl: String(row.vodId),
    }));
  } catch {
    return [];
  }
}

async function fetchMacCmsCategoryFeed(providers, typeId, category, page = 1) {
  for (const p of providers) {
    try {
      const sep = p.apiUrl.includes('?') ? '&' : '?';
      const typeParam = typeId ? `&t=${typeId}` : '';
      const j = await fetchJson(`${p.apiUrl}${sep}ac=detail${typeParam}&pg=${page}`);
      const list = (j?.list || []).filter(
        (item) =>
          item?.vod_name &&
          item?.vod_id &&
          !/预告/.test(item.vod_name)
      );
      if (list.length > 0) {
        return list.slice(0, 12).map((item) => ({
          title: item.vod_name,
          cover: item.vod_pic || '',
          remarks: [item.type_name, item.vod_remarks].filter(Boolean).join(' · '),
          blurb: item.vod_blurb || '',
          sourceId: p.id,
          sourceName: p.name,
          category,
          detailUrl: String(item.vod_id),
        }));
      }
    } catch {
      // try next provider
    }
  }
  return [];
}

const shelves = new WeakMap();
const groups = ['anime','movies','series'];
const signature = (includeMovies,providers) =>
  createHash('sha256').update(JSON.stringify({includeMovies,providers})).digest('hex');

function validShelf(value) {
  const row = value?.items?.[0];
  return value?.items?.length === 1 && row?.page === 1 && Number.isFinite(row.fetchedAt) &&
    /^[a-f0-9]{64}$/.test(row.signature) && groups.some(k => row[k]?.length) &&
    groups.every(k => Array.isArray(row[k]) && row[k].length <= 12 && row[k].every(item =>
      typeof item?.title === 'string' && item.title.trim() && typeof item.detailUrl === 'string' &&
      typeof item.sourceId === 'string' && item.cover === discoveryCover(item.cover)));
}

// Only remember one public landing page. A different provider selection or
// movie filter must never show the last configuration's recommendations.
function getVideoShelf(store) {
  if (!store?.dataDir) return null;
  if (!shelves.has(store)) {
    const disk = createDiscoveryStore(store.dataDir, {folder:'video-discovery-v1',key:'video-home',valid:validShelf});
    shelves.set(store, {
      setEnabled:disk.setEnabled, stats:disk.stats, clear:disk.clearAll,
      async peek({includeMovies=true,sources=[],page=1} = {}) {
        if (page !== 1) return null;
        const copy = await disk.peekDiscovery();
        if (!copy) return null;
        const {signature:saved,...data} = copy.items[0];
        if (saved !== signature(includeMovies,getProviders(sources))) return null;
        return data;
      },
      save(data,includeMovies,providers) {
        const row = {signature:signature(includeMovies,providers), fetchedAt:data.fetchedAt, page:1};
        for (const key of groups) {
          row[key] = data[key].slice(0,12).map(item => ({
            ...item, cover:discoveryCover(item.cover),
          }));
        }
        return disk.saveDiscovery({items:[row]}).catch(()=>{});
      },
    });
  }
  return shelves.get(store);
}

async function fetchDiscoverFeeds({ includeMovies = true, page = 1, force = false, sources = [], store } = {}) {
  const providers = getProviders(sources);
  const movieProviders = [providers.lzzy, providers.ikunzy, providers.guangsuzy].filter(Boolean);
  const cacheKey = JSON.stringify({ includeMovies, page, providers });
  const cached = feedCache.get(cacheKey);
  if (!force && cached && Date.now() - cached.fetchedAt < FEED_CACHE_TTL_MS) {
    return cached;
  }

  const mayStore = videoListingsCache.begin();
  const movieTypeIds = [6, 7, 9, 8, 11];
  const seriesTypeIds = [13, 15, 16, 14, 13];
  const movieTypeId = movieTypeIds[(Math.max(1, page) - 1) % movieTypeIds.length];
  const seriesTypeId = seriesTypeIds[(Math.max(1, page) - 1) % seriesTypeIds.length];

  const [anime, movies, series] = await Promise.all([
    fetchAnimeFeed(page, providers),
    includeMovies
      ? fetchMacCmsCategoryFeed(movieProviders, movieTypeId, 'movie', page)
      : Promise.resolve([]),
    includeMovies
      ? fetchMacCmsCategoryFeed(movieProviders, seriesTypeId, 'movie', page)
      : Promise.resolve([]),
  ]);

  const result = {
    fetchedAt: Date.now(),
    page,
    anime,
    movies,
    series,
  };
  if (mayStore() && (anime.length || movies.length || series.length)) {
    rememberPage(feedCache, cacheKey, result);
    if (page === 1) void getVideoShelf(store)?.save(result,includeMovies,providers);
  }
  return videoListingsCache.enabled ? result : {...result,cacheState:'disabled'};
}

const LZZY_TYPE_MAP = {
  movie: {
    all: [6, 7, 9, 11],
    动作片: 6,
    喜剧片: 7,
    爱情片: 8,
    科幻片: 9,
    恐怖片: 10,
    剧情片: 11,
    战争片: 12,
    记录片: 20,
  },
  series: {
    all: [13, 22, 15, 16],
    国产剧: 13,
    香港剧: 14,
    港剧: 14,
    韩国剧: 15,
    韩剧: 15,
    欧美剧: 16,
    台湾剧: 21,
    台剧: 21,
    港台剧: [14, 21],
    日本剧: 22,
    日剧: 22,
    海外剧: 23,
    泰国剧: 24,
    泰剧: 24,
  },
  variety: {
    all: [25, 27, 26, 28],
    大陆综艺: 25,
    港台综艺: 26,
    日韩综艺: 27,
    欧美综艺: 28,
  },
  anime_maccms: {
    all: 30,
    日韩动漫: 30,
    国产动漫: 29,
    欧美动漫: 31,
  },
};

const IKUN_EXTRA_MOVIE_MAP = {
  惊悚片: 13,
  悬疑片: 17,
  犯罪片: 18,
  动画片: 22,
};

async function fetchMacCmsMergedIndex(provider, typeIds, year, page, category) {
  if (!provider) throw Error('片库来源不可用');
  const ids = Array.isArray(typeIds) ? typeIds : [typeIds];
  const responses = await Promise.all(
    ids.map(async (tid) => {
      const url = new URL(provider.apiUrl);
      url.searchParams.set('ac', 'detail');
      url.searchParams.set('t', String(tid));
      url.searchParams.set('pg', String(page));
      if (year !== 'all') url.searchParams.set('year', year);
      try {
        return await fetchJson(url.toString());
      } catch {
        return null;
      }
    })
  );

  const partial = responses.some(r => !Array.isArray(r?.list));
  if (responses.every(r => !Array.isArray(r?.list))) throw Error('片库来源请求失败');
  const lists = responses.map((r) =>
    (Array.isArray(r?.list) ? r.list : []).filter((item) => item?.vod_name && !/预告/.test(item.vod_name))
  );

  // Interleave items evenly when merging multiple sub-types
  const merged = [];
  const seen = new Set();
  const maxLen = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < maxLen && merged.length < 18; i += 1) {
    for (const lst of lists) {
      if (i < lst.length && merged.length < 18) {
        const it = lst[i];
        const key = String(it.vod_id);
        if (!seen.has(key)) {
          seen.add(key);
          merged.push(it);
        }
      }
    }
  }

  const total = responses.reduce((sum, r) => sum + (Number(r?.total) || 0), 0);
  const pageCount = Math.max(1, ...responses.map((r) => Number(r?.pagecount) || 1));

  return {
    fetchedAt: Date.now(),
    partial,
    items: merged.map((item) => ({
      title: item.vod_name,
      cover: item.vod_pic || '',
      remarks: [item.vod_year, item.type_name, item.vod_remarks].filter(Boolean).join(' · '),
      blurb: item.vod_blurb || '',
      sourceId: provider.id,
      sourceName: provider.name,
      category,
      detailUrl: String(item.vod_id),
    })),
    total: total || merged.length,
    page,
    pageCount,
  };
}

async function fetchIndexCatalog({
  sources = [],
  channel = 'anime',
  genre = 'all',
  year = 'all',
  sort = 'latest',
  page = 1,
  includeMovies = true,
} = {}) {
  if ((channel === 'movie' || channel === 'series' || channel === 'variety') && !includeMovies) {
    return { items: [], total: 0, page: 1, pageCount: 1 };
  }

  const providers = getProviders(sources);
  const cacheKey = JSON.stringify({ channel, genre, year, sort, page, providers });
  const cached = indexCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < FEED_CACHE_TTL_MS) {
    return cached;
  }

  const mayStore = videoListingsCache.begin();
  if (channel === 'anime') {
    const useLzzyAnime = genre === '国产动漫' || genre === '欧美动漫';
    if (!useLzzyAnime) {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: '18',
      });
      if (year !== 'all') params.set('year', year);
      if (sort === 'hits') params.set('sort', 'hits');
      if (genre === '日韩动漫') params.set('area', '日本');
      else if (genre !== 'all') params.set('q', genre);

      try {
        const j = await fetchJson(feedUrl(providers.huazidm, params));
        if (!Array.isArray(j?.list)) throw Error('片库来源格式已变化');
        const list = j.list;
        if (list.length > 0 || genre !== 'all') {
          const out = {
            fetchedAt: Date.now(),
            items: list.map((row) => ({
              title: row.vodName,
              cover: row.vodPic || '',
              remarks: [row.vodYear, row.vodArea, row.vodRemarks].filter(Boolean).join(' · '),
              blurb: row.vodBlurb || '',
              sourceId: 'huazidm',
              sourceName: '花子动漫',
              category: 'anime',
              detailUrl: String(row.vodId),
            })),
            total: j?.total || list.length,
            page,
            pageCount: Math.max(1, Math.ceil((j?.total || list.length) / 18)),
          };
          if (mayStore()) rememberPage(indexCache, cacheKey, out);
          return out;
        }
      } catch {
        // fallback to lzzy anime categories
      }
    }

    const typeId = LZZY_TYPE_MAP.anime_maccms[genre] || 30;
    const out = await fetchMacCmsMergedIndex(
      providers.lzzy,
      typeId,
      year,
      page,
      'anime'
    );
    if (mayStore() && !out.partial) rememberPage(indexCache, cacheKey, out);
    return out;
  }

  // Movie / Series / Variety via lzzy or ikunzy
  const useIkun = channel === 'movie' && Boolean(IKUN_EXTRA_MOVIE_MAP[genre]);
  const typeIds = useIkun
    ? IKUN_EXTRA_MOVIE_MAP[genre]
    : LZZY_TYPE_MAP[channel]?.[genre];

  if (!typeIds) {
    return { items: [], total: 0, page: 1, pageCount: 1 };
  }

  const provider = useIkun ? providers.ikunzy : providers.lzzy;
  const out = await fetchMacCmsMergedIndex(provider, typeIds, year, page, 'movie');
  if (mayStore() && !out.partial) rememberPage(indexCache, cacheKey, out);
  return out;
}

module.exports = { fetchDiscoverFeeds, fetchIndexCatalog, videoListingsCache, getVideoShelf };
