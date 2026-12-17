const crypto = require('crypto');
const QRCode = require('qrcode');
const { memoryCache } = require('./memoryCache.cjs');

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const {songId,mediaUrl,coverUrl} = require('./neteaseMedia.cjs');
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

const DEFAULT_MUSIC_SOURCES = Object.freeze([Object.freeze({
  id:'netease-web', name:'网易云音乐', provider:'netease-direct',
  tag:'网易云官方渠道', enabled:true, priority:1,
})]);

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
  const httpsUrl = mediaUrl(url);
  if (!httpsUrl) return '';
  return streamProxy ? streamProxy.buildImageProxyUrl(httpsUrl, `${NETEASE_BASE}/`) : httpsUrl;
}

async function fetchJson(url, headers = {}, timeoutMs = 9500) {
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        redirect:'error',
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
        redirect:'error',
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
  const coverRaw = mediaUrl(albumObj?.picUrl || raw.cover);
  const picId = raw.pic_id || albumObj?.pic_str || albumObj?.pic || '';
  const durMs = Number(raw.dt || raw.duration || 0);
  const fee = Number(raw.fee || 0);
  return {
    id: String(raw.id),
    title: raw.name || '未知曲目',
    artist: artists || '未知歌手',
    album: typeof albumObj === 'string' ? albumObj : albumObj?.name || '',
    picId: picId ? String(picId) : '',
    cover: coverRaw ? wrapImg(coverRaw, streamProxy) : '',
    rawCover: coverRaw,
    urlId: String(raw.id),
    lyricId: String(raw.id),
    durationSec: durMs > 0 ? Math.round(durMs / 1000) : 0,
    fee,
    vipOnly: fee === 1,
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
      avatarUrl: mediaUrl(res.profile.avatarUrl),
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
      redirect:'error',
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

    const qrUrl = `${NETEASE_BASE}/login?codekey=${data.unikey}`;
    const qrDataUrl = await QRCode.toDataURL(qrUrl, {
      width: 220,
      margin: 2,
      color: { dark: '#0c0d12', light: '#ffffff' },
    });
    qrSessionCookies.set(data.unikey, extra ? initCookie + '; ' + extra : initCookie);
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
      redirect:'error',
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
        avatarUrl: mediaUrl(data?.avatarUrl),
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

// A cookie is not proof the recommendation request succeeded. Never substitute a chart here.
async function fetchNeteaseDailyRecommend(auth, streamProxy) {
  if (!auth?.cookie) return {status:'guest'};
  if (!auth.profile?.userId) return {status:'unverified'};
  const [res, profile] = await Promise.all([
    weapiPost('/weapi/v3/discovery/recommend/songs', {}, auth.cookie),
    getNeteaseAccountProfile(auth.cookie),
  ]);
  if ([301,401].includes(Number(res?.code))) return {status:'expired'};
  if (Number(res?.code) !== 200) return {status:'unavailable'};
  if (!profile || String(profile.userId) !== String(auth.profile.userId)) return {status:'unverified'};
  if (res.data?.demote === true || res.data?.algReturnDemote === true) return {status:'unavailable'};
  const songs = res.data?.dailySongs;
  if (!Array.isArray(songs)) return {status:'unavailable'};
  if (!songs.length) return {status:'empty'};
  const reasons = new Map();
  if (Array.isArray(res.data.recommendReasons)) {
    for (const r of res.data.recommendReasons) {
      if (r?.songId && typeof r.reason === 'string') reasons.set(String(r.songId),r.reason);
    }
  }
  const items = [];
  for (const song of songs) {
    if (!song?.id || typeof song.name !== 'string' || !song.name.trim()) continue;
    const track = normalizeTrack(song, 'netease-web', '网易云每日推荐', 'netease', streamProxy);
    if (typeof track.reason !== 'string' || !track.reason) track.reason = reasons.get(track.id) || '';
    items.push(track);
  }
  return items.length ? {status:'ready',items} : {status:'unavailable'};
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

// Search, player authorization and lyrics all use the same NetEase song ID.
async function searchMusicSource(_source, keyword, streamProxy = null, neteaseAuth = null) {
  const source = DEFAULT_MUSIC_SOURCES[0];
  const group = {sourceId:source.id, sourceName:source.name, items:[]};
  const kw = String(keyword || '').trim();
  if (!kw) return group;
  try {
    const headers = { Referer:NETEASE_BASE + '/' };
    if (neteaseAuth?.cookie) headers.Cookie = buildCookieHeader(neteaseAuth.cookie);
    const data = await fetchJson(NETEASE_BASE + '/api/cloudsearch/pc?s=' +
      encodeURIComponent(kw) + '&type=1&limit=20&offset=0', headers);
    if (Number(data?.code) !== 200) {
      group.error = [301,401].includes(Number(data?.code)) ? '网易云登录已过期，请重新登录' : '网易云搜索暂不可用，请稍后重试';
      return group;
    }
    group.items = (data.result?.songs || []).filter(s => songId(s) && s.name)
      .map(s => normalizeTrack(s,source.id,source.name,'netease',streamProxy));
  } catch { group.error = '无法连接网易云搜索，请检查网络后重试'; }
  return group;
}

async function searchMusicAll(_sources, keyword, streamProxy = null, neteaseAuth = null) {
  // Old backups may still contain enabled third-party sources. They are inert.
  return [await searchMusicSource(DEFAULT_MUSIC_SOURCES[0], keyword, streamProxy, neteaseAuth)];
}

async function loadCover(id, track, cookie) {
  const existing = coverUrl(track.rawCover || track.cover);
  if (existing) return existing;
  const data = await weapiPost('/weapi/v3/song/detail', {c:JSON.stringify([{id:Number(id)}])}, cookie, 3500);
  const song = data?.songs?.find(s => String(s.id) === id);
  return mediaUrl(song?.al?.picUrl || song?.album?.picUrl);
}

// Metadata is independent of stream authorization. A paused, restored
// session can display its own art and lyrics without requesting a URL.
async function fetchTrackInfo(track, streamProxy, cookie = '') {
  const id = songId(track);
  if (!id) return null;
  const [cover,lyrics] = await Promise.all([
    loadCover(id,track,cookie).catch(() => ''),
    fetchJson(NETEASE_BASE+'/api/song/lyric?id='+id+'&lv=1&tv=1',
      {Referer:NETEASE_BASE+'/'},3500).catch(() => null),
  ]);
  return {
    cover:wrapImg(cover,streamProxy),
    lyric:typeof lyrics?.lrc?.lyric === 'string' ? lyrics.lrc.lyric : '',
    tlyric:typeof lyrics?.tlyric?.lyric === 'string' ? lyrics.tlyric.lyric : '',
  };
}

const failure = (code,reason) => ({ok:false,code,reason});
async function resolveMusicTrack(track, streamProxy, neteaseAuth = null) {
  const id = songId(track);
  if (!id) return failure('legacy','这首旧收藏没有可核对的网易云编号，请重新搜歌');
  const cookie = neteaseAuth?.cookie || '';
  let item, url;
  // Request only qualities available to this session. Never retry as a guest on denial.
  for (const level of cookie ? ['lossless','exhigh','standard'] : ['standard']) {
    let response;
    try {
      response = await weapiPost('/weapi/song/enhance/player/url/v1', {
        ids:JSON.stringify([Number(id)]), level, encodeType:level === 'lossless' ? 'flac' : 'mp3',
      }, cookie);
    } catch (error) {
      if (error.message === 'HTTP 401') return failure('login','网易云登录已过期，请重新登录');
      return failure('network','暂时无法连接网易云，请稍后重试');
    }
    const status = Number(response?.code);
    if (status === 301 || status === 401) return failure('login','请重新登录网易云后再播放');
    if (status !== 200) return failure('unavailable','网易云暂未提供播放，请在官方页面查看');
    item = response.data?.[0];
    if (!item) break;
    if (String(item.id) !== id) return failure('mismatch','网易云返回的歌曲编号不匹配，已停止播放');
    if (item.freeTrialInfo || item.freeTrialInfoV2 || item.trial === true) {
      return failure('preview','网易云仅提供试听，请在官方页面查看完整播放权限');
    }
    if ([301,401].includes(Number(item.code))) return failure('login','请重新登录网易云后再播放');
    if ([403,404,451].includes(Number(item.code))) break;
    if (!item.url) continue;
    if (Number(item.code) !== 200) break;
    url = mediaUrl(item.url);
    if (!url) return failure('address','网易云播放地址无法核实，已停止播放');
    break;
  }
  if (!url) {
    if (!cookie) return failure('login','网易云暂未提供完整播放，请登录后重试');
    if (track.vipOnly || track.fee === 1) return failure('membership','当前账号未获完整播放权限，请在网易云查看会员权益');
    return failure('rights','网易云暂未开放播放，请查看账号权限或歌曲版权状态');
  }

  const info = await fetchTrackInfo(track,streamProxy,cookie);
  return {
    ok:true,
    playUrl:streamProxy ? streamProxy.buildAudioProxyUrl(url,NETEASE_BASE+'/') : url,
    ...info,
    br:Number(item.br)>0 ? Math.round(Number(item.br)/1000) : 0,
    format:['mp3','flac','aac','m4a','wav'].includes(item.type) ? item.type.toUpperCase() : '',
    level:typeof item.level === 'string' ? item.level : '',
    size:Number(item.size)||0,
    resolvedVia:cookie ? 'netease-account' : 'netease-public',
    reason:'',
  };
}

// ======================== NetEase Official Discover ========================

// Only one signed-in account owns this process. Never reuse another session's result.
let discovery;
function resetMusicDiscover() {
  discovery = undefined;
}
const musicDiscoverCache = memoryCache(() => discovery?.bytes || 0, resetMusicDiscover);

function fetchMusicDiscover(streamProxy, auth = null, force = false) {
  if (!musicDiscoverCache.enabled) return loadMusicDiscover(streamProxy,auth);
  const now = Date.now();
  const key = auth?.cookie
    ? crypto.createHash('sha256').update(JSON.stringify([auth.profile?.userId,auth.cookie])).digest('hex')
    : 'guest';
  const day = Math.floor((now + 8*3600000) / 86400000);
  if (!force && discovery?.key === key && discovery.day === day && now-discovery.at < 600000) {
    return discovery.result;
  }
  const entry = {key,day,at:now};
  discovery = entry;
  entry.result = loadMusicDiscover(streamProxy,auth).then(data => {
    // A failed personal request must be retried, even if public charts loaded successfully.
    if (discovery === entry && data.dailyStatus !== 'ready' &&
        !(data.dailyStatus === 'guest' && data.sections.length)) resetMusicDiscover();
    if (discovery === entry) entry.bytes = Buffer.byteLength(JSON.stringify(data));
    return data;
  }, error => {
    if (discovery === entry) resetMusicDiscover();
    throw error;
  });
  return entry.result;
}

async function loadMusicDiscover(streamProxy, neteaseAuth) {
  const cookie = neteaseAuth?.cookie || '';
  const headers = { Referer: `${NETEASE_BASE}/` };
  const [toplistRes, acgPlaylistRes, acgListRes, jpListRes, dailyRes, hotRes] = await Promise.allSettled([
    fetchJson(`${NETEASE_BASE}/api/toplist/detail`, headers),
    weapiPost('/weapi/v6/playlist/detail', { id: '71385702', n: 24, s: 0 }),
    fetchJson(`${NETEASE_BASE}/api/playlist/list?cat=ACG&order=hot&limit=8`, headers),
    fetchJson(`${NETEASE_BASE}/api/playlist/list?cat=${encodeURIComponent('日语')}&order=hot&limit=6`, headers),
    fetchNeteaseDailyRecommend(neteaseAuth, streamProxy),
    cookie ? null : weapiPost('/weapi/v6/playlist/detail', {id:'3778678',n:20,s:0}),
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

  const daily = dailyRes.status === 'fulfilled' ? dailyRes.value : {status:'unavailable'};
  const sections = [];
  if (daily.status === 'ready') {
    sections.push({ key:'daily', title:'网易云每日推荐', subtitle:'来自当前登录账号的今日歌单', items:daily.items });
  }
  if (acgTracks.length > 0) {
    sections.push({ key: 'acg', title: '云音乐 ACG 热门榜', subtitle: '动漫 OP / ED / 原声实时榜', items: acgTracks.slice(0, 16) });
  }
  const hot = hotRes.status === 'fulfilled' ? hotRes.value?.playlist?.tracks : null;
  if (!cookie && Array.isArray(hot) && hot.length) {
    sections.push({ key:'hot', title:'网易云热歌榜', subtitle:'公开榜单',
      items:hot.slice(0,16).map(t => normalizeTrack(t,'netease-web','网易云热歌榜','netease',streamProxy)) });
  }
  return {
    dailyStatus: daily.status,
    account: cookie && neteaseAuth.profile?.userId ? { ...neteaseAuth.profile, loggedIn:true } : { loggedIn:false },
    charts, playlists:playlists.slice(0,12), sections,
  };
}

module.exports = {
  DEFAULT_MUSIC_SOURCES,
  searchMusicAll,
  searchMusicSource,
  resolveMusicTrack,
  fetchTrackInfo,
  fetchMusicDiscover,
  resetMusicDiscover,
  musicDiscoverCache,
  cancelNeteaseQr: key => qrSessionCookies.delete(key),
  createNeteaseQrLogin,
  checkNeteaseQrLogin,
  loginNeteaseWithCookie,
  getNeteaseAccountProfile,
  fetchNeteaseUserPlaylists,
  fetchNeteasePlaylistDetail,
  parseNeteasePlaylistId,
};
