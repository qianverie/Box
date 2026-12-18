const { searchSource, fetchSourceDetails } = require('./sourceEngine.cjs');

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const DIRECT_PRIORITY_BONUS = {
  giriGiriLove: 100,
  ikunzy: 95,
  guangsuzy: 92,
  dyttzy: 90,
  jszy: 88,
  bfzy: 86,
  lzzy: 84,
  '360zy': 82,
  ryzy: 80,
  zuidazy: 78,
  xingbazy: 95,
  fhzy: 92,
  shayuzy: 90,
  '155zy': 88,
  jkunzy: 88,
  ckzy: 86,
  didizy: 85,
  naixxzy: 84,
  yutuzy: 82,
  aosikazy: 80,
};

async function verifyDirectMediaUrl(url, referer = '', signal) {
  if (!url || !/^https?:\/\//i.test(url)) return { ok: false, latencyMs: 9999 };
  const start = Date.now();
  const timeout = AbortSignal.timeout(2200);
  try {
    const headers = { 'User-Agent': DEFAULT_UA };
    if (referer) headers.Referer = referer;
    const isM3u8 = /\.m3u8(\?|$)/i.test(url);
    if (!isM3u8) headers.Range = 'bytes=0-1023';

    const resp = await fetch(url, {
      method: 'GET',
      headers,
      redirect: 'follow',
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    });
    const latencyMs = Date.now() - start;
    if (!resp.ok) {
      resp.body?.cancel().catch(() => {});
      return { ok: false, latencyMs };
    }

    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (isM3u8 || ct.includes('mpegurl') || ct.includes('m3u8')) {
      const txt = await resp.text();
      if (!txt.includes('#EXTM3U')) return { ok: false, latencyMs };
      const has1080 = /1920x1080|1080p/i.test(txt);
      return { ok: true, latencyMs, has1080, format: 'hls' };
    }

    resp.body?.cancel().catch(() => {});
    if (ct.startsWith('video/') || ct.includes('octet-stream') || (!ct && resp.status === 206)) {
      return { ok: true, latencyMs, has1080: false, format: 'mp4' };
    }
    return { ok: false, latencyMs };
  } catch {
    return { ok: false, latencyMs: 9999 };
  }
}

async function pickBestPlayableSource({
  sources,
  animeItem,
  matchedSources = [],
  episodeIndex = 0,
  episodeName,
  includeMovies = true,
  excludeSourceIds = [],
  discover = false,
}) {
  const [{ findEpisode }, { videoWorkKey, uniqueVideoSources }] = await Promise.all([
    import('./videoEpisodes.mjs'), import('./videoGrouping.mjs'),
  ]);
  const excluded = new Set(excludeSourceIds);
  const enabled = sources.filter(s => s.enabled !== false && s.category !== 'nsfw' &&
    (includeMovies || s.category !== 'movie') && !excluded.has(s.id));
  const sourcesById = new Map(enabled.map(s => [s.id, s]));
  const original = sources.find(s => s.id === animeItem.sourceId);
  // A legacy row can omit its category. A stale row that contradicts the
  // configured provider must never silently cross a catalogue boundary.
  const workKey = (item, source) => {
    if (source?.category && item.category && source.category !== item.category) return '';
    return videoWorkKey(item.category || !source?.category ? item : { ...item, category: source.category });
  };
  const target = workKey(animeItem, original);
  const matches = item => target && item?.detailUrl && sourcesById.has(item.sourceId)
    && workKey(item, sourcesById.get(item.sourceId)) === target;
  const candidates = uniqueVideoSources(matchedSources.filter(item =>
    matches(item) && item.sourceId !== animeItem.sourceId));
  if (matches(animeItem)) candidates.unshift(animeItem);

  const controller = new AbortController();
  const { signal } = controller;
  const priority = id => DIRECT_PRIORITY_BONUS[id] || 10;
  // A successful search already supplied all known choices. Only an exhausted
  // playback attempt may ask for a few fresh matches in the same category.
  const tasks = candidates.slice().sort((a, b) => priority(b.sourceId) - priority(a.sourceId))
    .slice(0, 4).map(item => Promise.resolve(item));
  if (discover && !tasks.length && target) {
    const category = original?.category || animeItem.category || 'anime';
    const extra = enabled.filter(s => (s.category || 'anime') === category)
      .sort((a, b) => priority(b.id) - priority(a.id)).slice(0, 3);
    for (const src of extra) {
      tasks.push(searchSource(src, animeItem.title, 2200, signal).then(result => {
        const [item] = uniqueVideoSources((result.items || []).filter(row => row.sourceId === src.id && matches(row)));
        if (!signal.aborted && item) candidates.push(item);
        return item;
      }));
    }
  }

  // Resolve as soon as one matching episode can play. Failed or slow peers
  // must not delay it. Inspect at most two direct URLs per provider.
  const failed = new Set();
  let initialDetail;
  const probe = async task => {
    const item = await task;
    if (!item || signal.aborted) throw new Error('No match');
    const src = sourcesById.get(item.sourceId);
    let detail;
    try {
      detail = await fetchSourceDetails(src, item, 3500);
    } catch (error) {
      failed.add(src.id);
      throw error;
    }
    if (signal.aborted) throw new Error('Cancelled');
    if (item.sourceId === animeItem.sourceId) initialDetail = detail;
    const direct = [];
    let embedded;
    if (!detail.blocked) {
      for (const [roadIndex, road] of (detail.roads || []).entries()) {
        const index = episodeName == null ? episodeIndex : findEpisode(road.episodes, episodeName);
        const episode = road.episodes?.[index];
        if (!episode) continue;
        const match = { sourceItem: item, detail, roadIndex, episodeIndex: index };
        if (episode.directVideoUrl && direct.length < 2) {
          direct.push(verifyDirectMediaUrl(episode.directVideoUrl, src.referer || src.baseURL, signal)
            .then(check => {
              if (!check.ok) throw new Error('Unavailable');
              return { ...match, verifiedDirect: true, latencyMs: check.latencyMs };
            }));
        } else if (!episode.directVideoUrl && !embedded) {
          embedded = { ...match, verifiedDirect: false };
        }
      }
    }
    if (!direct.length && !embedded) failed.add(src.id);
    if (embedded) {
      // Give direct playback a brief head start over extracting an embedded player.
      if (tasks.length > 1 || direct.length) direct.push(new Promise(resolve => setTimeout(resolve, 180, embedded)));
      else return embedded;
    }
    return Promise.any(direct);
  };
  try {
    const best = await Promise.any(tasks.map(probe)).catch(() => null);
    return {
      best, allSources: candidates.slice(), failedSourceIds: [...failed],
      initialDetail: best ? undefined : initialDetail,
    };
  } finally {
    controller.abort();
  }
}

module.exports = { pickBestPlayableSource, verifyDirectMediaUrl };
