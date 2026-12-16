const AD_HOST_KEYWORDS = [
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'google-analytics.com',
  'googletagmanager.com',
  'hm.baidu.com',
  'pos.baidu.com',
  'cpro.baidu.com',
  'union.baidu.com',
  'eclick.baidu.com',
  'bdstatic.com/ecom',
  'cnzz.com',
  '51.la',
  '51yes.com',
  'umeng.com',
  'la.gtimg.com',
  'irs01.com',
  'miaozhen.com',
  'mediav.com',
  'tanx.com',
  'alimama.com',
  'popads.net',
  'popcash.net',
  'exoclick.com',
  'juicyads.com',
  'trafficjunky.net',
  'propellerads.com',
  'adsterra.com',
  'clickadu.com',
  'hilltopads.net',
  'histats.com',
  'sharethis.com',
  'taboola.com',
  'outbrain.com',
  'mgid.com',
  'revcontent.com',
  'adnxs.com',
  'criteo.com',
  'pubmatic.com',
  'rubiconproject.com',
  'openx.net',
  'adroll.com',
  'adsrvr.org',
  'scorecardresearch.com',
  'quantserve.com',
  'clarity.ms',
  'hotjar.com',
  'mixpanel.com',
  'yandex.ru/metrika',
  'mc.yandex.ru',
  'sentry.io',
];

const AD_PATH_PATTERNS = [
  /\/ads?\//i,
  /\/advert/i,
  /\/adpic\//i,
  /\/adimg\//i,
  /\/guanggao\//i,
  /\/tuiguang\//i,
  /\/pop(up|under)/i,
  /\/floatad/i,
  /\/couplet/i,
  /\/pause[_-]?ad/i,
  /\/player[_-]?ad/i,
  /\/tongji\./i,
  /\/tj\.js(\?|$)/i,
  /\/stat(s)?\.js(\?|$)/i,
  /\/ad(s|ver)?\.js(\?|$)/i,
  /\.gif\?.*ad/i,
];

const DRIVEBY_DOWNLOAD_RE = /\.(apk|ipa|exe|msi|scr|bat)(\?|$)/i;

const MEDIA_SAFE_PATTERNS = [
  /\.m3u8(\?|$)/i,
  /\.mp4(\?|$)/i,
  /\.ts(\?|$)/i,
  /\.m4s(\?|$)/i,
  /\.flv(\?|$)/i,
  /\.webm(\?|$)/i,
  /\.key(\?|$)/i,
  /\.(vtt|ass|srt)(\?|$)/i,
];

const AD_VIDEO_PATTERNS = [/\/pause[_-]?ad/i, /\/pre[_-]?ad/i, /\/ad[_-]?video/i, /\/ads[_-]?video/i];

let blockedCount = 0;
const recentBlocked = [];
const MAX_RECENT = 80;
const sessionState = new WeakMap();
let customDomainsGetter = () => [];
let onStats, statsTimer;

function setStatsListener(listener) {
  clearTimeout(statsTimer);
  statsTimer = null;
  onStats = listener;
}

function publishStats() {
  statsTimer = null;
  onStats?.(getBlockedStats());
}

function setCustomDomainsGetter(fn) {
  customDomainsGetter = typeof fn === 'function' ? fn : () => [];
}

function recordBlocked(category, url, reason = '') {
  blockedCount += 1;
  if (onStats && !statsTimer) statsTimer = setTimeout(publishStats, 1000);
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    host = String(url || '').slice(0, 60);
  }
  recentBlocked.unshift({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    category,
    host,
    url: String(url || '').slice(0, 220),
    reason,
    time: Date.now(),
  });
  if (recentBlocked.length > MAX_RECENT) {
    recentBlocked.length = MAX_RECENT;
  }
}

function matchAdRule(url) {
  if (!url || !url.startsWith('http')) return null;
  const lower = url.toLowerCase();

  if (DRIVEBY_DOWNLOAD_RE.test(lower)) {
    return '拦截疑似诱导下载包';
  }

  if (AD_VIDEO_PATTERNS.some((re) => re.test(lower))) {
    return '拦截视频贴片广告';
  }

  if (MEDIA_SAFE_PATTERNS.some((re) => re.test(lower))) {
    return null;
  }

  const customDomains = customDomainsGetter() || [];
  for (const dom of customDomains) {
    const clean = String(dom || '').trim().toLowerCase();
    if (clean && lower.includes(clean)) {
      return `自定义屏蔽域名 (${clean})`;
    }
  }

  if (AD_HOST_KEYWORDS.some((kw) => lower.includes(kw))) {
    return '第三方广告/追踪域名';
  }
  if (AD_PATH_PATTERNS.some((re) => re.test(lower))) {
    return '广告脚本/弹窗路径';
  }
  return null;
}

function isAdUrl(url) {
  return Boolean(matchAdRule(url));
}

function attachSessionHub(session, isEnabledFn) {
  if (!session) return null;
  if (sessionState.has(session)) return sessionState.get(session);

  const state = {
    requestObservers: new Set(),
    headerObservers: new Set(),
  };
  sessionState.set(session, state);

  session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    if (isEnabledFn && isEnabledFn()) {
      const reason = matchAdRule(details.url);
      if (reason) {
        recordBlocked('network', details.url, reason);
        callback({ cancel: true });
        return;
      }
    }

    for (const observer of state.requestObservers) {
      try {
        observer(details);
      } catch {
        // ignore observer errors
      }
    }
    callback({ cancel: false });
  });

  session.webRequest.onHeadersReceived({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    for (const observer of state.headerObservers) {
      try {
        observer(details);
      } catch {
        // ignore observer errors
      }
    }
    callback({ cancel: false });
  });

  // Block drive-by APK/EXE downloads automatically when adblock is enabled
  session.on('will-download', (event, item) => {
    if (isEnabledFn && !isEnabledFn()) return;
    const filename = (item.getFilename() || '').toLowerCase();
    const dlUrl = item.getURL() || '';
    if (DRIVEBY_DOWNLOAD_RE.test(filename) || DRIVEBY_DOWNLOAD_RE.test(dlUrl)) {
      event.preventDefault();
      recordBlocked('download', dlUrl || filename, '拦截弹窗/页面诱导下载');
    }
  });

  return state;
}

function addSniffObservers(session, isEnabledFn, { onRequest, onHeaders }) {
  const state = attachSessionHub(session, isEnabledFn);
  if (!state) return () => {};
  if (onRequest) state.requestObservers.add(onRequest);
  if (onHeaders) state.headerObservers.add(onHeaders);

  return () => {
    if (onRequest) state.requestObservers.delete(onRequest);
    if (onHeaders) state.headerObservers.delete(onHeaders);
  };
}

function getBlockedStats() {
  return {
    blockedCount,
    recentBlocked: [...recentBlocked],
  };
}

function clearBlockedStats() {
  blockedCount = 0;
  recentBlocked.length = 0;
  clearTimeout(statsTimer);
  publishStats();
  return getBlockedStats();
}

module.exports = {
  isAdUrl,
  matchAdRule,
  recordBlocked,
  setCustomDomainsGetter, setStatsListener,
  attachAdBlocker: attachSessionHub,
  addSniffObservers,
  getBlockedStats,
  getBlockedCount: () => blockedCount,
  resetBlockedCount: clearBlockedStats,
};
