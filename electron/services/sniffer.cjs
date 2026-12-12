const { BrowserWindow, session } = require('electron');
const { addSniffObservers, isAdUrl } = require('./adBlocker.cjs');
const { attachWebContentsSanitizer } = require('./domSanitizer.cjs');
const { detectChallengePage, getEffectiveSource } = require('./sourceEngine.cjs');

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const STREAM_URL_RE = /\.(m3u8|mp4|flv|webm)(\?|$|#)/i;
const IGNORE_MEDIA_RE = /(\/ad\/|advert|preview_ad|favicon|\.ts(\?|$)|\.m4s(\?|$)|\.key(\?|$))/i;

let activeSniffWin = null;

function cancelActiveSniff() {
  if (activeSniffWin && !activeSniffWin.isDestroyed()) {
    try {
      activeSniffWin.destroy();
    } catch {
      // ignore
    }
  }
  activeSniffWin = null;
}

function guessFormat(url, contentType = '') {
  const lowerUrl = (url || '').toLowerCase();
  const lowerCt = (contentType || '').toLowerCase();
  if (/\.m3u8(\?|$|#)/.test(lowerUrl) || lowerCt.includes('mpegurl') || lowerCt.includes('m3u8')) return 'hls';
  if (/\.flv(\?|$|#)/.test(lowerUrl) || lowerCt.includes('x-flv')) return 'flv';
  return 'mp4';
}

async function tryFastHttpExtract(episodeUrl, referer, ua) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(episodeUrl, {
      headers: {
        'User-Agent': ua,
        Referer: referer || episodeUrl,
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return null;
    const ct = resp.headers.get('content-type') || '';
    if (ct.includes('video/') || ct.includes('mpegurl')) {
      return { streamUrl: resp.url || episodeUrl, format: guessFormat(resp.url || episodeUrl, ct), referer };
    }
    const html = await resp.text();
    const challenge = detectChallengePage(html);
    if (challenge) {
      return { blocked: true, reason: challenge };
    }
    const m3u8Match = html.match(/https?:\/\/[^"'\s<>\\]+\.m3u8[^"'\s<>\\]*/i);
    if (m3u8Match && !isAdUrl(m3u8Match[0])) {
      return { streamUrl: m3u8Match[0], format: 'hls', referer: episodeUrl };
    }
    const mp4Match = html.match(/https?:\/\/[^"'\s<>\\]+\.mp4[^"'\s<>\\]*/i);
    if (mp4Match && !isAdUrl(mp4Match[0])) {
      return { streamUrl: mp4Match[0], format: 'mp4', referer: episodeUrl };
    }
    return null;
  } catch {
    return null;
  }
}

async function resolveEpisodeStream({ episode, source: rawSource, adBlockEnabledFn, timeoutMs = 16000 }) {
  cancelActiveSniff();
  const source = getEffectiveSource(rawSource);
  const referer = source?.referer || source?.baseURL || episode.url;
  const ua = source?.userAgent || DEFAULT_UA;

  if (episode.directVideoUrl && STREAM_URL_RE.test(episode.directVideoUrl)) {
    return {
      ok: true,
      streamUrl: episode.directVideoUrl,
      format: guessFormat(episode.directVideoUrl),
      referer,
      userAgent: ua,
      method: 'direct-api',
    };
  }

  if (episode.url && STREAM_URL_RE.test(episode.url)) {
    return {
      ok: true,
      streamUrl: episode.url,
      format: guessFormat(episode.url),
      referer,
      userAgent: ua,
      method: 'direct-url',
    };
  }

  if (!episode.url || !/^https?:\/\//i.test(episode.url)) {
    return { ok: false, blocked: false, reason: '无效的剧集播放地址' };
  }

  const fast = await tryFastHttpExtract(episode.url, referer, ua);
  if (fast?.blocked) {
    return { ok: false, blocked: true, reason: fast.reason };
  }
  if (fast?.streamUrl) {
    return {
      ok: true,
      streamUrl: fast.streamUrl,
      format: fast.format,
      referer: fast.referer || referer,
      userAgent: ua,
      method: 'fast-extract',
    };
  }

  // Fallback to real offscreen BrowserWindow sniffing
  const snifferSession = session.fromPartition('persist:anime-browser');
  snifferSession.setUserAgent(ua);

  return new Promise((resolve) => {
    let settled = false;
    let pollTimer = null;
    let timeoutTimer = null;
    let removeObservers = () => {};

    const win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 720,
      webPreferences: {
        partition: 'persist:anime-browser',
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    activeSniffWin = win;
    win.webContents.setAudioMuted(true);
    attachWebContentsSanitizer(win.webContents, adBlockEnabledFn, 'sniffer');

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      clearInterval(pollTimer);
      removeObservers();
      if (activeSniffWin === win) activeSniffWin = null;
      if (!win.isDestroyed()) {
        try {
          win.destroy();
        } catch {
          // ignore
        }
      }
      resolve(payload);
    };

    const acceptStream = (url, contentType = '', method = 'network-sniff') => {
      if (!url || !url.startsWith('http')) return;
      if (isAdUrl(url) || IGNORE_MEDIA_RE.test(url)) return;
      finish({
        ok: true,
        streamUrl: url,
        format: guessFormat(url, contentType),
        referer: episode.url,
        userAgent: ua,
        method,
      });
    };

    removeObservers = addSniffObservers(snifferSession, adBlockEnabledFn, {
      onRequest: (details) => {
        if (STREAM_URL_RE.test(details.url) && !IGNORE_MEDIA_RE.test(details.url)) {
          acceptStream(details.url, '', 'webrequest-sniff');
        }
      },
      onHeaders: (details) => {
        const ctHeader =
          details.responseHeaders?.['content-type']?.[0] ||
          details.responseHeaders?.['Content-Type']?.[0] ||
          '';
        const lowerCt = ctHeader.toLowerCase();
        if (
          lowerCt.includes('application/vnd.apple.mpegurl') ||
          lowerCt.includes('application/x-mpegurl') ||
          lowerCt.startsWith('video/')
        ) {
          acceptStream(details.url, lowerCt, 'header-sniff');
        }
      },
    });

    timeoutTimer = setTimeout(() => {
      finish({
        ok: false,
        blocked: false,
        reason: '未嗅探到直链视频流（可切换「内嵌原网页播放」直接观看）',
      });
    }, timeoutMs);

    pollTimer = setInterval(async () => {
      if (win.isDestroyed() || settled) return;
      try {
        const result = await win.webContents.executeJavaScript(`(() => {
          const title = document.title || '';
          const bodyHtml = document.documentElement ? document.documentElement.innerHTML.slice(0, 2000) : '';
          const videos = Array.from(document.querySelectorAll('video, source')).map(el => el.currentSrc || el.src || '').filter(Boolean);
          return { title, bodyHtml, videos };
        })()`);

        const challenge = detectChallengePage(`${result.title}\n${result.bodyHtml}`);
        if (challenge) {
          finish({ ok: false, blocked: true, reason: challenge });
          return;
        }
        for (const vUrl of result.videos || []) {
          if (vUrl.startsWith('http') && !vUrl.startsWith('blob:') && !IGNORE_MEDIA_RE.test(vUrl)) {
            acceptStream(vUrl, '', 'dom-video');
            return;
          }
        }
      } catch {
        // page navigating
      }
    }, 800);

    win.on('closed', () => {
      if (!settled) {
        finish({ ok: false, blocked: false, reason: '嗅探任务已取消' });
      }
    });

    win.loadURL(episode.url, { httpReferrer: referer, userAgent: ua }).catch((err) => {
      if (!settled) {
        finish({ ok: false, blocked: false, reason: `页面加载失败: ${err.message}` });
      }
    });
  });
}

module.exports = {
  resolveEpisodeStream,
  cancelActiveSniff,
};
