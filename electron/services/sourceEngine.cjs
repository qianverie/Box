const { JSDOM } = require('jsdom');

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const CHALLENGE_PATTERNS = [
  /搜索验证/,
  /身份验证/,
  /Attention Required!\s*\|\s*Cloudflare/i,
  /Just a moment\.\.\./i,
  /cf-browser-verification/i,
  /id="smart-verify-btn"/i,
  /action="[^"]*\/captcha\/verify/i,
  /429 Too Many Requests/i,
  /访问过于频繁/,
  /请求过于频繁/,
  /系统安全防护/,
];

const NSFW_BLOCKED_RE = /(萝莉|幼女|童|小学生|初中生|高中生|未成年|loli|shota|underage|child)/i;

function isSafeForCategory(category, title = '', remarks = '') {
  if (category !== 'nsfw') return true;
  return !NSFW_BLOCKED_RE.test(`${title} ${remarks}`);
}

function detectChallengePage(html) {
  if (!html) return null;
  for (const pattern of CHALLENGE_PATTERNS) {
    if (pattern.test(html)) {
      return '该站点当前触发了访问/搜索验证（可通过「原站打开」手动验证或切换其他片源）';
    }
  }
  return null;
}

function getEffectiveSource(source) {
  if (!source) return source;
  const clone = JSON.parse(JSON.stringify(source));
  const base = (clone.baseURL || '').trim();
  if (!base) return clone;

  let targetOrigin = '';
  try {
    targetOrigin = new URL(base).origin;
  } catch {
    return clone;
  }

  const swapOrigin = (urlStr) => {
    if (!urlStr || typeof urlStr !== 'string') return urlStr;
    try {
      const parsed = new URL(urlStr);
      const baseOrigin = clone._originalBaseOrigin || parsed.origin;
      if (parsed.origin === baseOrigin && targetOrigin) {
        return targetOrigin + parsed.pathname + parsed.search + parsed.hash;
      }
      return urlStr;
    } catch {
      return urlStr;
    }
  };

  if (clone._originalBaseOrigin && clone._originalBaseOrigin !== targetOrigin) {
    if (clone.searchURL) clone.searchURL = swapOrigin(clone.searchURL);
    if (clone.searchApiConfig?.request?.url) {
      clone.searchApiConfig.request.url = swapOrigin(clone.searchApiConfig.request.url);
    }
    if (clone.searchApiConfig?.sourceTemplate) {
      clone.searchApiConfig.sourceTemplate = swapOrigin(clone.searchApiConfig.sourceTemplate);
    }
    if (clone.chapterApiConfig?.request?.url) {
      clone.chapterApiConfig.request.url = swapOrigin(clone.chapterApiConfig.request.url);
    }
    if (clone.chapterApiConfig?.episodePage?.url) {
      clone.chapterApiConfig.episodePage.url = swapOrigin(clone.chapterApiConfig.episodePage.url);
    }
    clone.referer = `${targetOrigin}/`;
  }

  return clone;
}

function updateSourceBaseUrl(source, newBaseUrl) {
  const url = new URL(newBaseUrl.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('请输入有效的 HTTP 或 HTTPS 域名');
  }
  const oldOrigin = new URL(source.baseURL).origin;
  const previous = source._previousDetailUrls || [];
  const updated = getEffectiveSource({
    ...source,
    _previousDetailUrls: [...previous, { origin: oldOrigin, template: source.searchApiConfig?.sourceTemplate || '' }].slice(-16),
    _originalBaseOrigin: oldOrigin,
    baseURL: url.href.replace(/\/+$/, ''),
  });
  updated._originalBaseOrigin = source._originalBaseOrigin || oldOrigin;
  return updated;
}

// Migrate at request time so saved favorites and history retain their original keys.
function resolveDetailTarget(source, target) {
  if (!/^https?:\/\//i.test(target)) return target;
  const previous = source._previousDetailUrls || [];
  const nextTemplate = source.searchApiConfig?.sourceTemplate;
  if (nextTemplate?.includes('@source')) {
    for (const { template } of previous) {
      if (!template?.includes('@source')) continue;
      const [prefix, suffix] = template.split('@source');
      if (target.startsWith(prefix) && target.endsWith(suffix)) {
        const id = target.slice(prefix.length, target.length - suffix.length);
        if (/^[a-zA-Z0-9_-]+$/.test(id)) return nextTemplate.replace('@source', id);
      }
    }
  }
  const url = new URL(target);
  if (url.origin === source._originalBaseOrigin || previous.some(p => p.origin === url.origin)) {
    return new URL(source.baseURL).origin + url.pathname + url.search + url.hash;
  }
  return target;
}

function evalJsonPath(data, pathExpr) {
  if (!pathExpr || data == null) return [];
  const clean = pathExpr.trim().replace(/^\$\.?/, '');
  if (!clean) return [data];

  const tokens = [];
  const regex = /([^.[\]]+)|\[(\*|\d+)\]/g;
  let match;
  while ((match = regex.exec(clean)) !== null) {
    if (match[1] !== undefined) tokens.push(match[1]);
    else if (match[2] !== undefined) tokens.push(match[2] === '*' ? '*' : Number(match[2]));
  }

  let current = [data];
  for (const token of tokens) {
    const next = [];
    for (const item of current) {
      if (item == null) continue;
      if (token === '*') {
        if (Array.isArray(item)) next.push(...item);
        else if (typeof item === 'object') next.push(...Object.values(item));
      } else if (typeof token === 'number') {
        if (Array.isArray(item) && item[token] !== undefined) next.push(item[token]);
      } else if (typeof item === 'object' && item[token] !== undefined) {
        next.push(item[token]);
      }
    }
    current = next;
  }
  return current;
}

function evalJsonScalar(data, pathExpr) {
  const res = evalJsonPath(data, pathExpr);
  if (!res.length || res[0] == null) return '';
  return String(res[0]).trim();
}

function normalizeRelativeXPath(expr) {
  if (!expr) return '';
  return expr
    .split('|')
    .map((part) => {
      const p = part.trim();
      if (!p || p === '.') return p;
      if (p.startsWith('//')) return `.${p}`;
      if (p.startsWith('/')) return `.${p}`;
      return p;
    })
    .join(' | ');
}

function evalXPathNodes(doc, expr, contextNode = doc) {
  if (!expr) return [];
  const isSubtree = contextNode !== doc;
  const finalExpr = isSubtree ? normalizeRelativeXPath(expr) : expr;
  try {
    const snapshot = doc.evaluate(finalExpr, contextNode, null, 7 /* ORDERED_NODE_SNAPSHOT_TYPE */, null);
    const out = [];
    for (let i = 0; i < snapshot.snapshotLength; i += 1) {
      out.push(snapshot.snapshotItem(i));
    }
    return out;
  } catch {
    return [];
  }
}

function extractNodeText(nodes) {
  for (const node of nodes) {
    if (!node) continue;
    const text = (node.nodeValue ?? node.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (text) return text;
  }
  return '';
}

function extractNodeHref(nodes, baseURL) {
  for (const node of nodes) {
    if (!node) continue;
    let raw = '';
    if (node.nodeType === 2) raw = node.nodeValue || '';
    else if (node.getAttribute) raw = node.getAttribute('href') || node.getAttribute('data-url') || '';
    raw = (raw || '').trim();
    if (raw && !raw.startsWith('javascript:')) {
      try {
        return new URL(raw, baseURL).toString();
      } catch {
        return raw;
      }
    }
  }
  return '';
}

function extractFallbackCover(node, baseURL) {
  if (!node || !node.querySelector) return '';
  const img = node.querySelector('img');
  if (!img) return '';
  const raw =
    img.getAttribute('data-original') ||
    img.getAttribute('data-src') ||
    img.getAttribute('data-lazy-src') ||
    img.getAttribute('src') ||
    '';
  if (!raw || raw.startsWith('data:image')) return '';
  try {
    return new URL(raw.trim(), baseURL).toString();
  } catch {
    return raw.trim();
  }
}

function resolveUrl(raw, baseURL) {
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('//')) return `https:${raw}`;
  try {
    return new URL(raw, baseURL).toString();
  } catch {
    return raw;
  }
}

async function performFetch(url, options) {
  try {
    const electron = require('electron');
    if (electron && electron.session) {
      const ses = electron.session.fromPartition('persist:anime-browser');
      if (ses && typeof ses.fetch === 'function') {
        return await ses.fetch(url, options);
      }
    }
  } catch {
    // Running outside Electron (e.g. Node CLI test)
  }
  return await fetch(url, options);
}

async function httpRequest(url, { method = 'GET', headers = {}, query = {}, timeoutMs = 12000, userAgent = '', referer = '' } = {}) {
  const target = new URL(url);
  for (const [k, v] of Object.entries(query || {})) {
    target.searchParams.set(k, v);
  }

  const reqHeaders = {
    'User-Agent': userAgent || DEFAULT_UA,
    Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    ...headers,
  };
  if (referer && !reqHeaders.Referer) reqHeaders.Referer = referer;

  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('请求超时');
    const timer = setTimeout(() => controller.abort(), remaining);
    try {
      const resp = await performFetch(target.toString(), {
        method,
        headers: reqHeaders,
        redirect: 'follow',
        signal: controller.signal,
      });
      if (resp.status >= 502 && attempt === 0) {
        await resp.body?.cancel().catch(() => {});
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }
      const text = await resp.text();
      return { ok: resp.ok, status: resp.status, url: resp.url, text };
    } catch (err) {
      lastErr = err;
      if (attempt === 0 && err?.name !== 'AbortError') {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }
      throw lastErr;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('HTTP request failed');
}

function replacePlaceholders(template, vars) {
  let out = String(template || '');
  for (const [key, value] of Object.entries(vars)) {
    out = out.split(`@${key}`).join(String(value ?? ''));
  }
  return out;
}

async function searchSource(rawSource, keyword, timeoutMs = 12000) {
  const source = getEffectiveSource(rawSource);
  const start = Date.now();
  try {
    if (source.searchMode === 'api' && source.searchApiConfig?.request?.url) {
      const cfg = source.searchApiConfig;
      const query = {};
      for (const [k, v] of Object.entries(cfg.request.query || {})) {
        query[k] = replacePlaceholders(v, { keyword });
      }
      const reqUrl = replacePlaceholders(cfg.request.url, { keyword });
      const res = await httpRequest(reqUrl, {
        timeoutMs,
        method: cfg.request.method || 'GET',
        headers: cfg.request.headers || {},
        query,
        userAgent: source.userAgent,
        referer: source.referer || source.baseURL,
      });

      if (!res.ok) {
        return {
          sourceId: source.id,
          sourceName: source.title || source.name,
          items: [],
          blocked: res.status === 403,
          error: res.status === 403 ? '站点返回 403（可能启用了防护或域名已失效）' : `HTTP ${res.status}`,
          latencyMs: Date.now() - start,
        };
      }

      const json = JSON.parse(res.text);
      const rows = evalJsonPath(json, cfg.listPath);
      const items = rows
        .map((row) => {
          const title = evalJsonScalar(row, cfg.namePath);
          const rawSrc = evalJsonScalar(row, cfg.sourcePath);
          if (!title || !rawSrc) return null;
          const detailUrl = cfg.sourceTemplate
            ? replacePlaceholders(cfg.sourceTemplate, { source: rawSrc })
            : rawSrc;
          const cover = cfg.coverPath ? resolveUrl(evalJsonScalar(row, cfg.coverPath), source.baseURL) : '';
          const typeName = cfg.typePath ? evalJsonScalar(row, cfg.typePath) : '';
          const rawRemarks = cfg.remarksPath ? evalJsonScalar(row, cfg.remarksPath) : '';
          const remarks = [typeName, rawRemarks].filter(Boolean).join(' · ');
          if (!isSafeForCategory(source.category, title, remarks)) return null;
          const blurb = cfg.blurbPath ? evalJsonScalar(row, cfg.blurbPath) : '';
          return {
            title,
            sourceId: source.id,
            sourceName: source.title || source.name,
            category: source.category || 'anime',
            detailUrl,
            cover,
            remarks,
            blurb,
          };
        })
        .filter(Boolean);

      return {
        sourceId: source.id,
        sourceName: source.title || source.name,
        items,
        blocked: false,
        error: null,
        latencyMs: Date.now() - start,
      };
    }

    if (!source.searchURL) {
      return {
        sourceId: source.id,
        sourceName: source.title || source.name,
        items: [],
        blocked: false,
        error: '该片源未配置搜索地址',
        latencyMs: Date.now() - start,
      };
    }

    const searchUrl = replacePlaceholders(source.searchURL, { keyword: encodeURIComponent(keyword) });
    const res = await httpRequest(searchUrl, {
      timeoutMs,
      userAgent: source.userAgent,
      referer: source.referer || source.baseURL,
    });

    const challenge = detectChallengePage(res.text);
    if (challenge || res.status === 403) {
      return {
        sourceId: source.id,
        sourceName: source.title || source.name,
        items: [],
        blocked: true,
        error: challenge || '站点返回 403，可能需要原站人工验证',
        latencyMs: Date.now() - start,
      };
    }

    if (!res.ok) throw new Error('搜索返回 HTTP ' + res.status);
    const dom = new JSDOM(res.text, { url: res.url || searchUrl });
    const doc = dom.window.document;
    const listNodes = evalXPathNodes(doc, source.searchList, doc);

    const items = listNodes
      .map((itemNode) => {
        const nameNodes = evalXPathNodes(doc, source.searchName, itemNode);
        const linkNodes = source.searchResult === '.' ? [itemNode] : evalXPathNodes(doc, source.searchResult, itemNode);
        const title = extractNodeText(nameNodes);
        const detailUrl = extractNodeHref(linkNodes, res.url || source.baseURL);
        if (!title || !detailUrl) return null;
        return {
          title,
          sourceId: source.id,
          sourceName: source.title || source.name,
          category: source.category || 'anime',
          detailUrl,
          cover: extractFallbackCover(itemNode, res.url || source.baseURL),
          remarks: '',
          blurb: '',
        };
      })
      .filter(Boolean);

    return {
      sourceId: source.id,
      sourceName: source.title || source.name,
      items,
      blocked: false,
      error: null,
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    return {
      sourceId: source.id,
      sourceName: source.title || source.name,
      items: [],
      blocked: false,
      error: err.name === 'AbortError' ? '请求超时' : err.message,
      latencyMs: Date.now() - start,
    };
  }
}

async function fetchSourceDetails(rawSource, animeItem, timeoutMs = 12000) {
  const source = getEffectiveSource(rawSource);
  const target = resolveDetailTarget(source, animeItem.detailUrl);

  if (source.chapterMode === 'api' && source.chapterApiConfig?.request?.url) {
    const cfg = source.chapterApiConfig;
    const reqUrl = replacePlaceholders(cfg.request.url, { source: target });
    const query = {};
    for (const [k, v] of Object.entries(cfg.request.query || {})) {
      query[k] = replacePlaceholders(v, { source: target });
    }
    const res = await httpRequest(reqUrl, {
      timeoutMs,
      method: cfg.request.method || 'GET',
      headers: cfg.request.headers || {},
      query,
      userAgent: source.userAgent,
      referer: source.referer || source.baseURL,
    });
    if (!res.ok) {
      throw new Error(`详情接口返回 HTTP ${res.status}`);
    }
    const json = JSON.parse(res.text);
    const roads = [];

    if (cfg.format === 'delimited') {
      const roadNamesRaw = evalJsonScalar(json, cfg.roadNamesPath);
      const roadEpsRaw = evalJsonScalar(json, cfg.roadEpisodesPath);
      const roadSep = cfg.roadSeparator || '$$$';
      const epSep = cfg.episodeSeparator || '#';
      const fieldSep = cfg.fieldSeparator || '$';

      const roadNames = roadNamesRaw ? roadNamesRaw.split(roadSep) : [];
      const roadBlocks = roadEpsRaw ? roadEpsRaw.split(roadSep) : [];

      roadBlocks.forEach((block, roadIndex) => {
        const episodes = [];
        const parts = block.split(epSep).filter(Boolean);
        parts.forEach((entry, idx) => {
          const [epName, epVal] = entry.includes(fieldSep)
            ? [entry.split(fieldSep)[0], entry.split(fieldSep).slice(1).join(fieldSep)]
            : [`第${idx + 1}集`, entry];
          let episodeUrl = epVal;
          let directVideoUrl = '';
          if (/\.(mp4|m3u8|flv|webm)(\?|$)/i.test(epVal)) {
            directVideoUrl = epVal;
          }
          if (cfg.episodePage?.url) {
            const epPage = new URL(
              replacePlaceholders(cfg.episodePage.url, {
                episodeUrl: epVal,
                source: target,
                roadIndex,
                episodeNumber: idx + 1,
              })
            );
            for (const [qk, qv] of Object.entries(cfg.episodePage.query || {})) {
              epPage.searchParams.set(
                qk,
                replacePlaceholders(qv, {
                  episodeUrl: epVal,
                  source: target,
                  roadIndex,
                  episodeNumber: idx + 1,
                })
              );
            }
            episodeUrl = epPage.toString();
          }
          episodes.push({
            index: idx,
            name: epName || `第${idx + 1}集`,
            url: episodeUrl,
            directVideoUrl,
          });
        });

        if (episodes.length > 0) {
          roads.push({
            name: roadNames[roadIndex] || `播放线路 ${roadIndex + 1}`,
            episodes,
          });
        }
      });

      // Prefer direct .m3u8/.mp4 roads before iframe/share wrapper roads
      roads.sort((a, b) => {
        const aDirect = a.episodes.some((e) => Boolean(e.directVideoUrl)) || /m3u8/i.test(a.name);
        const bDirect = b.episodes.some((e) => Boolean(e.directVideoUrl)) || /m3u8/i.test(b.name);
        return Number(bDirect) - Number(aDirect);
      });
    } else {
      // nested format
      const roadItems = cfg.roadsPath ? evalJsonPath(json, cfg.roadsPath) : [json];
      roadItems.forEach((roadObj, roadIndex) => {
        const roadName = cfg.roadNamePath ? evalJsonScalar(roadObj, cfg.roadNamePath) : `默认线路 ${roadIndex + 1}`;
        const epItems = evalJsonPath(roadObj, cfg.episodesPath);
        const episodes = epItems.map((epObj, idx) => {
          const rawName = cfg.episodeNamePath ? evalJsonScalar(epObj, cfg.episodeNamePath) : '';
          const epName = rawName ? (/^\d+$/.test(rawName) ? `第${rawName}集` : rawName) : `第${idx + 1}集`;
          const epVal = cfg.episodeUrlPath ? evalJsonScalar(epObj, cfg.episodeUrlPath) : '';
          let episodeUrl = epVal;
          if (cfg.episodePage?.url) {
            const epPage = new URL(
              replacePlaceholders(cfg.episodePage.url, {
                episodeUrl: epVal,
                source: target,
                roadIndex,
                episodeNumber: idx + 1,
              })
            );
            for (const [qk, qv] of Object.entries(cfg.episodePage.query || {})) {
              epPage.searchParams.set(
                qk,
                replacePlaceholders(qv, {
                  episodeUrl: epVal,
                  source: target,
                  roadIndex,
                  episodeNumber: idx + 1,
                })
              );
            }
            episodeUrl = epPage.toString();
          }
          return {
            index: idx,
            name: epName,
            url: episodeUrl,
            directVideoUrl: '',
          };
        });

        if (episodes.length > 0) {
          roads.push({ name: roadName || `播放线路 ${roadIndex + 1}`, episodes });
        }
      });
    }

    return {
      title: animeItem.title,
      cover: animeItem.cover || '',
      blurb: animeItem.blurb || evalJsonScalar(json, '$.info.vod_blurb') || evalJsonScalar(json, '$.data.vodBlurb') || '',
      roads,
      blocked: false,
      reason: null,
    };
  }

  // XPath detail parsing
  const res = await httpRequest(target, {
    timeoutMs,
    userAgent: source.userAgent,
    referer: source.referer || source.baseURL,
  });

  const challenge = detectChallengePage(res.text);
  if (challenge || res.status === 403) {
    return {
      title: animeItem.title,
      cover: animeItem.cover || '',
      blurb: animeItem.blurb || '',
      roads: [],
      blocked: true,
      reason: challenge || `HTTP ${res.status}，站点可能启用了访问验证`,
    };
  }

  if (!res.ok) throw new Error('详情返回 HTTP ' + res.status);
  const dom = new JSDOM(res.text, { url: res.url || target });
  const doc = dom.window.document;
  const roadNodes = evalXPathNodes(doc, source.chapterRoads, doc);
  const roads = [];

  roadNodes.forEach((roadNode, roadIndex) => {
    const epNodes = evalXPathNodes(doc, source.chapterResult, roadNode);
    const seen = new Set();
    const episodes = [];
    epNodes.forEach((epNode) => {
      const name = extractNodeText([epNode]) || `第${episodes.length + 1}集`;
      const href = extractNodeHref([epNode], res.url || source.baseURL);
      if (!href || seen.has(href)) return;
      seen.add(href);
      episodes.push({
        index: episodes.length,
        name,
        url: href,
        directVideoUrl: '',
      });
    });
    if (episodes.length > 0) {
      roads.push({
        name: `线路 ${roadIndex + 1}`,
        episodes,
      });
    }
  });

  let cover = animeItem.cover || '';
  if (!cover) {
    const ogImg = doc.querySelector('meta[property="og:image"]')?.getAttribute('content');
    if (ogImg) cover = resolveUrl(ogImg, res.url || source.baseURL);
  }
  let blurb = animeItem.blurb || '';
  if (!blurb) {
    const desc = doc.querySelector('meta[name="description"]')?.getAttribute('content');
    if (desc) blurb = desc.trim();
  }

  return {
    title: animeItem.title,
    cover,
    blurb,
    roads,
    blocked: false,
    reason: null,
  };
}

async function probeSourceConnectivity(rawSource) {
  const source = getEffectiveSource(rawSource);
  const start = Date.now();
  try {
    const probeUrl = replacePlaceholders(source.searchApiConfig?.request?.url || source.baseURL, { keyword: encodeURIComponent('动画') });
    const res = await httpRequest(probeUrl, {
      query: Object.fromEntries(Object.entries(source.searchApiConfig?.request?.query || {}).map(([k,v]) => [k, replacePlaceholders(v, { keyword: '动画' })])),
      headers: source.searchApiConfig?.request?.headers || {},
      timeoutMs: 8000,
      userAgent: source.userAgent,
    });
    const challenge = detectChallengePage(res.text);
    if (challenge) {
      return { ok: false, status: res.status, latencyMs: Date.now() - start, message: '触发站点验证（需浏览器访问）' };
    }
    if (res.ok && source.searchMode === 'api') {
      try {
        const data = JSON.parse(res.text);
        const path = source.searchApiConfig?.listPath?.replace(/\[\*\]$/, '');
        if (path && !evalJsonPath(data, path).some(list => Array.isArray(list))) {
          return { ok: false, status: res.status, latencyMs: Date.now() - start, message: '搜索列表结构已变化，请检查规则' };
        }
      } catch {
        return { ok: false, status: res.status, latencyMs: Date.now() - start, message: '接口未返回 JSON，请检查规则' };
      }
    }
    return {
      ok: res.ok,
      status: res.status,
      latencyMs: Date.now() - start,
      message: res.ok ? `连接正常 (${Date.now() - start}ms)` : `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      latencyMs: Date.now() - start,
      message: err.name === 'AbortError' ? '连接超时' : err.message,
    };
  }
}

async function fetchKazumiRegistry() {
  const res = await httpRequest('https://raw.githubusercontent.com/Predidit/KazumiRules/main/index.json', {
    timeoutMs: 10000,
  });
  if (!res.ok) throw new Error(`拉取规则仓库失败: HTTP ${res.status}`);
  return JSON.parse(res.text);
}

async function fetchKazumiRule(ruleName) {
  const url = `https://raw.githubusercontent.com/Predidit/KazumiRules/main/${encodeURIComponent(ruleName)}.json`;
  const res = await httpRequest(url, { timeoutMs: 10000 });
  if (!res.ok) throw new Error(`拉取规则 ${ruleName} 失败: HTTP ${res.status}`);
  const parsed = JSON.parse(res.text);
  return {
    id: parsed.name || ruleName,
    title: parsed.name || ruleName,
    tag: 'Kazumi 社区规则',
    description: `从 KazumiRules 导入 (v${parsed.version || '1.0'})`,
    releasePage: parsed.baseURL || '',
    enabled: true,
    priority: 50,
    ...parsed,
  };
}

module.exports = {
  getEffectiveSource,
  resolveDetailTarget,
  updateSourceBaseUrl,
  searchSource,
  fetchSourceDetails,
  probeSourceConnectivity,
  fetchKazumiRegistry,
  fetchKazumiRule,
};
