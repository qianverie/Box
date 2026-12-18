const http = require('http');
const {mediaUrl,fetchMedia} = require('./neteaseMedia.cjs');
const { Readable } = require('stream');
const { recordBlocked } = require('./adBlocker.cjs');
const { memoryCache } = require('./memoryCache.cjs');

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const IMAGE_FETCH_TIMEOUT_MS = 8500;
const NEGATIVE_CACHE_TTL_MS = 20000;
const IMAGE_MODULES = ['video', 'comic', 'novel', 'music', 'shared'];
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;

function publicImageUrl(raw) {
  if (!raw) return true;
  try {
    const url = new URL(raw);
    if (url.username || url.password || !/^https?:$/.test(url.protocol)) return false;
    const secret = /token|passw|secret|signature|cookie|auth|session|(?:api|access)[_-]?key|(?:^|[_-])(?:key|sig|sid|pwd|ticket|jwt|expires|policy)(?:$|[_-])/i;
    if (url.pathname.split('/').some(part => secret.test(decodeURIComponent(part)))) return false;
    return ![...url.searchParams.keys()].some(name => secret.test(name));
  } catch { return false; }
}

// NetEase serves the same immutable artwork path on several numbered CDN
// hosts. Only merge standard square resizes of public, content-named files.
// Keep arbitrary image transforms, signed URLs and non-music sources isolated.
function publicCover(target, referer, ua) {
  if (ua !== DEFAULT_UA || (referer && referer !== 'https://music.163.com/')) return;
  let url;
  try { url = new URL(target); } catch { return; }
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash ||
      !/^p\d+[a-z]?\.music\.126\.net$/i.test(url.hostname) ||
      !/^\/[\w-]+={0,2}\/\d+\.(?:jpg|jpeg|png|webp)$/i.test(url.pathname)) return;
  const resize = /^\?param=([1-9]\d{0,3})y\1$/.exec(url.search);
  if (url.search && !resize) return;
  return {key:'music|cover-v1|' + url.pathname, pixels:resize ? Number(resize[1]) : 65535};
}

// A zero lifetime excludes the response. Undefined defers to the disk cache's
// own expiry policy. Never persist headers, request URLs or private responses.
function imageLifetime(headers) {
  const control = headers.get('cache-control') || '';
  if (/no-cache|no-store|private/i.test(control) || /no-cache/i.test(headers.get('pragma')) ||
      /\*|cookie|authorization/i.test(headers.get('vary')) || headers.get('set-cookie')) return 0;
  const age = Number(headers.get('age')) || 0;
  const limits = [...control.matchAll(/\b(?:s-)?max-age\s*=\s*"?(\d+)/gi)].map(m => Number(m[1]) - age);
  if (limits.length) return Math.max(0,Math.min(...limits));
  const expires = headers.get('expires');
  if (expires) return Math.max(0, Math.floor((Date.parse(expires) - Date.now()) / 1000)) || 0;
}

function sniffImageMime(buf, rawHeaderCt = '', strict = false) {
  const headerCt = String(rawHeaderCt || '').split(';')[0].trim().toLowerCase();
  if (buf && buf.length >= 12) {
    if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
    if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
    if (buf.slice(0, 3).toString('ascii') === 'GIF') return 'image/gif';
    if (buf.slice(4, 8).toString('ascii') === 'ftyp') {
      const brand = buf.slice(8, 12).toString('ascii');
      if (brand === 'avif' || brand === 'avis') return 'image/avif';
    }
    const headText = buf.slice(0, 96).toString('utf8').trimStart().toLowerCase();
    if (headText.startsWith('<svg') || (headText.startsWith('<?xml') && headText.includes('<svg'))) {
      return 'image/svg+xml';
    }
    if (headText.startsWith('<!doctype html') || headText.startsWith('<html')) {
      return 'text/html';
    }
  }
  if (strict) return '';
  if (
    headerCt &&
    headerCt.startsWith('image/') &&
    headerCt !== 'image/*'
  ) {
    return headerCt;
  }
  if (headerCt === 'text/html') return 'text/html';
  return 'image/jpeg';
}

class StreamProxyServer {
  constructor(options = {}) {
    this.server = null;
    this.port = 0;
    this.shouldFilterM3u8Ads = options.shouldFilterM3u8Ads || (() => true);
    this.imageCache = new Map();
    this.inFlightImages = new Map();
    this.negativeImageCache = new Map();
    this.maxImageCacheEntries = 600;
    this.maxImageCacheBytes = 64 * 1024 * 1024;
    this.imageCacheBytes = 0;
    this.imageDisk = options.imageDisk;
    this.localMusic = options.localMusic;
    this.imageCaches = new Map(IMAGE_MODULES.map(id => [id, this._imageCacheFor(id)]));
  }

  forModule(id) {
    if (!this.imageCaches.has(id)) throw Error('未知图片缓存模块');
    return {
      buildImageProxyUrl:(url, referer, ua) => this.buildImageProxyUrl(url, referer, ua, id),
      buildAudioProxyUrl:this.buildAudioProxyUrl.bind(this),
    };
  }

  _imageCacheFor(id) {
    // Keep the global LRU budget, but give every module its own keys, policy
    // and pending writes. Unscoped legacy image requests belong to shared.
    const owns = key => id === 'shared' ? !/^(video|comic|novel|music)\|/.test(key) : key.startsWith(id + '|');
    return memoryCache(() => {
      let bytes = 0;
      for (const [key, item] of this.imageCache) if (owns(key)) bytes += item.buf.length;
      return bytes;
    }, () => {
      for (const [key, item] of this.imageCache) {
        if (!owns(key)) continue;
        this.imageCache.delete(key);
        this.imageCacheBytes -= item.buf.length;
      }
      for (const map of [this.negativeImageCache,this.inFlightImages]) {
        for (const key of map.keys()) if (owns(key)) map.delete(key);
      }
    });
  }

  async start() {
    if (this.server && this.port) return this.port;

    this.server = http.createServer((req, res) => {
      this._handleRequest(req, res).catch((err) => {
        if (!res.headersSent) {
          res.writeHead(502, {
            'Content-Type': 'text/plain; charset=utf-8',
            'Access-Control-Allow-Origin': '*',
          });
        }
        res.end(`Proxy error: ${err.message}`);
      });
    });
    this.server.keepAliveTimeout = 15000;
    this.server.headersTimeout = 16000;

    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(0, '127.0.0.1', () => {
        const addr = this.server.address();
        this.port = addr.port;
        resolve();
      });
    });

    return this.port;
  }

  _cacheImage(key, buf, contentType, maxAgeSeconds) {
    if (buf.length > Math.min(MAX_IMAGE_BYTES, this.maxImageCacheBytes)) return;
    // Hits move their entry to the end of the map. Evict the least recently read images first.
    const old = this.imageCache.get(key);
    if (old) {
      this.imageCache.delete(key);
      this.imageCacheBytes -= old.buf.length;
    }
    while (this.imageCache.size && (this.imageCache.size >= this.maxImageCacheEntries ||
           this.imageCacheBytes + buf.length > this.maxImageCacheBytes)) {
      const first = this.imageCache.keys().next().value;
      this.imageCacheBytes -= this.imageCache.get(first).buf.length;
      this.imageCache.delete(first);
    }
    const expiresAt = maxAgeSeconds == null ? Infinity : Date.now() + maxAgeSeconds * 1000;
    this.imageCache.set(key, {buf, contentType, expiresAt});
    this.imageCacheBytes += buf.length;
  }

  _cacheFailure(key, failure) {
    this.negativeImageCache.delete(key);
    if (this.negativeImageCache.size >= this.maxImageCacheEntries)
      this.negativeImageCache.delete(this.negativeImageCache.keys().next().value);
    this.negativeImageCache.set(key, failure);
  }

  stop() {
    for (const cache of this.imageCaches.values()) cache.clear();
    if (this.server) {
      this.server.close();
      this.server = null;
      this.port = 0;
    }
  }

  buildProxyUrl(targetUrl, referer = '', ua = '') {
    if (!this.port || !targetUrl) return targetUrl;
    const params = new URLSearchParams();
    params.set('url', targetUrl);
    if (referer) params.set('referer', referer);
    if (ua) params.set('ua', ua);
    return `http://127.0.0.1:${this.port}/proxy?${params.toString()}`;
  }

  buildImageProxyUrl(targetUrl, referer = '', ua = '', owner = 'shared') {
    if (!this.port || !targetUrl) return targetUrl;
    if (targetUrl.startsWith('data:') || targetUrl.startsWith(`http://127.0.0.1:${this.port}`)) {
      return targetUrl;
    }
    const params = new URLSearchParams();
    params.set('url', targetUrl);
    if (owner !== 'shared') params.set('module',owner);
    if (referer) params.set('referer', referer);
    if (ua) params.set('ua', ua);
    return `http://127.0.0.1:${this.port}/proxy-image?${params.toString()}`;
  }

  buildAudioProxyUrl(targetUrl, referer = '', ua = '') {
    targetUrl = mediaUrl(targetUrl);
    if (!this.port || !targetUrl) return targetUrl;
    const params = new URLSearchParams();
    params.set('url', targetUrl);
    if (referer) params.set('referer', referer);
    if (ua) params.set('ua', ua);
    return `http://127.0.0.1:${this.port}/proxy-audio?${params.toString()}`;
  }

  async _handleImageProxy(req, res, reqUrl) {
    const target = reqUrl.searchParams.get('url');
    const referer = reqUrl.searchParams.get('referer') || '';
    const ua = reqUrl.searchParams.get('ua') || DEFAULT_UA;
    if (!target || !/^https?:\/\//i.test(target)) {
      res.writeHead(400, { 'Access-Control-Allow-Origin': '*', 'Cache-Control':'no-store' });
      res.end('Invalid image URL');
      return;
    }

    const preferred = reqUrl.searchParams.get('module');
    const official = referer === 'https://music.163.com/' || mediaUrl(target);
    const owner = this.imageCaches.has(preferred) ? preferred : official ? 'music' : 'shared';
    const cache = this.imageCaches.get(owner);
    const cacheKey = owner === 'shared' && !referer && ua === DEFAULT_UA
      ? target + '::' : (owner === 'shared' ? '' : owner + '|') + JSON.stringify([target,referer,ua]);
    const cached = this.imageCache.get(cacheKey);
    if (cached && cached.expiresAt <= Date.now()) {
      this.imageCache.delete(cacheKey);
      this.imageCacheBytes -= cached.buf.length;
    } else if (cached) {
      this.imageCache.delete(cacheKey);
      this.imageCache.set(cacheKey, cached);
      res.writeHead(200, {
        'Content-Type': cached.contentType,
        'Content-Length': cached.buf.length,
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store',
      });
      res.end(cached.buf);
      return;
    }

    const neg = this.negativeImageCache.get(cacheKey);
    if (neg && Date.now() - neg.at < NEGATIVE_CACHE_TTL_MS) {
      res.writeHead(neg.status, { 'Access-Control-Allow-Origin': '*', 'Cache-Control':'no-store' });
      res.end(neg.message);
      return;
    }
    if (neg) this.negativeImageCache.delete(cacheKey);

    let pending = this.inFlightImages.get(cacheKey);
    if (!pending) {
      const mayStore = cache.begin();
      const failure = (status, message, reusable = true) => {
        if (reusable && mayStore()) this._cacheFailure(cacheKey, {status, message, at:Date.now()});
        return {ok:false, status, message};
      };
      pending = (async () => {
        const disk = this.imageDisk && publicImageUrl(target) && publicImageUrl(referer) ? this.imageDisk : null;
        const cover = disk && owner === 'music' && publicCover(target,referer,ua);
        if (disk) {
          try {
            // Also read the previous build's exact-size files until they expire.
            const hit = (cover && await disk.read(owner,cover.key,cover.pixels)) ||
              await disk.read(owner,cacheKey);
            if (hit) {
              if (mayStore()) this._cacheImage(cacheKey,hit.buf,hit.contentType,hit.maxAgeSeconds);
              return {ok:true, buf:hit.buf, contentType:hit.contentType};
            }
          } catch { /* Cache failure must not prevent a network request. */ }
        }
        let refUrl = referer;
        if (!refUrl) {
          try {
            refUrl = new URL(target).origin + '/';
          } catch {
            refUrl = '';
          }
        }

        const headers = {
          'User-Agent': ua,
          Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        };
        if (refUrl) {
          headers.Referer = refUrl;
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(new Error('Image fetch timeout')), IMAGE_FETCH_TIMEOUT_MS);

        try {
          let upstream = await (official ? fetchMedia : fetch)(target, {
            headers,
            redirect: 'follow',
            signal: controller.signal,
          });
          if (!official && (upstream.status === 403 || upstream.status === 401) && headers.Referer) {
            upstream = await fetch(target, {
              headers: {
                'User-Agent': ua,
                Accept: headers.Accept,
              },
              redirect: 'follow',
              signal: controller.signal,
            });
          }

          const maxAgeSeconds = imageLifetime(upstream.headers);
          if (!upstream.ok) return failure(upstream.status, `Image HTTP ${upstream.status}`, maxAgeSeconds !== 0);

          const ab = await upstream.arrayBuffer();
          const buf = Buffer.from(ab);
          const rawCt = upstream.headers.get('content-type') || '';
          const contentType = sniffImageMime(buf, rawCt);

          if (buf.length === 0 || contentType === 'text/html' || (cover && !sniffImageMime(buf,'',true))) {
            return failure(502, 'Invalid image payload', maxAgeSeconds !== 0);
          }

          if (mayStore() && maxAgeSeconds !== 0 && buf.length <= MAX_IMAGE_BYTES) {
            this._cacheImage(cacheKey, buf, contentType, maxAgeSeconds);
            if (disk && upstream.status === 200 && publicImageUrl(upstream.url) &&
                contentType !== 'image/svg+xml' && sniffImageMime(buf, '', true) === contentType) {
              // Disk I/O must not delay or interrupt the loaded image.
              try {
                disk.write(owner,cover?.key || cacheKey,{
                  buf, contentType, maxAgeSeconds, pixels:cover?.pixels,
                }).catch(() => {});
              } catch { /* Disposable cache. */ }
            }
          }

          return { ok: true, buf, contentType };
        } catch (err) {
          const isAbort = err?.name === 'AbortError' || String(err?.message || '').includes('timeout');
          const status = isAbort ? 504 : 502;
          const message = isAbort ? 'Image timeout' : `Image error: ${err?.message || 'fetch failed'}`;
          return failure(status, message);
        } finally {
          clearTimeout(timer);
        }
      })();

      this.inFlightImages.set(cacheKey, pending);
      pending.finally(() => {
        if (this.inFlightImages.get(cacheKey) === pending) {
          this.inFlightImages.delete(cacheKey);
        }
      });
    }

    const result = await pending;
    if (res.writableEnded || res.destroyed) return;
    if (!result.ok) {
      res.writeHead(result.status, { 'Access-Control-Allow-Origin': '*', 'Cache-Control':'no-store' });
      res.end(result.message);
      return;
    }

    res.writeHead(200, {
      'Content-Type': result.contentType,
      'Content-Length': result.buf.length,
      'Access-Control-Allow-Origin': '*',
      // The local port changes on restart. Keep the only reusable copy under
      // the app's per-module policy instead of a second Chromium cache.
      'Cache-Control': 'no-store',
    });
    res.end(result.buf);
  }

  async _handleRequest(req, res) {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': '*',
      });
      res.end();
      return;
    }

    const reqUrl = new URL(req.url, `http://127.0.0.1:${this.port}`);
    if (this.localMusic && reqUrl.pathname.startsWith('/local-')) {
      return this.localMusic.serve(req,res,reqUrl.pathname);
    }
    if (reqUrl.pathname === '/proxy-image') {
      return this._handleImageProxy(req, res, reqUrl);
    }
    if (reqUrl.pathname !== '/proxy' && reqUrl.pathname !== '/proxy-audio') {
      res.writeHead(404, { 'Access-Control-Allow-Origin': '*' });
      res.end('Not found');
      return;
    }

    const target = reqUrl.searchParams.get('url');
    const referer = reqUrl.searchParams.get('referer') || '';
    const ua = reqUrl.searchParams.get('ua') || DEFAULT_UA;
    if (!target || !/^https?:\/\//i.test(target)) {
      res.writeHead(400, { 'Access-Control-Allow-Origin': '*' });
      res.end('Invalid target URL');
      return;
    }

    const headers = {
      'User-Agent': ua,
      Accept: '*/*',
    };
    if (referer) {
      headers.Referer = referer;
      try {
        headers.Origin = new URL(referer).origin;
      } catch {
        // ignore invalid referer
      }
    }
    if (req.headers.range) {
      headers.Range = req.headers.range;
    }

    const controller = new AbortController();
    req.on('close', () => controller.abort());

    const music = reqUrl.pathname === '/proxy-audio';
    const upstream = await (music ? fetchMedia : fetch)(target, {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers,
      redirect: 'follow',
      signal: controller.signal,
    });

    const contentType = upstream.headers.get('content-type') || '';
    const finalUrl = upstream.url || target;
    const isM3u8 =
      /\.m3u8(\?|$)/i.test(finalUrl) ||
      contentType.toLowerCase().includes('mpegurl') ||
      contentType.toLowerCase().includes('m3u8');

    if (music && isM3u8) {
      await upstream.body?.cancel();
      res.writeHead(415);
      res.end('Expected NetEase audio');
      return;
    }
    if (isM3u8 && req.method !== 'HEAD') {
      const playlistText = await upstream.text();
      const cleaned = this.shouldFilterM3u8Ads()
        ? this._stripSplicedAdsFromM3u8(playlistText, finalUrl)
        : playlistText;
      const rewritten = this._rewriteM3u8(cleaned, finalUrl, referer, ua);
      res.writeHead(upstream.status, {
        'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-cache',
      });
      res.end(rewritten);
      return;
    }

    const outHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges',
    };
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'cache-control']) {
      const v = upstream.headers.get(h);
      if (v) outHeaders[h] = v;
    }

    res.writeHead(upstream.status, outHeaders);
    if (req.method === 'HEAD' || !upstream.body) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(upstream.body);
    nodeStream.on('error', () => {
      if (!res.destroyed) res.destroy();
    });
    nodeStream.pipe(res);
  }

  _stripSplicedAdsFromM3u8(content, baseUrl) {
    if (!content.includes('#EXTINF:') || content.includes('#EXT-X-STREAM-INF')) {
      return content;
    }

    const lines = content.split(/\r?\n/);
    const headerLines = [];
    const blocks = [];
    let currentBlock = { lines: [], duration: 0, firstUri: '', segmentCount: 0 };
    let inBody = false;
    let footerLines = [];

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const trimmed = line.trim();

      if (trimmed === '#EXT-X-ENDLIST') {
        footerLines.push(line);
        continue;
      }

      if (!inBody) {
        if (trimmed.startsWith('#EXTINF:') || trimmed.startsWith('#EXT-X-DISCONTINUITY')) {
          inBody = true;
        } else {
          headerLines.push(line);
          continue;
        }
      }

      if (trimmed === '#EXT-X-DISCONTINUITY') {
        if (currentBlock.lines.length > 0) {
          blocks.push(currentBlock);
          currentBlock = { lines: [], duration: 0, firstUri: '', segmentCount: 0 };
        }
        continue;
      }

      currentBlock.lines.push(line);
      if (trimmed.startsWith('#EXTINF:')) {
        const dur = parseFloat(trimmed.slice(8).split(',')[0]);
        if (Number.isFinite(dur)) currentBlock.duration += dur;
      } else if (trimmed && !trimmed.startsWith('#')) {
        currentBlock.segmentCount += 1;
        if (!currentBlock.firstUri) {
          try {
            currentBlock.firstUri = new URL(trimmed, baseUrl).toString();
          } catch {
            currentBlock.firstUri = trimmed;
          }
        }
      }
    }

    if (currentBlock.lines.length > 0) {
      blocks.push(currentBlock);
    }

    if (blocks.length < 2) {
      return content;
    }

    const getDirPrefix = (uri) => {
      try {
        const u = new URL(uri);
        return `${u.origin}${u.pathname.slice(0, u.pathname.lastIndexOf('/') + 1)}`;
      } catch {
        return '';
      }
    };

    const dominant = blocks.reduce((best, b) => (b.duration > best.duration ? b : best), blocks[0]);
    if (dominant.duration < 90) {
      return content;
    }
    const dominantPrefix = getDirPrefix(dominant.firstUri);

    const keptBlocks = [];
    let strippedAny = false;
    for (const blk of blocks) {
      const blkPrefix = getDirPrefix(blk.firstUri);
      const explicitAdSeg = /(\/ad\/|adjump|pause_ad|pre_ad)/i.test(blk.firstUri);
      const isShortDiscontinuityAd =
        blk !== dominant &&
        blk.duration > 0 &&
        blk.duration <= 45 &&
        blk.segmentCount <= 15 &&
        ((dominantPrefix && blkPrefix && blkPrefix !== dominantPrefix) || explicitAdSeg);

      if (isShortDiscontinuityAd) {
        strippedAny = true;
        recordBlocked('m3u8-ad', blk.firstUri || baseUrl, `剔除 ${blk.duration.toFixed(1)}s 流内贴片广告`);
      } else {
        keptBlocks.push(blk);
      }
    }

    if (!strippedAny || keptBlocks.length === 0) {
      return content;
    }

    const out = [...headerLines];
    keptBlocks.forEach((blk, idx) => {
      if (idx > 0) out.push('#EXT-X-DISCONTINUITY');
      out.push(...blk.lines);
    });
    out.push(...footerLines);
    return out.join('\n');
  }

  _rewriteM3u8(content, baseUrl, referer, ua) {
    const resolveAndWrap = (rawUri) => {
      try {
        const abs = new URL(rawUri, baseUrl).toString();
        return this.buildProxyUrl(abs, referer, ua);
      } catch {
        return rawUri;
      }
    };

    return content
      .split(/\r?\n/)
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return line;
        if (trimmed.startsWith('#')) {
          return line.replace(/URI="([^"]+)"/g, (_, uri) => `URI="${resolveAndWrap(uri)}"`);
        }
        return resolveAndWrap(trimmed);
      })
      .join('\n');
  }
}

module.exports = { StreamProxyServer, sniffImageMime, publicImageUrl };
