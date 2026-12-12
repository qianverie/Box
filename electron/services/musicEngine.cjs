const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const GD_API = 'https://music-api.gdstudio.xyz/api.php';

const DEFAULT_MUSIC_SOURCES = [
  {
    id: 'gd-netease',
    name: '网易云音乐 (FLAC/320K)',
    provider: 'netease',
    tag: '无损直出',
    enabled: true,
    priority: 1,
  },
  {
    id: 'gd-joox',
    name: 'JOOX 日韩ACG曲库',
    provider: 'joox',
    tag: 'ACG · 日韩',
    enabled: true,
    priority: 2,
  },
  {
    id: 'netease-web',
    name: '网易云直检通道',
    provider: 'netease-direct',
    tag: '备用检索',
    enabled: true,
    priority: 3,
  },
];

async function fetchJson(url, headers = {}, timeoutMs = 9000) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      headers: { 'User-Agent': DEFAULT_UA, Accept: 'application/json', ...headers },
      signal: ac.signal,
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return await resp.json();
  } finally {
    clearTimeout(timer);
  }
}

function normalizeTrack(raw, sourceId, sourceName, provider) {
  const artists = Array.isArray(raw.artist)
    ? raw.artist.join(' / ')
    : raw.artist || raw.artists?.map((a) => a.name).join(' / ') || '未知歌手';
  return {
    id: String(raw.id),
    title: raw.name || '未知曲目',
    artist: artists,
    album: raw.album?.name || raw.album || '',
    picId: raw.pic_id ? String(raw.pic_id) : '',
    cover: raw.album?.picUrl || raw.cover || '',
    urlId: String(raw.url_id || raw.id),
    lyricId: String(raw.lyric_id || raw.id),
    sourceId,
    sourceName,
    provider,
  };
}

async function searchMusicSource(source, keyword) {
  const kw = String(keyword || '').trim();
  if (!kw) return { sourceId: source.id, sourceName: source.name, items: [] };

  try {
    if (source.provider === 'netease' || source.provider === 'joox') {
      const url = `${GD_API}?types=search&source=${source.provider}&name=${encodeURIComponent(kw)}&count=20&pages=1`;
      const list = await fetchJson(url);
      if (!Array.isArray(list)) return { sourceId: source.id, sourceName: source.name, items: [] };
      return {
        sourceId: source.id,
        sourceName: source.name,
        items: list.map((row) => normalizeTrack(row, source.id, source.name, source.provider)),
      };
    }

    if (source.provider === 'netease-direct') {
      const url = `https://music.163.com/api/search/get/web?s=${encodeURIComponent(kw)}&type=1&limit=20&offset=0`;
      const data = await fetchJson(url, { Referer: 'https://music.163.com/' });
      const songs = data?.result?.songs || [];
      return {
        sourceId: source.id,
        sourceName: source.name,
        items: songs.map((s) => normalizeTrack(s, source.id, source.name, 'netease')),
      };
    }

    return { sourceId: source.id, sourceName: source.name, items: [] };
  } catch (err) {
    return {
      sourceId: source.id,
      sourceName: source.name,
      items: [],
      error: err.message,
    };
  }
}

async function searchMusicAll(sources, keyword) {
  const enabled = (sources || DEFAULT_MUSIC_SOURCES).filter((s) => s.enabled !== false);
  return Promise.all(enabled.map((s) => searchMusicSource(s, keyword)));
}

async function resolveMusicTrack(track, streamProxy) {
  const provider = track.provider === 'joox' ? 'joox' : 'netease';
  const id = track.urlId || track.id;

  let playUrl = '';
  let br = 0;
  let size = 0;

  // Prefer lossless FLAC (999) -> 320k -> 128k
  for (const bitrate of ['999', '320', '128']) {
    try {
      const j = await fetchJson(
        `${GD_API}?types=url&source=${provider}&id=${encodeURIComponent(id)}&br=${bitrate}`
      );
      if (j?.url && /^https?:\/\//i.test(j.url)) {
        playUrl = j.url;
        br = j.br || Number(bitrate);
        size = j.size || 0;
        break;
      }
    } catch {
      // try lower bitrate
    }
  }

  let cover = track.cover || '';
  if (!cover && track.picId) {
    try {
      const p = await fetchJson(
        `${GD_API}?types=pic&source=${provider}&id=${encodeURIComponent(track.picId)}&size=500`
      );
      if (p?.url) cover = p.url;
    } catch {
      // ignore cover fetch error
    }
  }

  let lyric = '';
  let tlyric = '';
  try {
    const l = await fetchJson(
      `${GD_API}?types=lyric&source=${provider}&id=${encodeURIComponent(track.lyricId || id)}`
    );
    lyric = l?.lyric || '';
    tlyric = l?.tlyric || '';
  } catch {
    // ignore lyric fetch error
  }

  const proxiedUrl = playUrl && streamProxy ? streamProxy.buildAudioProxyUrl(playUrl, 'https://music.163.com/') : playUrl;
  const proxiedCover = cover && streamProxy ? streamProxy.buildImageProxyUrl(cover, 'https://music.163.com/') : cover;

  return {
    ok: Boolean(playUrl),
    playUrl: proxiedUrl || playUrl,
    rawUrl: playUrl,
    cover: proxiedCover || cover,
    br,
    size,
    lyric,
    tlyric,
    reason: playUrl ? '' : '暂无可用音源直链，可尝试切换 JOOX 或同名其他版本',
  };
}

const musicDiscoverCache = { at: 0, data: null };

async function fetchMusicDiscover(streamProxy) {
  if (musicDiscoverCache.data && Date.now() - musicDiscoverCache.at < 10 * 60 * 1000) {
    return musicDiscoverCache.data;
  }

  const presets = [
    { key: 'acg', title: '热门动漫 OST / 二次元', query: 'YOASOBI' },
    { key: 'hot', title: '华语热门金曲', query: '周杰伦' },
    { key: 'jpop', title: '燃系新番 OP/ED', query: 'LiSA' },
    { key: 'ost', title: '治愈神曲 / 原声带', query: '澤野弘之' },
  ];

  // Use netease-web direct search for zero rate-limit concurrency; playback still resolves FLAC via gd-netease
  const discoverSrc = DEFAULT_MUSIC_SOURCES[2];
  const sections = [];
  for (const p of presets) {
    const res = await searchMusicSource(discoverSrc, p.query);
    const items = (res.items || []).slice(0, 8).map((t) => ({
      ...t,
      cover: t.cover && streamProxy ? streamProxy.buildImageProxyUrl(t.cover, 'https://music.163.com/') : t.cover,
    }));
    sections.push({ key: p.key, title: p.title, items });
  }

  const out = { sections };
  if (sections.some((s) => s.items.length > 0)) {
    musicDiscoverCache.at = Date.now();
    musicDiscoverCache.data = out;
  }
  return out;
}

module.exports = {
  DEFAULT_MUSIC_SOURCES,
  searchMusicAll,
  searchMusicSource,
  resolveMusicTrack,
  fetchMusicDiscover,
};
