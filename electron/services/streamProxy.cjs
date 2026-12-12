const http = require('http');
const { Readable } = require('stream');
const { recordBlocked } = require('./adBlocker.cjs');

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

class StreamProxyServer {
  constructor(options = {}) {
    this.server = null;
    this.port = 0;
    this.shouldFilterM3u8Ads = options.shouldFilterM3u8Ads || (() => true);
    this.imageCache = new Map();
    this.maxImageCacheEntries = 180;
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

  stop() {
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

  buildImageProxyUrl(targetUrl, referer = '', ua = '') {
    if (!this.port || !targetUrl) return targetUrl;
    if (targetUrl.startsWith('data:') || targetUrl.startsWith(`http://127.0.0.1:${this.port}`)) {
      return targetUrl;
    }
    const params = new URLSearchParams();
    params.set('url', targetUrl);
    if (referer) params.set('referer', referer);
    if (ua) params.set('ua', ua);
    return `http://127.0.0.1:${this.port}/proxy-image?${params.toString()}`;
  }

  buildAudioProxyUrl(targetUrl, referer = '', ua = '') {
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
      res.writeHead(400, { 'Access-Control-Allow-Origin': '*' });
      res.end('Invalid image URL');
      return;
    }

    const cacheKey = `${target}::${referer}`;
    const cached = this.imageCache.get(cacheKey);
    if (cached) {
      this.imageCache.delete(cacheKey);
      this.imageCache.set(cacheKey, cached);
      res.writeHead(200, {
        'Content-Type': cached.contentType,
        'Content-Length': cached.buf.length,
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=86400',
      });
      res.end(cached.buf);
      return;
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
      try {
        headers.Origin = new URL(refUrl).origin;
      } catch {
        // ignore
      }
    }

    const controller = new AbortController();
    req.on('close', () => controller.abort());

    const upstream = await fetch(target, {
      headers,
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!upstream.ok) {
      res.writeHead(upstream.status, { 'Access-Control-Allow-Origin': '*' });
      res.end(`Image HTTP ${upstream.status}`);
      return;
    }

    const ab = await upstream.arrayBuffer();
    const buf = Buffer.from(ab);
    const contentType = upstream.headers.get('content-type') || 'image/jpeg';

    if (buf.length > 0 && buf.length <= 6 * 1024 * 1024) {
      if (this.imageCache.size >= this.maxImageCacheEntries) {
        const oldestKey = this.imageCache.keys().next().value;
        this.imageCache.delete(oldestKey);
      }
      this.imageCache.set(cacheKey, { buf, contentType });
    }

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': buf.length,
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=86400',
    });
    res.end(buf);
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

    const upstream = await fetch(target, {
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

module.exports = { StreamProxyServer };
