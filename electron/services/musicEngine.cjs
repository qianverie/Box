const crypto = require('crypto');
const QRCode = require('qrcode');

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const GD_API = 'https://music-api.gdstudio.xyz/api.php';
const NETEASE_BASE = 'https://music.163.com';

const WEAPI_IV = Buffer.from('0102030405060708');
const WEAPI_PRESET_KEY = Buffer.from('0CoJUm6Qyw8W8jud');
const WEAPI_PUBKEY =
  '-----BEGIN PUBLIC KEY-----\n' +
  'MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDgtQn2JZ34ZC28NWYpAUd98iZ3\n' +
  '7BUrX/aKzmFbt7clFSs6sXqHauqKWqdtLkF2KexO40H1YTX8z2lSgBBOAxLsvakl\n' +
  'V8k4cBFK9snQXE9/DDaFt6Rr7iVZMldczhC0JNgTz+SHXT6CBHuX3e9SdB1Ua44\n' +
  'oncaTWz7OBGLbCiK45wIDAQAB\n' +
  '-----END PUBLIC KEY-----';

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
    id: 'netease-web',
    name: '网易云官方通道',
    provider: 'netease-direct',
    tag: '榜单 · 账号同步',
    enabled: true,
    priority: 2,
  },
  {
    id: 'gd-joox',
    name: 'JOOX 日韩ACG曲库',
    provider: 'joox',
    tag: 'ACG · 日韩',
    enabled: true,
    priority: 3,
  },
];

function aesEncryptCbc(text, key) {
  const cipher = crypto.createCipheriv('aes-128-cbc', key, WEAPI_IV);
  return Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]).toString('base64');
}

function weapiEncrypt(obj) {
  const txt = JSON.stringify(obj || {});
  const secKey = crypto.randomBytes(16).toString('hex').slice(0, 16);
  const params = aesEncryptCbc(aesEncryptCbc(txt, WEAPI_PRESET_KEY), Buffer.from(secKey));
  const rev = secKey.split('').reverse().join('');
  const encSecKey = crypto
    .publicEncrypt(
      { key: WEAPI_PUBKEY, padding: crypto.constants.RSA_NO_PADDING },
      Buffer.concat([Buffer.alloc(128 - rev.length, 0), Buffer.from(rev)])
    )
    .toString('hex');
  return new URLSearchParams({ params, encSecKey }).toString();
}

function buildCookieHeader(rawCookie = '') {
  const trimmed = String(rawCookie || '').trim();
  if (!trimmed) return 'os=pc; appver=3.1.3.203419; channel=netease';
  const normalized = trimmed.includes('=') ? trimmed : `MUSIC_U=${trimmed}`;
  return normalized.includes('os=') ? normalized : `${normalized}; os=pc; appver=3.1.3.203419; channel=netease`;
}

function extractMusicU(rawCookie = '') {
  const s = String(rawCookie || '').trim();
  if (!s) return '';
  if (s.includes('MUSIC_U=')) return s;
  if (/^[a-zA-Z0-9._-]{20,}$/.test(s)) return `MUSIC_U=${s}`;
  return s;
}

function wrapImg(url, streamProxy) {
  if (!url) return '';
  const httpsUrl = url.replace(/^http:\/\//i, 'https://');
  return streamProxy ? streamProxy.buildImageProxyUrl(httpsUrl, `${NETEASE_BASE}/`) : httpsUrl;
}

async function fetchJson(url, headers = {}, timeoutMs = 9500) {
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        headers: {
          'User-Agent': DEFAULT_UA,
          Accept: 'application/json',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
          ...headers,
        },
        signal: ac.signal,
      });
      if ((resp.status === 429 || resp.status >= 502) && attempt === 0) {
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return await resp.json();
    } catch (err) {
      lastErr = err;
      if (attempt === 0 && err?.name !== 'AbortError') {
        await new Promise((r) => setTimeout(r, 300));
        continue;
      }
      throw lastErr;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('Fetch failed');
}

async function weapiPost(endpoint, payload = {}, cookie = '', timeoutMs = 10000) {
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const cookieStr = buildCookieHeader(cookie);
      const csrfMatch = cookieStr.match(/__csrf=([^;\s]+)/i);
      const bodyObj = csrfMatch ? { ...payload, csrf_token: csrfMatch[1] } : payload;
      const url = `${NETEASE_BASE}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'User-Agent': DEFAULT_UA,
          Referer: `${NETEASE_BASE}/`,
          Origin: NETEASE_BASE,
          'Content-Type': 'application/x-www-form-urlencoded',
          Cookie: cookieStr,
        },
        body: weapiEncrypt(bodyObj),
        signal: ac.signal,
      });
      if ((resp.status === 429 || resp.status >= 502) && attempt === 0) {
        await new Promise((r) => setTimeout(r, 450));
        continue;
      }
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return await resp.json();
    } catch (err) {
      lastErr = err;
      if (attempt === 0 && err?.name !== 'AbortError') {
        await new Promise((r) => setTimeout(r, 300));
        continue;
      }
      throw lastErr;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('WEAPI request failed');
}

function normalizeTrack(raw, sourceId, sourceName, provider, streamProxy = null) {
  const artistList = raw.ar || raw.artists || raw.artist;
  const artists = Array.isArray(artistList)
    ? artistList.map((a) => (typeof a === 'string' ? a : a?.name)).filter(Boolean).join(' / ')
    : artistList || '未知歌手';
  const albumObj = raw.al || raw.album;
  const coverRaw = albumObj?.picUrl || raw.cover || '';
  const picId = raw.pic_id || albumObj?.pic_str || albumObj?.pic || '';
  const durMs = Number(raw.dt || raw.duration || 0);
  const fee = Number(raw.fee || 0);
  const hasSq = Boolean(raw.sq || raw.hr);
  return {
    id: String(raw.id),
    title: raw.name || '未知曲目',
    artist: artists || '未知歌手',
    album: typeof albumObj === 'string' ? albumObj : albumObj?.name || '',
    picId: picId ? String(picId) : '',
    cover: coverRaw ? wrapImg(coverRaw, streamProxy) : '',
    rawCover: coverRaw ? coverRaw.replace(/^http:\/\//i, 'https://') : '',
    urlId: String(raw.url_id || raw.id),
    lyricId: String(raw.lyric_id || raw.id),
    durationSec: durMs > 0 ? Math.round(durMs / 1000) : 0,
    fee,
    vipOnly: fee === 1,
    hasSq,
    reason: raw.reason || '',
    sourceId,
    sourceName,
    provider,
  };
}

// ======================== NetEase Account & QR Auth ========================

async function getNeteaseAccountProfile(cookie) {
  const cleanCookie = extractMusicU(cookie);
  if (!cleanCookie) return null;
  try {
    const res = await weapiPost('/weapi/nuser/account/get', {}, cleanCookie);
    if (res?.code !== 200 || !res?.profile?.userId) return null;
    return {
      userId: res.profile.userId,
      nickname: res.profile.nickname || '网易云用户',
      avatarUrl: res.profile.avatarUrl || '',
      signature: res.profile.signature || '',
      vipType: Number(res.profile.vipType || res.account?.vipType || 0),
    };
  } catch {
    return null;
  }
}

const qrSessionCookies = new Map();

async function createNeteaseQrLogin() {
  const initCookie = 'os=pc; appver=3.1.3.203419; channel=netease';
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 9500);
  try {
    const resp = await fetch(`${NETEASE_BASE}/weapi/login/qrcode/unikey`, {
      method: 'POST',
      headers: {
        'User-Agent': DEFAULT_UA,
        Referer: `${NETEASE_BASE}/`,
        Origin: NETEASE_BASE,
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: initCookie,
      },
      body: weapiEncrypt({ type: 1 }),
      signal: ac.signal,
    });
    const data = await resp.json();
    if (data?.code !== 200 || !data?.unikey) {
      throw new Error('无法获取网易云登录二维码');
    }
    const setCookies = typeof resp.headers.getSetCookie === 'function' ? resp.headers.getSetCookie() : [];
    const extra = setCookies.map((c) => c.split(';')[0]).filter(Boolean).join('; ');
    qrSessionCookies.set(data.unikey, extra ? `${initCookie}; ${extra}` : initCookie);

    const qrUrl = `${NETEASE_BASE}/login?codekey=${data.unikey}`;
    const qrDataUrl = await QRCode.toDataURL(qrUrl, {
      width: 220,
      margin: 2,
      color: { dark: '#0c0d12', light: '#ffffff' },
    });
    return {
      ok: true,
      unikey: data.unikey,
      qrUrl,
      qrDataUrl,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function checkNeteaseQrLogin(unikey) {
  if (!unikey) return { code: 400, status: 'invalid', message: '缺少二维码 key' };
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 9000);
  try {
    const sessCookie = qrSessionCookies.get(unikey) || 'os=pc; appver=3.1.3.203419; channel=netease';
    const resp = await fetch(`${NETEASE_BASE}/weapi/login/qrcode/client/login`, {
      method: 'POST',
      headers: {
        'User-Agent': DEFAULT_UA,
        Referer: `${NETEASE_BASE}/`,
        Origin: NETEASE_BASE,
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: sessCookie,
      },
      body: weapiEncrypt({ key: unikey, type: 1 }),
      signal: ac.signal,
    });
    const data = await resp.json();
    const code = Number(data?.code || 0);

    if (code === 800) {
      qrSessionCookies.delete(unikey);
      return { code, status: 'expired', message: '二维码已过期，请刷新' };
    }
    if (code === 801) {
      return { code, status: 'waiting', message: '请使用网易云音乐 App 扫码' };
    }
    if (code === 802) {
      return {
        code,
        status: 'scanned',
        nickname: data?.nickname || '',
        avatarUrl: data?.avatarUrl || '',
        message: '已扫码，请在手机端点击确认登录',
      };
    }
    if (code === 803) {
      const setCookies = typeof resp.headers.getSetCookie === 'function'
        ? resp.headers.getSetCookie()
        : [];
      const joined = setCookies.map((c) => c.split(';')[0]).filter(Boolean).join('; ');
      const merged = [qrSessionCookies.get(unikey), joined].filter(Boolean).join('; ');
      qrSessionCookies.delete(unikey);
      const cookie = extractMusicU(merged || data?.cookie || '');
      if (!cookie) {
        return { code: 500, status: 'error', message: '登录成功但未拿到有效 Cookie' };
      }
      const profile = await getNeteaseAccountProfile(cookie);
      return {
        code: 803,
        status: 'authorized',
        cookie,
        profile,
        message: '登录成功',
      };
    }
    qrSessionCookies.delete(unikey);
    return {
      code,
      status: 'risk_blocked',
      message: data?.message || '网易云风控拦截了无头扫码，请改用官方登录窗',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function loginNeteaseWithCookie(rawCookie) {
  const cookie = extractMusicU(rawCookie);
  if (!cookie) throw new Error('请输入有效的 MUSIC_U 或 Cookie');
  const profile = await getNeteaseAccountProfile(cookie);
  if (!profile) {
    throw new Error('Cookie 校验失败或已过期，请检查后重试');
  }
  return { ok: true, cookie, profile };
}

// ======================== NetEase Account Playlists & Charts ========================

async function fetchNeteaseDailyRecommend(cookie, streamProxy) {
  if (!cookie) return [];
  try {
    const res = await weapiPost('/weapi/v3/discovery/recommend/songs', {}, cookie);
    const songs = res?.data?.dailySongs || [];
    const reasons = new Map((res?.data?.recommendReasons || []).map((r) => [String(r.songId), r.reason]));
    return songs.slice(0, 30).map((s) => {
      const norm = normalizeTrack(s, 'netease-web', '每日推荐', 'netease', streamProxy);
      if (!norm.reason && reasons.has(norm.id)) norm.reason = reasons.get(norm.id);
      return norm;
    });
  } catch {
    return [];
  }
}

async function fetchNeteaseUserPlaylists(uid, cookie, streamProxy) {
  if (!uid) return [];
  const res = await weapiPost(
    '/weapi/user/playlist',
    { uid: Number(uid), limit: 60, offset: 0, includeVideo: false },
    cookie
  );
  const list = res?.playlist || [];
  return list.map((p) => ({
    id: String(p.id),
    name: p.name,
    cover: wrapImg(p.coverImgUrl || '', streamProxy),
    trackCount: Number(p.trackCount || 0),
    playCount: Number(p.playCount || 0),
    creator: p.creator?.nickname || '',
    creatorId: p.creator?.userId || 0,
    subscribed: Boolean(p.subscribed),
    specialType: Number(p.specialType || 0), // 5 = 我喜欢的音乐
  }));
}

function parseNeteasePlaylistId(idOrUrl) {
  const raw = String(idOrUrl || '').trim();
  const m = raw.match(/[?&]id=(\d+)/i) || raw.match(/playlist\/(\d+)/i) || raw.match(/^(\d{4,})$/);
  return m ? m[1] : '';
}

async function fetchNeteasePlaylistDetail(idOrUrl, cookie = '', streamProxy = null) {
  const id = parseNeteasePlaylistId(idOrUrl);
  if (!id) throw new Error('请输入有效的网易云歌单 ID 或链接');

  const res = await weapiPost('/weapi/v6/playlist/detail', { id, n: 200, s: 0 }, cookie);
  const pl = res?.playlist;
  if (!pl) throw new Error(res?.message || '歌单读取失败或为私密歌单');

  let rawTracks = Array.isArray(pl.tracks) ? pl.tracks : [];
  const allIds = Array.isArray(pl.trackIds) ? pl.trackIds.map((t) => t.id) : [];

  // Hydrate additional trackIds up to 200 if playlist inline tracks were truncated
  if (allIds.length > rawTracks.length && rawTracks.length < 200) {
    const haveSet = new Set(rawTracks.map((t) => t.id));
    const missing = allIds.filter((tid) => !haveSet.has(tid)).slice(0, 200 - rawTracks.length);
    if (missing.length > 0) {
      try {
        const dRes = await weapiPost(
          '/weapi/v3/song/detail',
          { c: JSON.stringify(missing.map((tid) => ({ id: tid }))) },
          cookie
        );
        if (Array.isArray(dRes?.songs)) {
          rawTracks = rawTracks.concat(dRes.songs);
        }
      } catch {
        // keep inline tracks
      }
    }
  }

  return {
    ok: true,
    playlist: {
      id: String(pl.id),
      name: pl.name || '网易云歌单',
      cover: wrapImg(pl.coverImgUrl || '', streamProxy),
      description: pl.description || '',
      trackCount: Number(pl.trackCount || rawTracks.length),
      playCount: Number(pl.playCount || 0),
      creator: pl.creator?.nickname || '网易云音乐',
      creatorAvatar: wrapImg(pl.creator?.avatarUrl || '', streamProxy),
    },
    tracks: rawTracks.map((t) => normalizeTrack(t, 'netease-web', pl.name || '网易云歌单', 'netease', streamProxy)),
  };
}

// ======================== Search & Stream Resolve ========================

async function searchMusicSource(source, keyword, streamProxy = null, neteaseAuth = null) {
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
        items: list.map((row) => normalizeTrack(row, source.id, source.name, source.provider, streamProxy)),
      };
    }

    if (source.provider === 'netease-direct') {
      const headers = { Referer: `${NETEASE_BASE}/` };
      if (neteaseAuth?.cookie) headers.Cookie = buildCookieHeader(neteaseAuth.cookie);
      const url = `${NETEASE_BASE}/api/cloudsearch/pc?s=${encodeURIComponent(kw)}&type=1&limit=20&offset=0`;
      const data = await fetchJson(url, headers);
      const songs = data?.result?.songs || [];
      return {
        sourceId: source.id,
        sourceName: source.name,
        items: songs.map((s) => normalizeTrack(s, source.id, source.name, 'netease', streamProxy)),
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

async function searchMusicAll(sources, keyword, streamProxy = null, neteaseAuth = null) {
  const enabled = (sources || DEFAULT_MUSIC_SOURCES).filter((s) => s.enabled !== false);
  return Promise.all(enabled.map((s) => searchMusicSource(s, keyword, streamProxy, neteaseAuth)));
}

async function resolveMusicTrack(track, streamProxy, neteaseAuth = null) {
  const provider = track.provider === 'joox' ? 'joox' : 'netease';
  const id = track.urlId || track.id;

  let playUrl = '';
  let br = 0;
  let size = 0;
  let resolvedVia = '';

  // 1. If NetEase account is connected and provider is netease, try authenticated official WEAPI stream first
  if (provider === 'netease' && neteaseAuth?.cookie) {
    for (const level of ['lossless', 'exhigh', 'standard']) {
      try {
        const res = await weapiPost(
          '/weapi/song/enhance/player/url/v1',
          { ids: JSON.stringify([Number(id) || id]), level, encodeType: 'flac' },
          neteaseAuth.cookie
        );
        const item = res?.data?.[0];
        if (item?.url && /^https?:\/\//i.test(item.url) && !item.freeTrialInfo) {
          playUrl = item.url;
          br = Math.round((item.br || 320000) / 1000);
          size = item.size || 0;
          resolvedVia = 'netease-account';
          break;
        }
      } catch {
        // fallback below
      }
    }
  }

  // 2. GD Studio lossless / 320k / 192k / 128k fallback
  if (!playUrl) {
    for (const bitrate of ['999', '320', '192', '128']) {
      try {
        const j = await fetchJson(
          `${GD_API}?types=url&source=${provider}&id=${encodeURIComponent(id)}&br=${bitrate}`
        );
        if (j?.url && /^https?:\/\//i.test(j.url)) {
          playUrl = j.url;
          br = j.br || Number(bitrate);
          size = j.size || 0;
          resolvedVia = 'gd-mirror';
          break;
        }
      } catch {
        // try lower bitrate
      }
    }
  }

  // 3. Cross-provider fallback (e.g. JOOX returns empty url / -1 or primary source rate-limited)
  if (!playUrl && track.title) {
    try {
      const q = [track.title, track.artist && track.artist !== '未知歌手' ? track.artist : '']
        .filter(Boolean)
        .join(' ');
      const candidates = await fetchJson(
        `${GD_API}?types=search&source=netease&name=${encodeURIComponent(q)}&count=5&pages=1`
      );
      const firstId = Array.isArray(candidates) && candidates[0]?.id ? String(candidates[0].url_id || candidates[0].id) : '';
      if (firstId) {
        for (const bitrate of ['320', '192', '128']) {
          const j = await fetchJson(
            `${GD_API}?types=url&source=netease&id=${encodeURIComponent(firstId)}&br=${bitrate}`
          );
          if (j?.url && /^https?:\/\//i.test(j.url)) {
            playUrl = j.url;
            br = j.br || Number(bitrate);
            size = j.size || 0;
            resolvedVia = 'cross-netease-fallback';
            break;
          }
        }
      }
    } catch {
      // ignore cross fallback error
    }
  }

  let cover = track.rawCover || track.cover || '';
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
  if (provider === 'netease') {
    try {
      const lr = await fetchJson(`${NETEASE_BASE}/api/song/lyric?id=${encodeURIComponent(track.lyricId || id)}&lv=1&tv=1`, {
        Referer: `${NETEASE_BASE}/`,
      });
      lyric = lr?.lrc?.lyric || '';
      tlyric = lr?.tlyric?.lyric || '';
    } catch {
      // ignore and fallback to GD lyric
    }
  }
  if (!lyric) {
    try {
      const l = await fetchJson(
        `${GD_API}?types=lyric&source=${provider}&id=${encodeURIComponent(track.lyricId || id)}`
      );
      lyric = l?.lyric || '';
      tlyric = l?.tlyric || '';
    } catch {
      // ignore lyric fetch error
    }
  }

  const proxiedUrl = playUrl && streamProxy ? streamProxy.buildAudioProxyUrl(playUrl, `${NETEASE_BASE}/`) : playUrl;
  const proxiedCover =
    cover && !cover.startsWith('http://127.0.0.1') && streamProxy
      ? streamProxy.buildImageProxyUrl(cover.replace(/^http:\/\//i, 'https://'), `${NETEASE_BASE}/`)
      : cover;

  return {
    ok: Boolean(playUrl),
    playUrl: proxiedUrl || playUrl,
    rawUrl: playUrl,
    cover: proxiedCover || cover,
    br,
    size,
    lyric,
    tlyric,
    resolvedVia,
    reason: playUrl ? '' : '暂无可用音源直链，可尝试切换 JOOX 或绑定网易云 VIP 账号',
  };
}

// ======================== NetEase Official Discover ========================

const musicDiscoverCache = new Map();

async function fetchMusicDiscover(streamProxy, neteaseAuth = null, force = false) {
  const cacheKey = String(neteaseAuth?.profile?.userId || 'anon');
  const cached = musicDiscoverCache.get(cacheKey);
  if (!force && cached && Date.now() - cached.at < 10 * 60 * 1000) {
    return cached.data;
  }

  const cookie = neteaseAuth?.cookie || '';
  const headers = { Referer: `${NETEASE_BASE}/` };
  if (cookie) headers.Cookie = buildCookieHeader(cookie);

  const [toplistRes, acgPlaylistRes, acgListRes, jpListRes, dailyRes] = await Promise.allSettled([
    fetchJson(`${NETEASE_BASE}/api/toplist/detail`, headers),
    weapiPost('/weapi/v6/playlist/detail', { id: '71385702', n: 24, s: 0 }, cookie),
    fetchJson(`${NETEASE_BASE}/api/playlist/list?cat=ACG&order=hot&limit=8`, headers),
    fetchJson(`${NETEASE_BASE}/api/playlist/list?cat=${encodeURIComponent('日语')}&order=hot&limit=6`, headers),
    cookie ? fetchNeteaseDailyRecommend(cookie, streamProxy) : Promise.resolve([]),
  ]);

  const allToplists = toplistRes.status === 'fulfilled' ? toplistRes.value?.list || [] : [];
  const preferredChartNames = ['云音乐ACG榜', '飙升榜', '热歌榜', '新歌榜', '云音乐日语榜', '抖音排行榜'];
  const pickedCharts = [];
  for (const name of preferredChartNames) {
    const found = allToplists.find((c) => c.name === name);
    if (found) pickedCharts.push(found);
  }
  for (const c of allToplists) {
    if (pickedCharts.length >= 6) break;
    if (!pickedCharts.some((x) => x.id === c.id)) pickedCharts.push(c);
  }

  const charts = pickedCharts.map((c) => ({
    id: String(c.id),
    name: c.name,
    cover: wrapImg(c.coverImgUrl || '', streamProxy),
    updateFrequency: c.updateFrequency || '每日更新',
    description: c.description || '',
    previewTracks: (c.tracks || []).slice(0, 3).map((t) => `${t.first} - ${t.second}`),
  }));

  const rawPlaylists = [
    ...(acgListRes.status === 'fulfilled' ? acgListRes.value?.playlists || [] : []),
    ...(jpListRes.status === 'fulfilled' ? jpListRes.value?.playlists || [] : []),
  ];
  const seenPl = new Set();
  const playlists = [];
  for (const p of rawPlaylists) {
    if (!p?.id || seenPl.has(p.id)) continue;
    seenPl.add(p.id);
    playlists.push({
      id: String(p.id),
      name: p.name,
      cover: wrapImg(p.coverImgUrl || '', streamProxy),
      playCount: Number(p.playCount || 0),
      trackCount: Number(p.trackCount || 0),
      creator: p.creator?.nickname || '网易云音乐',
    });
  }

  const acgTracks = (
    acgPlaylistRes.status === 'fulfilled' ? acgPlaylistRes.value?.playlist?.tracks || [] : []
  ).map((t) => normalizeTrack(t, 'netease-web', '云音乐 ACG 榜', 'netease', streamProxy));

  let dailyTracks = dailyRes.status === 'fulfilled' ? dailyRes.value : [];
  if (dailyTracks.length === 0) {
    // Guest fallback: NetEase Hot Chart top tracks with full album covers
    try {
      const hotRes = await weapiPost('/weapi/v6/playlist/detail', { id: '3778678', n: 20, s: 0 }, cookie);
      dailyTracks = (hotRes?.playlist?.tracks || []).map((t) =>
        normalizeTrack(t, 'netease-web', '网易云热歌榜', 'netease', streamProxy)
      );
    } catch {
      dailyTracks = acgTracks;
    }
  }

  const sections = [];
  if (cookie && dailyTracks.length > 0) {
    sections.push({ key: 'daily', title: '今日私人每日推荐', subtitle: '基于你的网易云听歌偏好定制', items: dailyTracks.slice(0, 16) });
  }
  if (acgTracks.length > 0) {
    sections.push({ key: 'acg', title: '云音乐 ACG 热门榜', subtitle: '动漫 OP / ED / 原声实时榜', items: acgTracks.slice(0, 16) });
  }
  if (!cookie && dailyTracks.length > 0) {
    sections.push({ key: 'hot', title: '网易云全网热歌榜', subtitle: '实时热播单曲', items: dailyTracks.slice(0, 16) });
  }

  const result = {
    account: neteaseAuth?.profile ? { ...neteaseAuth.profile, loggedIn: true } : { loggedIn: false },
    charts,
    playlists: playlists.slice(0, 12),
    sections,
  };

  if (charts.length > 0 || sections.length > 0) {
    musicDiscoverCache.set(cacheKey, { at: Date.now(), data: result });
  }
  return result;
}

module.exports = {
  DEFAULT_MUSIC_SOURCES,
  searchMusicAll,
  searchMusicSource,
  resolveMusicTrack,
  fetchMusicDiscover,
  createNeteaseQrLogin,
  checkNeteaseQrLogin,
  loginNeteaseWithCookie,
  getNeteaseAccountProfile,
  fetchNeteaseUserPlaylists,
  fetchNeteasePlaylistDetail,
  parseNeteasePlaylistId,
};
