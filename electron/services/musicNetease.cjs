const crypto = require('crypto');
const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const {songId,mediaUrl} = require('./neteaseMedia.cjs');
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

// All callers use fixed music.163.com paths. Only reads may be retried.
async function request(url, options, timeoutMs, {retry = true, retryTimeout = false} = {}) {
  for (let attempt = 0; ; attempt++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { ...options, redirect:'error', signal:ac.signal });
      if (!resp.ok) {
        await resp.body?.cancel?.();
        const error = new Error(`HTTP ${resp.status}`);
        error.status = resp.status;
        throw error;
      }
      return await resp.json();
    } catch (error) {
      if (!retry || attempt || (!retryTimeout && error?.name === 'AbortError') ||
          (error?.status && error.status !== 429 && error.status < 502)) throw error;
    } finally {
      clearTimeout(timer);
    }
    await new Promise(resolve => setTimeout(resolve, 400));
  }
}

function fetchJson(url, headers = {}, timeoutMs = 9500) {
  return request(url, {
    headers: {
      'User-Agent': DEFAULT_UA,
      Accept: 'application/json',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      ...headers,
    },
  }, timeoutMs);
}

function weapiPost(endpoint, payload = {}, cookie = '', timeoutMs = 10000, retryOptions) {
  const cookieStr = buildCookieHeader(cookie);
  const csrf = cookieStr.match(/(?:^|;\s*)__csrf=([^;\s]+)/i)?.[1];
  const body = csrf ? { ...payload, csrf_token:csrf } : payload;
  return request(NETEASE_BASE + endpoint, {
    method:'POST',
    headers:{
      'User-Agent':DEFAULT_UA,
      Referer:NETEASE_BASE + '/',
      Origin:NETEASE_BASE,
      'Content-Type':'application/x-www-form-urlencoded',
      Cookie:cookieStr,
    },
    body:weapiEncrypt(body),
  }, timeoutMs, retryOptions);
}

function neteaseError(status, fallback) {
  let message = fallback;
  if ([301,401].includes(status)) message = '网易云登录已过期，请重新登录';
  if (status === 403) message = '网易云未授权此操作，请检查账号权限';
  if (status === 404) message = '网易云暂未提供此内容，可能已下架或设为私密';
  if (status === 429) message = '请求过于频繁，请稍后再试';
  if (status === 502) message = '网易云未完成请求，请刷新后核实';
  if (status === 512) message = '网易云未完成歌曲更改，请检查歌曲是否已在歌单中';
  return Object.assign(new Error(message), { status });
}

async function neteaseRequest(endpoint, payload, cookie, {write = false, retryTimeout = false} = {}) {
  const fallback = write ? '网易云未确认操作结果，请先刷新核实' : '网易云暂时无法读取，请稍后重试';
  let result;
  try {
    result = await weapiPost(endpoint, payload, cookie, retryTimeout ? 5000 : 10000, {retry:!write, retryTimeout});
  } catch (error) {
    throw neteaseError(error?.status, fallback);
  }
  if (Number(result?.code) !== 200) throw neteaseError(Number(result?.code), fallback);
  return result;
}

// Artist, album, playlist, user and song IDs all use the same decimal form.
const neteaseId = id => songId({id});

function requireId(id, type) {
  const value = neteaseId(id);
  if (!value) throw Error('无效的网易云' + type + '编号');
  return value;
}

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

function requireAccountOwner(auth, userId) {
  if (!auth?.cookie || !neteaseId(auth.profile?.userId)) throw Error('请先登录网易云音乐');
  if (neteaseId(userId) !== String(auth.profile.userId)) throw Error('网易云账号已切换，请刷新后重新操作');
  return String(userId);
}

async function verifyMusicAccount(auth, checkCurrent) {
  requireAccountOwner(auth, auth?.profile?.userId);
  const profile = await getNeteaseAccountProfile(auth.cookie);
  checkCurrent?.();
  if (!profile) throw Error('无法核实网易云登录状态，请刷新或重新登录');
  if (String(profile.userId) !== String(auth.profile.userId)) throw Error('网易云账号不一致，请重新登录');
}

module.exports = {
  NETEASE_BASE, DEFAULT_UA, wrapImg, weapiEncrypt, buildCookieHeader, extractMusicU,
  fetchJson, weapiPost, neteaseRequest, neteaseError, neteaseId, requireId,
  getNeteaseAccountProfile, requireAccountOwner, verifyMusicAccount,
};
