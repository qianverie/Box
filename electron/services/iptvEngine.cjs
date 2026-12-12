const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const DEFAULT_IPTV_SUBSCRIPTIONS = [
  {
    id: 'iptv-zho',
    name: '中文公开频道 (IPTV-Org)',
    url: 'https://iptv-org.github.io/iptv/languages/zho.m3u',
    enabled: true,
  },
];

const FALLBACK_CHANNELS = [
  {
    id: 'cgtn-doc',
    name: 'CGTN Documentary',
    group: '纪录频道',
    logo: '',
    urls: ['https://news.cgtn.com/resource/live/document/cgtn-doc.m3u8'],
  },
  {
    id: 'cgtn-en',
    name: 'CGTN News',
    group: '新闻资讯',
    logo: '',
    urls: ['https://news.cgtn.com/resource/live/english/cgtn-news.m3u8'],
  },
];

const iptvCache = new Map();
const IPTV_CACHE_TTL = 20 * 60 * 1000;

function parseM3uPlaylist(text = '') {
  const lines = String(text || '').split(/\r?\n/);
  const channelMap = new Map();
  let pendingMeta = null;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    if (line.startsWith('#EXTINF:')) {
      const logoMatch = line.match(/tvg-logo="([^"]*)"/i);
      const groupMatch = line.match(/group-title="([^"]*)"/i);
      const idMatch = line.match(/tvg-id="([^"]*)"/i);
      const commaIdx = line.lastIndexOf(',');
      const title = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '未命名频道';
      pendingMeta = {
        name: title || '未命名频道',
        logo: logoMatch ? logoMatch[1] : '',
        group: groupMatch ? groupMatch[1] : '综合频道',
        tvgId: idMatch ? idMatch[1] : '',
      };
    } else if (!line.startsWith('#') && /^https?:\/\//i.test(line)) {
      const meta = pendingMeta || {
        name: line.split('/').pop()?.split('?')[0] || '直播流',
        logo: '',
        group: '综合频道',
        tvgId: '',
      };
      pendingMeta = null;

      const normKey = meta.name.replace(/\s+/g, '').toLowerCase();
      if (!channelMap.has(normKey)) {
        channelMap.set(normKey, {
          id: `iptv-${channelMap.size + 1}-${normKey.slice(0, 24)}`,
          name: meta.name,
          logo: meta.logo,
          group: meta.group || '综合频道',
          tvgId: meta.tvgId,
          urls: [line],
        });
      } else {
        const existing = channelMap.get(normKey);
        if (!existing.urls.includes(line)) {
          existing.urls.push(line);
        }
        if (!existing.logo && meta.logo) existing.logo = meta.logo;
      }
    }
  }

  return Array.from(channelMap.values());
}

async function fetchIptvPlaylistText(url) {
  const cached = iptvCache.get(url);
  if (cached && Date.now() - cached.at < IPTV_CACHE_TTL) {
    return cached.text;
  }
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 10000);
  try {
    const resp = await fetch(url, {
      headers: { 'User-Agent': DEFAULT_UA },
      signal: ac.signal,
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const text = await resp.text();
    iptvCache.set(url, { at: Date.now(), text });
    return text;
  } finally {
    clearTimeout(timer);
  }
}

async function loadIptvChannels(subscriptions = []) {
  const subs = (subscriptions?.length ? subscriptions : DEFAULT_IPTV_SUBSCRIPTIONS).filter(
    (s) => s.enabled !== false
  );

  const merged = [];
  const byName = new Map();

  const results = await Promise.all(
    subs.map(async (sub) => {
      try {
        if (sub.rawContent) return parseM3uPlaylist(sub.rawContent);
        const text = await fetchIptvPlaylistText(sub.url);
        return parseM3uPlaylist(text);
      } catch {
        return [];
      }
    })
  );

  for (const list of results) {
    for (const ch of list) {
      const k = ch.name.replace(/\s+/g, '').toLowerCase();
      if (!byName.has(k)) {
        const entry = { ...ch, urls: [...ch.urls] };
        byName.set(k, entry);
        merged.push(entry);
      } else {
        const target = byName.get(k);
        for (const u of ch.urls) {
          if (!target.urls.includes(u)) target.urls.push(u);
        }
      }
    }
  }

  if (merged.length === 0) {
    return FALLBACK_CHANNELS;
  }
  return merged;
}

module.exports = {
  DEFAULT_IPTV_SUBSCRIPTIONS,
  parseM3uPlaylist,
  loadIptvChannels,
};
