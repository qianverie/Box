const {batchUrls,inlineUrls} = require('./comicPageData.cjs');
const crypto = require('crypto');
const { checkRequest, managedLoad, publicLink } = require('./subscriptionTransport.cjs');
const { JSDOM } = require('jsdom');
const { searchError, fetchSearch, parseSearchJson, runSourceSearch } = require('./searchFailure.cjs');
const { memoryCache } = require('./memoryCache.cjs');
const { createDiscoveryStore, discoveryCover } = require('./novelCache.cjs');

const compact = value => typeof value === 'string' ? value.replace(/\s+/g,' ').trim() : '';
const ratingSelector = '.score, .rating, .mh-item-score, .book-list-info-title-score, [itemprop="ratingValue"]';
const statusSelector = '.status, .state, .book-list-info-status, .mh-item-status';
const statusText = /^(?:已?完[结結]|[连連][载載]中?|已完本|完本|休刊中?|停更|暂停更新)$/;
const role = /(?:作者|原作|原著|作[画畫]|[绘繪]者|[画畫][师師]|插[画畫]|編劇|编剧|别名|別名|又名|版本|状态|狀態|评分|評分|类型|類型|更新|更新时间|最新章节|简介|簡介)\s*[:：]/g;

function rating(value) {
  const hit = compact(String(value ?? '')).match(/^(?:[評评]分\s*[:：]?\s*)?(10(?:\.0+)?|\d(?:\.\d+)?)\s*分?$/);
  return hit ? Number(hit[1]) : undefined;
}

function plainExcerpt(node) {
  if (node?.querySelector('script, style, noscript')) {
    node = node.cloneNode(true);
    node.querySelectorAll('script, style, noscript').forEach(el=>el.remove());
  }
  return compact(node?.textContent).replace(/^[简簡]介\s*[:：]\s*/,'').slice(0,600);
}

function bylineText(row) {
  if (!row.querySelector('a + a')) return row.textContent;
  const copy = row.cloneNode(true);
  for (const link of copy.querySelectorAll('a + a')) {
    if (link.previousSibling?.nodeName==='A' || !compact(link.previousSibling?.textContent)) link.before(' · ');
  }
  return copy.textContent;
}

// Keep labels scoped to the search card. A byline such as 原作：甲 is
// evidence of authorship only, never evidence that this is an original edition.
function comicInfo() {
  const fields = {};
  const credits = {author:new Set(),originalAuthor:new Set(),artist:new Set()};
  const aliases = new Set();
  function add(key,raw) {
    const value = compact(raw).replace(/[，,；;、|·/\s]+$/,'');
    if (!value || /https?:\/\//i.test(value)) return;
    if (/^(?:别名|別名|又名)$/.test(key)) {
      for (const name of value.split(/[,，、;；|]|\s+\/\s+/)) {
        if (name.trim() && name.trim().length<=180 && aliases.size<12) aliases.add(name.trim());
      }
    } else if (key==='版本') {
      if (value.length<=40 && !/[：:]/.test(value)) fields.editionLabel ??= value;
    } else if (/^(?:状态|狀態)$/.test(key)) {
      if (statusText.test(value)) fields.status ??= value;
    } else if (/^[評评]分$/.test(key)) {
      const score = rating(value);
      if (score!==undefined) fields.score ??= score;
    } else if (/^(?:作者|原作|原著|作[画畫]|[绘繪]者|[画畫][师師]|插[画畫]|編劇|编剧)$/.test(key)) {
      if (value.length > 120 || statusText.test(value) || /^(?:未知|佚名|暂无|不详|[-—]+)$/.test(value)) return;
      const field = /^(原作|原著)$/.test(key) ? 'originalAuthor' :
        /^(作者|编剧|編劇)$/.test(key) ? 'author' : 'artist';
      credits[field].add(value);
    }
  }
  function read(raw,fallback) {
    const value = compact(raw);
    const labels = [...value.matchAll(role)];
    if (!labels.length) {
      if (fallback) add(fallback,value);
      return;
    }
    if (labels[0].index !== 0) return;
    labels.forEach((label,i) => add(label[0].replace(/[\s:：]+$/,''),
      value.slice(label.index+label[0].length,labels[i+1]?.index)));
    return true;
  }
  return {read,fields,finish() {
    if (credits.originalAuthor.size) fields.originalAuthor = [...credits.originalAuthor].join(' · ');
    if (credits.artist.size) fields.artist = [...credits.artist].join(' · ');
    fields.author = [...credits.author].join(' · ');
    if (!fields.author && fields.originalAuthor && fields.artist) {
      fields.author = [...new Set([...credits.originalAuthor,...credits.artist])].join(' · ');
    }
    if (aliases.size) fields.aliases = [...aliases];
    return fields;
  }};
}

function comicCard(card,anchor,{titleNode,authorNode} = {}) {
  const info = comicInfo();
  const titleBox = titleNode || card?.querySelector('.book-list-info-title, .mh-item-title, .title') ||
    anchor?.querySelector('[itemprop="name"]');
  const link = titleBox?.matches('a') ? titleBox :
    [...(titleBox?.querySelectorAll('a') || [])].find(a => !a.href || a.href===anchor?.href);
  const node = link || titleBox || anchor;
  const copy = node?.cloneNode(true);
  const badges = copy?.querySelectorAll('span, em, i, b, small, '+ratingSelector+', '+statusSelector);
  for (const badge of Array.from(badges || []).reverse()) {
    const value=compact(badge.textContent || badge.getAttribute('content'));
    const trailing = compact(copy.textContent).endsWith(value) && compact(copy.textContent)!==value;
    if (rating(value)!==undefined && (badge.matches(ratingSelector) || (trailing && value.endsWith('分')))) {
      info.read(value,'评分');
      badge.remove();
    } else if (statusText.test(value) && (trailing || badge.matches(statusSelector))) {
      info.read(value,'状态');
      badge.remove();
    }
  }
  const attr = compact(node?.getAttribute('title') || anchor?.getAttribute('title'));
  const alt = compact(anchor?.querySelector('img')?.getAttribute('alt'));
  const visible = compact(copy?.textContent);
  const hintFirst = /(?:\.\.\.|…)$|^(?:查看详情|立即阅读|开始阅读)$/.test(visible);
  let title = hintFirst ? attr || alt || visible : visible || attr || alt;
  // Only an isolated score/state suffix is separable in unstructured text.
  for (let n=0;n<2;n++) {
    const suffix = title.match(/\s+(\S+)$/u);
    if (!suffix) break;
    if (statusText.test(suffix[1])) info.read(suffix[1],'状态');
    else if (suffix[1].endsWith('分') && rating(suffix[1])!==undefined) info.read(suffix[1],'评分');
    else break;
    title = title.slice(0,suffix.index);
  }
  for (const badge of titleBox?.querySelectorAll('span, em, i, b, small') || []) {
    if (node.contains(badge)) continue;
    const value=compact(badge.textContent);
    if (statusText.test(value)) info.read(value,'状态');
    else if (value.endsWith('分') && rating(value)!==undefined) info.read(value,'评分');
  }
  if (card) {
    const selectors = [
      ['作者','.author, .mh-item-author, .book-list-info-author, [rel="author"], [itemprop="author"]'],
      ['原作','.original-author, .originalAuthor'],['作画','.artist, .illustrator, [itemprop="illustrator"]'],
      ['别名','.alias, .aliases, .other-name, [itemprop="alternateName"]'],
      ['版本','.edition-label, [itemprop="bookEdition"]'],
      ['评分',ratingSelector],['状态',statusSelector],
    ];
    const intro = card.querySelector('.intro, .description, .summary, .desc, .book-list-info-desc, .book-list-info-intro, .mh-item-desc, [itemprop="description"], .banner_detail_form .content');
    const excerpt = plainExcerpt(intro);
    if (excerpt) info.fields.intro = excerpt;
    const labelled = [];
    const skip = el => intro?.contains(el) || titleBox?.contains(el) || labelled.some(parent=>parent.contains(el));
    for (const row of card.querySelectorAll('p, dd, .book-list-info-tip, .subtitle, .byline, span')) {
      if (!skip(row) && info.read(bylineText(row))) labelled.push(row);
    }
    for (const [field,selector] of selectors) {
      const elements = field==='作者' && authorNode ? [authorNode] : card.querySelectorAll(selector);
      for (const el of elements) {
        const parent = el.parentElement?.closest(selector);
        if (intro?.contains(el) || labelled.some(row=>row.contains(el)) || (parent && card.contains(parent))) continue;
        info.read(el.getAttribute('content') || bylineText(el),field);
      }
    }
  }
  return {title,...info.finish()};
}

function apiMetadata(row) {
  const info = comicInfo();
  for (const [field,raw] of [['作者',row.author],['原作',row.original_author],['作画',row.artist || row.illustrator],
    ['别名',row.alias],['别名',row.aliases],['版本',row.edition_label],['状态',row.status?.display || row.status]]) {
    for (const person of Array.isArray(raw) ? raw : [raw]) {
      info.read(typeof person==='string' ? person : person?.name,field);
    }
  }
  if (rating(row.score)!==undefined) info.fields.score = rating(row.score);
  const description=compact(row.brief || row.intro);
  const intro=description.includes('<') ? plainExcerpt(JSDOM.fragment(description)) : description.slice(0,600);
  if (intro) info.fields.intro = intro;
  return info.finish();
}

function decryptCopyMangaPayload(enc, key = '0p0zzpvv.nmn.oop') {
  try {
    if (!enc || typeof enc !== 'string' || enc.length <= 16) return null;
    const iv = Buffer.from(enc.slice(0, 16), 'utf8');
    const ct = Buffer.from(enc.slice(16), 'hex');
    const decipher = crypto.createDecipheriv('aes-128-cbc', Buffer.from(key, 'utf8'), iv);
    const plain = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
    return JSON.parse(plain);
  } catch {
    return null;
  }
}

const COPYMANGA_API_HOSTS = [
  'https://api.copy202601.com',
  'https://api.copy-manga.com',
  'https://api.copy2000.online',
  'https://api.mangacopy.com',
];
const COPYMANGA_WEB_HOSTS = [
  'https://www.mangacopy.com',
  'https://www.copy20.com',
  'https://www.manga2026.xyz',
];
let dynamicCopyHostsCache;
const comicHostCache = memoryCache(
  () => dynamicCopyHostsCache ? Buffer.byteLength(JSON.stringify(dynamicCopyHostsCache)) : 0,
  () => { dynamicCopyHostsCache = undefined; }
);
const COPYMANGA_AUTH_SECRET = Buffer.from('M2FmMDg1OTAzMTEwMzJlZmUwNjYwNTUwYTA1NjNhNTM=', 'base64').toString('utf8');

let copyDeviceProfile = null;
function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}
function generateCopyDeviceProfile() {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let pseudoid = '';
  for (let i = 0; i < 16; i++) pseudoid += chars[randInt(0, chars.length - 1)];
  const randUpper = () => String.fromCharCode(65 + randInt(0, 25));
  return {
    deviceinfo: `${randInt(1000000, 9999999)}V-${randInt(1000, 9999)}`,
    device: `${randUpper()}${randUpper()}${randInt(0, 9)}${randUpper()}.${String(randInt(100000, 999999))}.${String(randInt(100, 999))}`,
    pseudoid,
  };
}
function getCopyMangaHeaders(region = '0', resetDevice = false) {
  if (resetDevice || !copyDeviceProfile) {
    copyDeviceProfile = generateCopyDeviceProfile();
  }
  const now = new Date();
  const dt = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')}`;
  const ts = String(Math.floor(now.getTime() / 1000));
  const sig = crypto.createHmac('sha256', COPYMANGA_AUTH_SECRET).update(ts, 'utf8').digest('hex');
  return {
    'User-Agent': 'COPY/3.0.6',
    source: 'copyApp',
    deviceinfo: copyDeviceProfile.deviceinfo,
    dt,
    platform: '3',
    referer: 'com.copymanga.app-3.0.6',
    version: '3.0.6',
    device: copyDeviceProfile.device,
    pseudoid: copyDeviceProfile.pseudoid,
    Accept: 'application/json',
    region,
    authorization: 'Token',
    umstring: 'b4c89ca4104ea9a97750314d791520ac',
    'x-auth-timestamp': ts,
    'x-auth-signature': sig,
  };
}

async function getLiveCopyHosts(searchSignal) {
  if (dynamicCopyHostsCache && Date.now() - dynamicCopyHostsCache.at < 30 * 60 * 1000) {
    return dynamicCopyHostsCache;
  }
  const mayStore = comicHostCache.begin();
  try {
    const j = await fetchJson(
      'https://api.copy-manga.com/api/v3/system/network2?platform=3',
      getCopyMangaHeaders('0', false),
      5000,
      searchSignal && AbortSignal.any([searchSignal, AbortSignal.timeout(5000)])
    );
    const apiList = (j?.results?.api || [])
      .flat()
      .filter(Boolean)
      .map((h) => (/^https?:\/\//i.test(h) ? h.replace(/\/+$/, '') : `https://${h.replace(/\/+$/, '')}`));
    const shareList = (j?.results?.share || [])
      .filter(Boolean)
      .map((h) => (/^https?:\/\//i.test(h) ? h.replace(/\/+$/, '') : `https://${h.replace(/\/+$/, '')}`));
    if (apiList.length > 0) {
      const hosts = {
        at: Date.now(),
        apiHosts: Array.from(new Set([...apiList, ...COPYMANGA_API_HOSTS])),
        webHosts: Array.from(new Set([...COPYMANGA_WEB_HOSTS, ...shareList])),
      };
      if (mayStore()) dynamicCopyHostsCache = hosts;
      return hosts;
    }
  } catch (error) {
    searchSignal?.throwIfAborted();
    if (searchSignal && ['verify', 'forbidden', 'rateLimit'].includes(error.issue)) throw error;
    // Host discovery can fail independently of the search endpoint.
  }
  return { apiHosts: COPYMANGA_API_HOSTS, webHosts: COPYMANGA_WEB_HOSTS };
}

async function copyMangaFetchJson(apiPath, { baseUrl = '', timeoutMs = 10000, searchSignal } = {}) {
  const { apiHosts } = await getLiveCopyHosts(searchSignal);
  const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
  const hosts = [...apiHosts];
  if (cleanBase && /^https?:\/\//i.test(cleanBase) && cleanBase.includes('copy') && !hosts.includes(cleanBase)) {
    hosts.push(cleanBase);
  }

  let lastErr = null;
  for (let i = 0; i < hosts.length; i++) {
    const host = hosts[i];
    try {
      const j = await fetchJson(`${host}${apiPath}`, getCopyMangaHeaders('0', !searchSignal && i > 0), timeoutMs, searchSignal);
      if (j?.code === 210 || j?.code === 429) {
        lastErr = new Error(j?.message || `CopyManga rate limit (${j.code})`);
        copyDeviceProfile = generateCopyDeviceProfile();
        continue;
      }
      return j;
    } catch (err) {
      lastErr = err;
      if (searchSignal) {
        searchSignal.throwIfAborted();
        if (!['network', 'timeout', 'unavailable'].includes(err.issue)) throw err;
      } else {
        copyDeviceProfile = generateCopyDeviceProfile();
      }
    }
  }
  throw lastErr || new Error('CopyManga API unavailable');
}

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const DEFAULT_COMIC_SOURCES = [
  {
    id: 'xmanhua',
    name: 'XManhua (全本热漫)',
    tag: '日漫 · 完整全集',
    baseURL: 'https://www.xmanhua.com',
    category: 'comic',
    mode: 'xmanhua',
    enabled: true,
    priority: 1,
  },
  {
    id: 'manhuaren',
    name: '漫画人 (高清直连)',
    tag: '日漫 · 国漫',
    baseURL: 'https://www.manhuaren.com',
    category: 'comic',
    mode: 'manhuaren',
    enabled: true,
    priority: 2,
  },
  {
    id: 'dm5',
    name: '动漫屋 DM5',
    tag: '老牌 · 热榜',
    baseURL: 'https://www.dm5.com',
    category: 'comic',
    mode: 'dm5',
    enabled: true,
    priority: 3,
  },
  {
    id: 'copymanga',
    name: '拷贝漫画 API',
    tag: '繁中 · 热门',
    baseURL: 'https://api.copy202601.com',
    category: 'comic',
    mode: 'copymanga',
    enabled: true,
    priority: 4,
  },
];

async function fetchText(url, headers = {}, timeoutMs = 10000, searchSignal) {
  const requestHeaders = { 'User-Agent': DEFAULT_UA, 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8', ...headers };
  if (!searchSignal && checkRequest.getStore()) searchSignal = AbortSignal.timeout(timeoutMs);
  if (searchSignal) return (await fetchSearch(url, {signal:searchSignal, headers:requestHeaders})).text;
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        headers: requestHeaders,
        redirect: 'follow',
        signal: ac.signal,
      });
      if ((resp.status === 429 || resp.status >= 502) && attempt === 0) {
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return await resp.text();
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

async function fetchJson(url, headers = {}, timeoutMs = 10000, searchSignal) {
  const txt = await fetchText(url, { Accept: 'application/json', ...headers }, timeoutMs, searchSignal);
  if (!searchSignal) return JSON.parse(txt);
  const json = parseSearchJson(txt);
  if (Number(json?.code) === 210) throw searchError('rateLimit');
  return json;
}

function resolveAbsUrl(raw, base) {
  if (!raw) return '';
  if (raw.startsWith('//')) return `https:${raw}`;
  try {
    return new URL(raw, base).toString();
  } catch {
    return raw;
  }
}

function extractBgStyleUrl(styleStr, base) {
  const m = String(styleStr || '').match(/url\(['"]?([^'")]+)['"]?\)/i);
  return m ? resolveAbsUrl(m[1], base) : '';
}

function wrapCover(url, referer, streamProxy) {
  if (!url || (checkRequest.getStore() && !publicLink(url))) return '';
  return streamProxy ? streamProxy.buildImageProxyUrl(url, referer) : url;
}

const searchSingleComicSource = managedLoad(readSearchResults);
async function readSearchResults(source, keyword, streamProxy, signal) {
  const kw = String(keyword || '').trim();
  return runSourceSearch(source, signal, 10000, async searchSignal => {
    if (!kw) return {items:[]};
    const load = (url, referer) => fetchText(url, { Referer:referer }, 10000, searchSignal);
    if (source.mode === 'xmanhua') {
      const base = source.baseURL.replace(/\/+$/, '');
      const html = await load(`${base}/search?title=${encodeURIComponent(kw)}`, `${base}/`);
      const doc = new JSDOM(html, { url: base }).window.document;
      const items = [];
      const seen = new Set();

      for (const a of doc.querySelectorAll('a[href]')) {
        if (items.length===24) break;
        if (!a.href || !/\/\d+xm\/?$/i.test(a.href) || seen.has(a.href)) continue;
        const candidate = a.closest('.mh-item, li, article') || a.closest('div');
        const card = candidate && ![...candidate.querySelectorAll('a[href]')]
          .some(other=>other.href!==a.href && /\/\d+xm\/?$/i.test(other.href)) ? candidate : a;
        const meta = comicCard(card,a);
        if (!meta.title) continue;
        seen.add(a.href);
        const img = card?.querySelector('img');
        const coverRaw = img?.getAttribute('data-src') || img?.src ||
          extractBgStyleUrl(card?.querySelector('.mh-cover')?.getAttribute('style'),base);
        const remarks = (card?.querySelector('.chapter, .mh-item-tip-detali, .zl')?.textContent || '')
          .replace(/\s+/g, ' ')
          .trim();
        items.push({
          ...meta,
          cover: wrapCover(resolveAbsUrl(coverRaw, base), `${base}/`, streamProxy),
          detailUrl: a.href,
          remarks:/^(?:原作|原著|作者|作[画畫])\s*[:：]/.test(remarks) ? meta.status || '' : remarks || meta.status || '',
          sourceId: source.id,
          sourceName: source.name,
          category: 'comic',
        });
      }
      return { items: items.slice(0, 24) };
    }

    if (source.mode === 'manhuaren' || source.mode === 'dm5') {
      const base = source.baseURL.replace(/\/+$/, '');
      const html = await load(`${base}/search?title=${encodeURIComponent(kw)}`, `${base}/`);
      const doc = new JSDOM(html, { url: base }).window.document;
      const items = [];
      const seen = new Set();

      const cards = doc.querySelectorAll('.mh-item, .book-list li, .banner_detail_form, li');
      for (const el of cards) {
        if (items.length===24) break;
        const a = el.querySelector('.title a, a[href*="/manhua-"]');
        if (!a || !a.href || !a.href.includes('/manhua-')) continue;
        if (/\/manhua-(list|rank|new|update|jp|hk|kr|finish|serial|tag)/i.test(a.href)) continue;
        if (seen.has(a.href)) continue;

        const card = a.closest('.mh-item, .banner_detail_form, li') || el;
        const meta = comicCard(card,a);
        if (!meta.title) continue;
        seen.add(a.href);

        const imgEl = card.querySelector('img');
        const coverRaw =
          imgEl?.getAttribute('data-src') ||
          imgEl?.getAttribute('src') ||
          extractBgStyleUrl(card.querySelector('.mh-cover, p.mh-cover')?.getAttribute('style'), base);
        const remarks = (
          card.querySelector('.book-list-info-bottom-right-font, .chapter, .tip, .zl')?.textContent || ''
        )
          .replace(/\s+/g, ' ')
          .trim();

        items.push({
          ...meta,
          cover: wrapCover(resolveAbsUrl(coverRaw, base), `${base}/`, streamProxy),
          detailUrl: a.href,
          remarks:/^(?:原作|原著|作者|作[画畫])\s*[:：]/.test(remarks) ? meta.status || '' : remarks || meta.status || '',
          sourceId: source.id,
          sourceName: source.name,
          category: 'comic',
        });
      }

      // Generic anchor fallback if search page uses plain a[href*="/manhua-"] cards
      if (items.length === 0) {
        for (const a of doc.querySelectorAll('a[href*="/manhua-"]')) {
          if (items.length===24) break;
          if (!a.href || seen.has(a.href)) continue;
          const imgEl = a.querySelector('img');
          const meta = comicCard(a,a);
          if (!meta.title || meta.title.length > 60) continue;
          seen.add(a.href);
          const coverRaw = imgEl?.getAttribute('data-src') || imgEl?.src || '';
          items.push({
            ...meta,
            cover: wrapCover(resolveAbsUrl(coverRaw, base), `${base}/`, streamProxy),
            detailUrl: a.href,
            remarks: '',
            sourceId: source.id,
            sourceName: source.name,
            category: 'comic',
          });
        }
      }
      return { items: items.slice(0, 24) };
    }

    if (source.mode === 'copymanga') {
      const j = await copyMangaFetchJson(
        `/api/v3/search/comic?format=json&limit=24&offset=0&q=${encodeURIComponent(kw)}`,
        { baseUrl: source.baseURL, searchSignal }
      );
      const list = j?.results?.list;
      if (!Array.isArray(list) || list.some(row => !row?.name || !row.path_word)) throw searchError('parse');
      return {
        items: list.map((row) => ({
          title: row.name,
          cover: wrapCover(row.cover || '', 'https://www.mangacopy.com/', streamProxy),
          detailUrl: row.path_word,
          ...apiMetadata(row),
          remarks: '',
          sourceId: source.id,
          sourceName: source.name,
          category: 'comic',
        })),
      };
    }

    if (source.mode === 'custom' && source.searchURL) {
      const url = source.searchURL.replace('@keyword', encodeURIComponent(kw));
      const html = await load(url, source.baseURL);
      const doc = new JSDOM(html, { url: source.baseURL }).window.document;
      const nodes = doc.querySelectorAll(source.searchList || '.item, li');
      const items = [];
      for (const node of nodes) {
        if (items.length===24) break;
        const titleEl = source.titleSelector ? node.querySelector(source.titleSelector) : node.querySelector('a');
        const urlEl = source.urlSelector ? node.querySelector(source.urlSelector) : node.querySelector('a');
        const coverEl = source.coverSelector ? node.querySelector(source.coverSelector) : node.querySelector('img');
        const meta = comicCard(node,urlEl,{titleNode:titleEl,
          authorNode:source.authorSelector ? node.querySelector(source.authorSelector) : null});
        const href = urlEl?.href || '';
        if (!meta.title || !href || !titleEl) continue;
        items.push({
          ...meta,
          cover: wrapCover(resolveAbsUrl(coverEl?.getAttribute('data-src') || coverEl?.src || '', source.baseURL), source.baseURL, streamProxy),
          detailUrl: resolveAbsUrl(href, source.baseURL),
          remarks: '',
          sourceId: source.id,
          sourceName: source.name,
          category: source.category || 'comic',
        });
      }
      if (nodes.length && !items.length && source.searchList) throw searchError('parse');
      return { items: items.slice(0, 24) };
    }

    throw searchError('parse');
  });
}

async function searchComicsAll(sources, keyword, { streamProxy, signal } = {}) {
  const list = (sources || DEFAULT_COMIC_SOURCES).filter(
    (s) => s.enabled !== false && s.category !== 'nsfw'
  );
  return Promise.all(list.map((s) => searchSingleComicSource(s, keyword, streamProxy, signal)));
}

const comicShelves = new WeakMap();
function validComic(item) {
  return typeof item?.title === 'string' && item.title.trim() && typeof item.remarks === 'string' &&
    item.cover === discoveryCover(item.cover) && typeof item.detailUrl === 'string' &&
    (item.sourceId === 'xmanhua' && /^https?:\/\/(?:www\.)?xmanhua\.com\/\d+xm\/?$/i.test(item.detailUrl) ||
     item.sourceId === 'manhuaren' && /^https:\/\/www\.manhuaren\.com\/[\w-]+\/$/.test(item.detailUrl));
}

function getComicDiscoveryCache(store = {}) {
  if (!comicShelves.has(store)) comicShelves.set(store, createDiscoveryStore(store.dataDir, {
    folder:'comic-discovery-v1', key:'comic-home',
    valid:data => Array.isArray(data?.items) && data.items.length > 0 && data.items.length <= 18 && data.items.every(validComic),
  }));
  return comicShelves.get(store);
}

async function fetchComicShelf() {
  const sfwList = [];

  await Promise.all([
    (async () => {
      try {
        const html = await fetchText('https://www.xmanhua.com/manga-list/', {
          Referer: 'https://www.xmanhua.com/',
        });
        const doc = new JSDOM(html, { url: 'https://www.xmanhua.com/manga-list/' }).window.document;
        for (const el of doc.querySelectorAll('.mh-item')) {
          const a = el.querySelector('.title a') || el.querySelector('a[href]');
          const href = a?.href || '';
          if (!href || !/\/\d+xm\/?$/i.test(href)) continue;
          const title = (a?.getAttribute('title') || el.querySelector('.title')?.textContent || a?.textContent || '').replace(/\s+/g, ' ').trim();
          if (!title) continue;
          const img = el.querySelector('img');
          const coverRaw = img?.getAttribute('data-src') || img?.src || '';
          const rem = (el.querySelector('.chapter')?.textContent || '全本热漫').replace(/\s+/g, ' ').trim();
          sfwList.push({
            title,
            cover: discoveryCover(resolveAbsUrl(coverRaw, 'https://www.xmanhua.com/')),
            detailUrl: href,
            remarks: rem,
            sourceId: 'xmanhua',
          });
        }
      } catch {
        // ignore
      }
    })(),
    (async () => {
      try {
        const html = await fetchText('https://www.dm5.com/manhua-rank/', { Referer: 'https://www.dm5.com/' });
        const doc = new JSDOM(html, { url: 'https://www.dm5.com/' }).window.document;
        for (const el of doc.querySelectorAll('.mh-item')) {
          const a = el.querySelector('.title a');
          if (!a?.href) continue;
          const coverRaw = extractBgStyleUrl(el.querySelector('.mh-cover')?.getAttribute('style'), 'https://www.dm5.com/');
          const slug = new URL(a.href).pathname.split('/').filter(Boolean).pop();
          if (!slug) continue;
          sfwList.push({
            title: a.textContent.trim(),
            cover: discoveryCover(coverRaw),
            detailUrl: `https://www.manhuaren.com/${slug}/`,
            remarks: (el.querySelector('.chapter')?.textContent || '热门榜单').trim(),
            sourceId: 'manhuaren',
          });
        }
      } catch {
        // ignore
      }
    })(),
  ]);

  const seenDisc = new Set();
  const deduped = [];
  for (const it of sfwList) {
    if (!validComic(it)) continue;
    const k = String(it.title || '').replace(/\s+/g, '').toLowerCase();
    if (!k || seenDisc.has(k)) continue;
    seenDisc.add(k);
    deduped.push(it);
  }

  return {
    items: deduped.slice(0, 18),
  };
}

function comicShelf(list, streamProxy) {
  if (!list) return null;
  return {
    stale: list.stale === true || list.cacheState === 'stale',
    items:list.items.map(({title, detailUrl, cover, remarks, sourceId}) => ({
      title, detailUrl, remarks, sourceId, category:'comic',
      sourceName: DEFAULT_COMIC_SOURCES.find(source => source.id === sourceId).name,
      cover:wrapCover(cover, sourceId === 'xmanhua' ? 'https://www.xmanhua.com/' : 'https://www.dm5.com/', streamProxy),
    })),
  };
}

async function peekComicDiscover(streamProxy, cache) {
  return comicShelf(await cache.peekDiscovery(), streamProxy);
}

async function fetchComicDiscover({ streamProxy, cache, refresh = false } = {}) {
  try {
    return comicShelf(cache ? await cache.discovery(fetchComicShelf, refresh) : await fetchComicShelf(), streamProxy);
  } catch {
    return {items:[]};
  }
}

async function fetchComicDetails(source, comicItem, streamProxy) {
  const mode = source.mode || source.id;
  if (mode === 'xmanhua') {
    const base = source.baseURL.replace(/\/+$/, '');
    const targetUrl = comicItem.detailUrl.startsWith('http')
      ? comicItem.detailUrl
      : `${base}/${comicItem.detailUrl.replace(/^\/+/, '')}`;
    const html = await fetchText(targetUrl, { Referer: `${base}/` });
    const doc = new JSDOM(html, { url: targetUrl }).window.document;

    const coverRaw = doc.querySelector('.detail-info-cover, .cover img')?.src || '';
    const desc = (doc.querySelector('.detail-info-content, .content')?.textContent || '').trim();
    const chapters = [];
    const seen = new Set();
    let listNodes = Array.from(doc.querySelectorAll('#chapterlistload a.detail-list-form-item, .detail-list-form-item'));
    if (listNodes.length === 0) {
      listNodes = Array.from(doc.querySelectorAll('#chapterlistload a'));
    }
    for (const a of listNodes) {
      if (!a.href || !/\/m\d+\/?$/i.test(a.href) || seen.has(a.href)) continue;
      const name = (a.textContent || '').replace(/\s+/g, ' ').trim();
      if (!name || /^(開始閱讀|开始阅读|繼續閱讀|继续阅读)$/i.test(name)) continue;
      seen.add(a.href);
      chapters.push({
        name: name || `第${chapters.length + 1}话`,
        url: a.href,
      });
    }
    return {
      title: comicItem.title,
      cover: coverRaw ? wrapCover(resolveAbsUrl(coverRaw, targetUrl), targetUrl, streamProxy) : comicItem.cover,
      description: desc,
      chapters: chapters.reverse(),
    };
  }

  if (mode === 'manhuaren' || mode === 'dm5') {
    const base = source.baseURL.replace(/\/+$/, '');
    const targetUrl = comicItem.detailUrl.startsWith('http')
      ? comicItem.detailUrl
      : `${base}/${comicItem.detailUrl.replace(/^\/+/, '')}`;
    const html = await fetchText(targetUrl, { Referer: `${base}/` });
    const doc = new JSDOM(html, { url: targetUrl }).window.document;

    const coverRaw = doc.querySelector('.banner_detail_form .cover img, .cover img')?.src || '';
    const desc = (doc.querySelector('.banner_detail_form .content, .info .content')?.textContent || '').trim();
    const chapters = [];
    const seen = new Set();
    for (const a of doc.querySelectorAll('#chapterlistload a, .detail-list-select a, a[href*="/m"]')) {
      if (!a.href || !/\/m\d+\/?$/i.test(a.href) || seen.has(a.href)) continue;
      seen.add(a.href);
      chapters.push({
        name: (a.textContent || `第${chapters.length + 1}话`).replace(/\s+/g, ' ').trim(),
        url: a.href,
      });
    }

    return {
      title: comicItem.title,
      cover: coverRaw ? wrapCover(resolveAbsUrl(coverRaw, targetUrl), targetUrl, streamProxy) : comicItem.cover,
      description: desc,
      chapters: chapters.reverse(),
    };
  }

  if (mode === 'copymanga') {
    const pathWord = comicItem.detailUrl;
    let chapters = [];
    let apiCover = comicItem.cover;
    let apiDesc = comicItem.remarks || '';
    try {
      let groupEntries = [{ pathWord: 'default', name: '默认' }];
      try {
        const info = await copyMangaFetchJson(
          `/api/v3/comic2/${encodeURIComponent(pathWord)}?in_mainland=true&platform=3`,
          { baseUrl: source.baseURL }
        );
        const comicData = info?.results?.comic;
        if (comicData?.cover) {
          apiCover = wrapCover(comicData.cover, 'https://www.mangacopy.com/', streamProxy);
        }
        if (comicData?.brief) {
          apiDesc = comicData.brief;
        }
        const rawGroups = info?.results?.groups;
        if (rawGroups && typeof rawGroups === 'object' && Object.keys(rawGroups).length > 0) {
          groupEntries = Object.values(rawGroups)
            .filter((g) => g?.path_word)
            .map((g) => ({ pathWord: g.path_word, name: g.name || g.path_word }));
        }
      } catch {
        // continue with default group
      }

      const multiGroup = groupEntries.length > 1;
      for (const grp of groupEntries) {
        let offset = 0;
        let total = Infinity;
        let guard = 0;
        while (offset < total && guard < 20) {
          guard += 1;
          const j = await copyMangaFetchJson(
            `/api/v3/comic/${encodeURIComponent(pathWord)}/group/${encodeURIComponent(grp.pathWord)}/chapters?limit=100&offset=${offset}&in_mainland=true`,
            { baseUrl: source.baseURL }
          );
          const list = j?.results?.list || [];
          const reportedTotal = Number(j?.results?.total);
          if (Number.isFinite(reportedTotal) && reportedTotal >= 0) total = reportedTotal;
          if (list.length === 0) break;
          for (const ch of list) {
            const baseName = ch.name || `第${(ch.index ?? chapters.length) + 1}话`;
            chapters.push({
              name: multiGroup && grp.pathWord !== 'default' ? `[${grp.name}] ${baseName}` : baseName,
              url: `${pathWord}::${ch.uuid}`,
            });
          }
          offset += list.length;
          if (list.length < 100) break;
        }
      }
    } catch {
      // ignore API limit and try web comicdetail decryption
    }

    if (chapters.length === 0) {
      try {
        const webHtml = await fetchText(`https://www.mangacopy.com/comic/${encodeURIComponent(pathWord)}`, {
          Referer: 'https://www.mangacopy.com/',
        });
        const ccz = webHtml.match(/var\s+(?:ccz|cct|dio)\s*=\s*['"]([^'"]{16})['"]/)?.[1] || '0p0zzpvv.nmn.oop';
        const dnt = webHtml.match(/id=["']dnt["'][^>]*value=["']([^"']+)["']/i)?.[1] || '9';
        const cj = await fetchJson(
          `https://www.mangacopy.com/comicdetail/${encodeURIComponent(pathWord)}/chapters`,
          {
            Referer: `https://www.mangacopy.com/comic/${encodeURIComponent(pathWord)}`,
            Origin: 'https://www.mangacopy.com',
            dnts: dnt,
          }
        );
        const decoded = typeof cj?.results === 'string' ? decryptCopyMangaPayload(cj.results, ccz) : null;
        const groups = Object.values(decoded?.groups || {});
        const rawList = groups.flatMap((g) => g?.chapters || []);
        chapters = rawList.map((ch, idx) => ({
          name: ch.name || `第${idx + 1}话`,
          url: `${pathWord}::${ch.id || ch.uuid}`,
        }));
      } catch {
        // fallback below
      }
    }

    // Cross-site matches are checked against enabled results by the reader.
    return {
      title: comicItem.title,
      cover: apiCover,
      description: apiDesc,
      chapters,
      errorReason: chapters.length ? '' : '目录暂不可用',
    };
  }

  if (mode === 'custom') {
    const html = await fetchText(comicItem.detailUrl, { Referer: source.baseURL });
    const doc = new JSDOM(html, { url: comicItem.detailUrl }).window.document;
    const chapters = [];
    for (const a of doc.querySelectorAll(source.chapterSelector || 'a[href]')) {
      if (!a.href) continue;
      chapters.push({ name: (a.textContent || '').trim() || '章节', url: resolveAbsUrl(a.href, comicItem.detailUrl) });
    }
    return { title: comicItem.title, cover: comicItem.cover, description: '', chapters };
  }

  return { title: comicItem.title, cover: comicItem.cover, description: '', chapters: [] };
}

async function fetchComicPages(source, chapter, streamProxy) {
  const mode = source.mode || source.id;
  if (mode === 'xmanhua') {
    const html = await fetchText(chapter.url, { Referer: 'https://www.xmanhua.com/' });
    const cid = html.match(/XMANHUA_CID\s*=\s*(\d+)/)?.[1];
    const mid = html.match(/XMANHUA_MID\s*=\s*(\d+)/)?.[1] || '0';
    const sign = html.match(/XMANHUA_VIEWSIGN\s*=\s*"([^"]+)"/)?.[1] || '';
    const dt = html.match(/XMANHUA_VIEWSIGN_DT\s*=\s*"([^"]+)"/)?.[1] || '';
    const count = Number(html.match(/XMANHUA_IMAGE_COUNT\s*=\s*['"]?(\d+)/)?.[1] || 0);
    if (!cid || !Number.isSafeInteger(count) || count < 1) {
      return { ok: false, pages: [], rawUrls: [], errorReason: '未能确认本话页数，请重试或切换漫源' };
    }

    const urls = [];
    const seen = new Set();
    // The request budget limits work, never the number of pages we expect.
    for (let request = 0; urls.length < count && request < 150; request++) {
      const page = urls.length + 1;
      const ashxUrl = `https://www.xmanhua.com/m${cid}/chapterimage.ashx?cid=${cid}&page=${page}&key=&_cid=${cid}&_mid=${mid}&_dt=${encodeURIComponent(dt)}&_sign=${encodeURIComponent(sign)}`;
      let batch;
      try {
        const packed = (await fetchText(ashxUrl, { Referer: chapter.url })).trim();
        batch = batchUrls(packed);
      } catch {
        break;
      }
      if (!Array.isArray(batch)) break;
      for (const item of batch) {
        if (typeof item !== 'string') continue;
        const url = item.trim();
        if (!url || seen.has(url)) continue;
        seen.add(url);
        urls.push(url);
        if (urls.length === count) break;
      }
      if (urls.length < page) break;
    }
    if (urls.length !== count) {
      // Never pass a partial list to the reader, prefetch cache or CBZ writer.
      return {
        ok: false, pages: [], rawUrls: [], expectedPages: count,
        errorReason: `本话图片不完整，已解析 ${urls.length} / ${count} 页，请重试或切换漫源`,
      };
    }

    return {
      ok: true,
      expectedPages: count,
      referer: chapter.url,
      rawUrls: urls,
      pages: urls.map((u, idx) => ({
        index: idx,
        rawUrl: u,
        url: wrapCover(u, chapter.url, streamProxy),
      })),
    };
  }

  if (mode === 'manhuaren' || mode === 'dm5') {
    let targetUrl = chapter.url;
    if (mode === 'dm5' && targetUrl.includes('dm5.com')) {
      // Manhuaren shares identical chapter IDs with DM5 and exposes full page list inline
      targetUrl = targetUrl.replace(/https?:\/\/(?:www\.)?dm5\.com/i, 'https://www.manhuaren.com');
    }
    const html = await fetchText(targetUrl, { Referer: 'https://www.manhuaren.com/' });
    const urls = inlineUrls(html);
    return {
      ok: urls.length > 0,
      referer: targetUrl,
      rawUrls: urls,
      pages: urls.map((u, idx) => ({
        index: idx,
        rawUrl: u,
        url: wrapCover(u, targetUrl, streamProxy),
      })),
    };
  }

  if (mode === 'copymanga') {
    if (!chapter?.url) return { ok: false, pages: [], rawUrls: [] };
    const [pathWord, uuid] = String(chapter.url).split('::');
    let urls = [];

    // 1. Web chapter page AES decryption (immune to /chapter2/ 210 rate limit)
    const { webHosts } = await getLiveCopyHosts();
    for (const webHost of webHosts) {
      try {
        const html = await fetchText(
          `${webHost}/comic/${encodeURIComponent(pathWord)}/chapter/${encodeURIComponent(uuid)}`,
          { Referer: `${webHost}/comic/${encodeURIComponent(pathWord)}` }
        );
        const ck = html.match(/var\s+contentKey\s*=\s*['"]([^'"]+)['"]/)?.[1];
        const cct = html.match(/var\s+(?:ccz|cct|dio)\s*=\s*['"]([^'"]{16})['"]/)?.[1] || '0p0zzpvv.nmn.oop';
        if (ck) {
          const decoded = decryptCopyMangaPayload(ck, cct);
          if (Array.isArray(decoded) && decoded.length > 0) {
            urls = decoded.map((item) => item?.url).filter(Boolean);
            if (urls.length > 0) break;
          }
        }
      } catch {
        // try next web mirror
      }
    }

    // 2. Fallback to signed v3 chapter2 API
    if (urls.length === 0) {
      const j = await copyMangaFetchJson(
        `/api/v3/comic/${encodeURIComponent(pathWord)}/chapter2/${encodeURIComponent(uuid)}?in_mainland=true&platform=3`,
        { baseUrl: source.baseURL }
      );
      const contents = j?.results?.chapter?.contents || [];
      const words = j?.results?.chapter?.words || [];
      const ordered = words.length === contents.length
        ? words.map((w, i) => ({ w, item: contents[i] })).sort((a, b) => a.w - b.w).map((x) => x.item)
        : contents;
      urls = ordered.map((c) => c.url).filter(Boolean);
    }

    return {
      ok: urls.length > 0,
      referer: 'https://www.mangacopy.com/',
      rawUrls: urls,
      pages: urls.map((u, idx) => ({
        index: idx,
        rawUrl: u,
        url: wrapCover(u, 'https://www.mangacopy.com/', streamProxy),
      })),
    };
  }

  if (mode === 'custom') {
    const html = await fetchText(chapter.url, { Referer: source.referer || source.baseURL });
    const doc = new JSDOM(html, { url: chapter.url }).window.document;
    const urls = Array.from(doc.querySelectorAll(source.imageSelector || 'img'))
      .map((img) => resolveAbsUrl(img.getAttribute('data-src') || img.src || '', chapter.url))
      .filter(u=>source._subscribed ? publicLink(u) : !!u);
    return {
      ok: urls.length > 0,
      referer: chapter.url,
      rawUrls: urls,
      pages: urls.map((u, idx) => ({
        index: idx,
        rawUrl: u,
        url: wrapCover(u, chapter.url, streamProxy),
      })),
    };
  }

  return { ok: false, pages: [], rawUrls: [] };
}

module.exports = {
  comicHostCache,
  DEFAULT_COMIC_SOURCES,
  searchComicsAll,
  fetchComicDiscover,
  getComicDiscoveryCache,
  peekComicDiscover,
  fetchComicDetails: managedLoad(fetchComicDetails),
  fetchComicPages: managedLoad(fetchComicPages),
};
