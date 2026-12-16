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

function normalizeTitleForMatch(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/[Ⅰ]/g, '1')
    .replace(/[Ⅱ]/g, '2')
    .replace(/[Ⅲ]/g, '3')
    .replace(/[\s~～:：\-—·•「」『』【】()（）!！?？、，,。.・/\\'"`]+/g, '');
}

async function verifyDirectMediaUrl(url, referer = '') {
  if (!url || !/^https?:\/\//i.test(url)) return { ok: false, latencyMs: 9999 };
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const headers = { 'User-Agent': DEFAULT_UA };
    if (referer) headers.Referer = referer;
    const isM3u8 = /\.m3u8(\?|$)/i.test(url);
    if (!isM3u8) headers.Range = 'bytes=0-1023';

    const resp = await fetch(url, {
      method: 'GET',
      headers,
      redirect: 'follow',
      signal: controller.signal,
    });
    const latencyMs = Date.now() - start;
    if (!resp.ok) return { ok: false, latencyMs };

    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (isM3u8 || ct.includes('mpegurl') || ct.includes('m3u8')) {
      const txt = await resp.text();
      if (!txt.includes('#EXTM3U')) return { ok: false, latencyMs };
      const has1080 = /1920x1080|1080p/i.test(txt);
      return { ok: true, latencyMs, has1080, format: 'hls' };
    }

    if (ct.startsWith('video/') || ct.includes('octet-stream') || resp.status === 206) {
      return { ok: true, latencyMs, has1080: false, format: 'mp4' };
    }
    return { ok: false, latencyMs };
  } catch {
    return { ok: false, latencyMs: 9999 };
  } finally {
    clearTimeout(timer);
  }
}

async function pickBestPlayableSource({
  sources,
  animeItem,
  matchedSources = [],
  episodeIndex = 0,
  episodeName,
  includeMovies = true,
}) {
  const { findEpisode } = await import('./videoEpisodes.mjs');
  const sourcesById = new Map(sources.filter(s => s.enabled !== false && s.category !== 'nsfw' &&
    (includeMovies || s.category !== 'movie')).map((s) => [s.id, s]));
  const targetTitle = animeItem.title || '';
  const targetNorm = normalizeTitleForMatch(targetTitle);

  let candidates = matchedSources.filter(c => sourcesById.has(c.sourceId) && normalizeTitleForMatch(c.title) === targetNorm);

  // Search enabled sources if caller didn't already supply a full candidate list
  if (candidates.length <= 1) {
    const eligible = sources.filter((s) => {
      if (s.enabled === false) return false;
      const cat = s.category || 'anime';
      if (cat === 'nsfw') return false;
      if (cat === 'movie' && !includeMovies) return false;
      return true;
    });

    const searchRes = await Promise.all(eligible.map((s) => searchSource(s, targetTitle)));
    const seenIds = new Set(candidates.map((c) => c.sourceId));

    for (const grp of searchRes) {
      for (const item of grp.items || []) {
        if (seenIds.has(item.sourceId)) continue;
        const itemNorm = normalizeTitleForMatch(item.title);
        if (itemNorm === targetNorm) {
          seenIds.add(item.sourceId);
          candidates.push(item);
        }
      }
    }
  }

  // Ensure initial clicked item is present
  if (sourcesById.has(animeItem.sourceId) && !candidates.some((c) => c.sourceId === animeItem.sourceId && c.detailUrl === animeItem.detailUrl)) {
    candidates.unshift(animeItem);
  }

  // Prioritize known direct-stream sources first for fast verification
  candidates.sort((a, b) => {
    const ba = DIRECT_PRIORITY_BONUS[a.sourceId] || 10;
    const bb = DIRECT_PRIORITY_BONUS[b.sourceId] || 10;
    return bb - ba;
  });

  // Probe top 6 high-priority candidates concurrently for details & playable direct streams
  const probePool = candidates.slice(0, 6);
  const evaluations = await Promise.all(
    probePool.map(async (cand) => {
      const srcObj = sourcesById.get(cand.sourceId);
      if (!srcObj) return null;
      try {
        const detail = await fetchSourceDetails(srcObj, cand);
        if (detail.blocked || !detail.roads?.length) return null;

        // Probe the episode we will actually play. A preview or a different
        // sort order can put that episode at a different index on every road.
        let fallback = null;
        for (let rIdx = 0; rIdx < detail.roads.length; rIdx += 1) {
          const road = detail.roads[rIdx];
          if (!road.episodes?.length) continue;
          const targetEpIdx = episodeName == null ? episodeIndex : findEpisode(road.episodes, episodeName);
          const ep = road.episodes[targetEpIdx];
          if (!ep) continue;

          if (!ep.directVideoUrl && !fallback) fallback = { roadIndex: rIdx, episodeIndex: targetEpIdx };
          if (ep.directVideoUrl) {
            const check = await verifyDirectMediaUrl(ep.directVideoUrl, srcObj.referer || srcObj.baseURL);
            if (check.ok) {
              const score =
                (DIRECT_PRIORITY_BONUS[cand.sourceId] || 50) +
                (check.has1080 ? 30 : 0) +
                Math.max(0, 50 - Math.round(check.latencyMs / 80)) +
                20;
              return {
                cand,
                detail,
                roadIndex: rIdx,
                episodeIndex: targetEpIdx,
                verifiedDirect: true,
                latencyMs: check.latencyMs,
                score,
              };
            }
          }
        }

        // If no verified directUrl, still keep as sniffer fallback candidate
        if (fallback) {
          return {
            cand,
            detail,
            ...fallback,
            verifiedDirect: false,
            latencyMs: 3000,
            score: 10 + (cand.sourceId === 'huazidm' ? 5 : 0),
          };
        }
        return null;
      } catch {
        return null;
      }
    })
  );

  const valid = evaluations.filter(Boolean).sort((a, b) => b.score - a.score);
  const best = valid[0] || null;

  return {
    best: best
      ? {
          sourceItem: best.cand,
          detail: best.detail,
          roadIndex: best.roadIndex,
          episodeIndex: best.episodeIndex,
          verifiedDirect: best.verifiedDirect,
          latencyMs: best.latencyMs,
        }
      : null,
    allSources: candidates,
  };
}

module.exports = { pickBestPlayableSource, verifyDirectMediaUrl };
