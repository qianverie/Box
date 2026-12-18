const zlib = require('zlib');
const { createHash } = require('node:crypto');
const { checkRequest, managedLoad, publicLink } = require('./subscriptionTransport.cjs');
const { discoveryCover } = require('./novelCache.cjs');
const { JSDOM } = require('jsdom');
const { searchError, fetchSearch, runSourceSearch, failure } = require('./searchFailure.cjs');
let iconv = null;
try {
  iconv = require('iconv-lite');
} catch {
  iconv = null;
}

function encodeGbkPercent(str = '') {
  const s = String(str || '');
  if (!iconv) return encodeURIComponent(s);
  try {
    const buf = iconv.encode(s, 'gbk');
    return Array.from(buf)
      .map((b) => `%${b.toString(16).toUpperCase().padStart(2, '0')}`)
      .join('');
  } catch {
    return encodeURIComponent(s);
  }
}

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const NSFW_BLOCKED_RE = /(萝莉|幼女|童|小学生|初中生|高中生|未成年|loli|shota|underage|child)/i;

function isSafeNovel(category, title = '', intro = '') {
  if (category !== 'nsfw') return true;
  return !NSFW_BLOCKED_RE.test(`${title} ${intro}`);
}

const DEFAULT_NOVEL_SOURCES = [
  {
    id: 'quanben',
    name: '全本小说网',
    tag: '网文 · 纯净直连',
    baseURL: 'https://www.quanben.io',
    category: 'novel',
    mode: 'quanben',
    enabled: true,
    priority: 1,
  },
  {
    id: 'biqugetv',
    name: '笔趣阁精选',
    tag: '热门 · 全本',
    baseURL: 'https://www.biquge.tv',
    category: 'novel',
    mode: 'biquge-gbk',
    enabled: true,
    priority: 2,
  },
  {
    id: 'linovelib',
    name: '哔哩轻小说',
    tag: '轻小说 · 日轻',
    baseURL: 'https://www.linovelib.com',
    category: 'novel',
    mode: 'linovelib',
    enabled: true,
    priority: 3,
  },
];

async function fetchHtml(url, { charset = 'utf-8', headers = {}, timeoutMs = 10000, searchSignal } = {}) {
  const requestHeaders = { 'User-Agent': DEFAULT_UA, 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8', ...headers };
  if (!searchSignal && checkRequest.getStore()) searchSignal = AbortSignal.timeout(timeoutMs);
  if (searchSignal) return (await fetchSearch(url, {signal:searchSignal, charset, headers:requestHeaders})).text;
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
      const ab = await resp.arrayBuffer();
      const decoder = new TextDecoder(charset);
      return decoder.decode(ab);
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

function resolveUrl(raw, base) {
  if (!raw) return '';
  try {
    return new URL(raw, base).toString();
  } catch {
    return raw;
  }
}

function sanitizeChapterText(rawText = '', extraRegexes = []) {
  let txt = String(rawText || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\r/g, '')
    .replace(/请记住本站域名[:：]?[^\n]*/g, '')
    .replace(/天才一秒记住[^\n]*/g, '')
    .replace(/手机用户请浏览[^\n]*/g, '')
    .replace(/最新章节请访问[^\n]*/g, '')
    .replace(/本章未完[^\n]*/g, '')
    .replace(/https?:\/\/[^\s\u4e00-\u9fa5]+/gi, '');

  for (const pat of extraRegexes) {
    try {
      const re = new RegExp(pat, 'gi');
      txt = txt.replace(re, '');
    } catch {
      // ignore bad rule regex
    }
  }

  return txt
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n\n');
}

// Lightweight Legado BookSource rule evaluator
function evalLegadoRule(rootEl, ruleStr, baseUrl = '') {
  if (!ruleStr || !rootEl) return '';
  const [rawChain, regexPart] = String(ruleStr).split('##');
  const segments = rawChain.split('@');
  let cur = [rootEl];

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i].trim();
    if (!seg) continue;

    if (i === segments.length - 1 && ['text', 'html', 'href', 'src', 'ownText'].includes(seg)) {
      const el = cur[0];
      if (!el) return '';
      let val = '';
      if (seg === 'text' || seg === 'ownText') val = el.textContent || '';
      else if (seg === 'html') val = el.innerHTML || '';
      else if (seg === 'href') val = resolveUrl(el.getAttribute('href') || '', baseUrl);
      else if (seg === 'src') val = resolveUrl(el.getAttribute('src') || el.getAttribute('data-src') || '', baseUrl);
      if (regexPart) {
        try {
          val = val.replace(new RegExp(regexPart, 'gi'), '');
        } catch {}
      }
      return val.trim();
    }

    // Legado shortcuts: class.x.0 / id.x / tag.a.0 or standard CSS selector
    let css = seg;
    let pickIdx = null;
    if (/^(class|tag|id)\./i.test(seg)) {
      const parts = seg.split('.');
      const kind = parts[0].toLowerCase();
      const name = parts[1];
      if (parts[2] !== undefined && /^\d+$/.test(parts[2])) pickIdx = Number(parts[2]);
      css = kind === 'class' ? `.${name}` : kind === 'id' ? `#${name}` : name;
    }

    const next = [];
    for (const node of cur) {
      const matched = Array.from(node.querySelectorAll(css));
      if (pickIdx !== null) {
        if (matched[pickIdx]) next.push(matched[pickIdx]);
      } else {
        next.push(...matched);
      }
    }
    cur = next;
    if (cur.length === 0) return '';
  }

  return (cur[0]?.textContent || '').trim();
}

function evalLegadoList(doc, ruleStr) {
  if (!ruleStr) return [];
  let css = ruleStr.trim();
  if (/^(class|tag|id)\./i.test(css)) {
    const parts = css.split('.');
    const kind = parts[0].toLowerCase();
    const name = parts[1];
    css = kind === 'class' ? `.${name}` : kind === 'id' ? `#${name}` : name;
  }
  return Array.from(doc.querySelectorAll(css));
}

const compact = value => typeof value==='string' ? value.replace(/\s+/g,' ').trim() : '';
const statusText = /^(?:已?完[结結]|[连連][载載]中?|已?完本|全本|暂停更新|停更)$/;
const scoreText = /^(?:[评評]分\s*[:：]?\s*)?(10(?:\.0+)?|\d(?:\.\d+)?)\s*分?$/;
const badges = '.score, .rating, [itemprop="ratingValue"], .status, .state, .book-status';
const fieldText = el => compact(el?.getAttribute?.('content') || el?.textContent);

// Exclude a separate badge without folding numbers out of the book name.
// Clone only when necessary, so configured URLs and other fields still read
// the unmodified search result.
function withoutBadges(node) {
  if (!node?.childElementCount || !node.querySelector(badges)) return node;
  const copy = node.cloneNode(true);
  for (const el of copy.querySelectorAll(badges)) {
    const value = fieldText(el);
    // Retain the element's position for imported nth-child selectors.
    if (scoreText.test(value) || statusText.test(value)) el.textContent = '';
  }
  return copy;
}

function searchTitle(anchor) {
  const name = anchor?.querySelector('[itemprop="name"]') || anchor;
  const visible = fieldText(withoutBadges(name));
  const hint = compact(anchor?.getAttribute('title'));
  return (hint && /(?:\.\.\.|…)$/.test(visible) ? hint : visible) || hint ||
    compact(anchor?.querySelector('img')?.getAttribute('alt'));
}

function novelCard(link,pattern) {
  const card = link.closest('.list2, [itemtype$="/Book"], .book-item, .book-li, .bookbox, .rank-item, article, li, tr') ||
    link.closest('div');
  if (!card) return link;
  // A rank list may contain bare links without a card around each title.
  for (const other of card.querySelectorAll('a[href]')) {
    if (other.href!==link.href && pattern.test(other.href)) return link;
  }
  return card;
}

function novelMetadata(card,byline='',summary='') {
  const introSelector = '.intro, .description, .summary, .desc, .book-intro, .book-desc, [itemprop="description"], #intro';
  const bibliography = el => !el.closest(introSelector+', .title, h1, h2, h3, [itemprop="name"]');
  const read = selector => fieldText([...card.querySelectorAll(selector)].find(bibliography));
  const author = compact(byline) || read('[itemprop="author"], [rel="author"], .author, .book-author, .book-info-author');
  const labels = {};
  const lines = [author, ...[...card.querySelectorAll('p, dd, .btm, .byline, .book-meta, span, .original-author, .illustrator')]
    .filter(bibliography).map(fieldText)];
  for (const value of lines) {
    if (!value || value.length>300) continue;
    const fields = [...value.matchAll(/(作\s*者|著者|原作|原著|插[画畫]|作[画畫]|[绘繪]者|别名|別名|又名|版本|状态|狀態|分类|類型|类型|更新|更新时间|最新章节|字数|简介)\s*[:：]/g)];
    if (fields[0]?.index!==0) continue;
    fields.forEach(([label,key],i)=>{
      const name = compact(value.slice(fields[i].index+label.length,fields[i+1]?.index)).replace(/[，、|,；;·\s]+$/,'');
      if (name) labels[key.replace(/\s/gu,'')] ||= name;
    });
  }
  const originalAuthor = labels.原作 || labels.原著 || read('.original-author');
  const artist = labels.插画 || labels.插畫 || labels.作画 || labels.作畫 || labels.绘者 || labels.繪者 ||
    read('.illustrator, [itemprop="illustrator"]');
  const direct = (author && !/[：:]/.test(author)) ? author : labels.作者 || labels.著者;
  const validName = value => value && value.length<=120 && !statusText.test(value) &&
    !/^(?:第?\d+[章卷回]|\d[\d./-]*$|\d+字|未知作者|暂无|[-—]+)|https?:\/\//i.test(value);
  const meta = {author:validName(direct) ? direct : ''};
  if (validName(originalAuthor)) meta.originalAuthor = originalAuthor;
  if (validName(artist)) meta.artist = artist;
  if (!meta.author && meta.originalAuthor && meta.artist) meta.author = [...new Set([originalAuthor,artist])].join(' · ');
  const edition = labels.版本 || read('.edition-label, [itemprop="bookEdition"]').replace(/^版本\s*[:：]\s*/,'');
  if (edition && edition.length<=40 && !/[：:]/.test(edition)) meta.editionLabel = edition;
  const alias = labels.别名 || labels.別名 || labels.又名 || read('.alias, .aliases, [itemprop="alternateName"]');
  if (alias) meta.aliases = [...new Set(alias.split(/[,，、;；|]|\s+\/\s+/).map(compact)
    .filter(value=>value && value.length<=180 && !/https?:\/\//.test(value)))].slice(0,12);
  const status = labels.状态 || labels.狀態 || fieldText(card.querySelector('.status, .state, .book-status'));
  if (statusText.test(status)) meta.status = status;
  const score = fieldText(card.querySelector('.score, .rating, [itemprop="ratingValue"]')).match(scoreText);
  if (score) meta.score = Number(score[1]);
  let block = summary && /<[^>]+>/.test(summary) ? JSDOM.fragment(summary) : !summary && card.querySelector(introSelector);
  if (block && block.querySelector('script, style, noscript')) {
    block=block.cloneNode(true);
    block.querySelectorAll('script, style, noscript').forEach(el=>el.remove());
  }
  const intro = block ? fieldText(block) : compact(summary);
  if (intro) meta.intro = intro.replace(/^简介\s*[:：]\s*/,'').slice(0,600);
  return meta;
}

const searchSingleNovelSource = managedLoad(readSearchResults);
async function readSearchResults(source, keyword, streamProxy, signal) {
  const kw = String(keyword || '').trim();
  return runSourceSearch(source, signal, 10000, async searchSignal => {
    if (!kw) return {items:[]};
    const load = (url, options) => fetchHtml(url, { searchSignal, headers:{ Referer:`${source.baseURL}/` }, ...options });
    if (source.mode === 'quanben') {
      const html = await load(`${source.baseURL}/index.php?c=book&a=search&keywords=${encodeURIComponent(kw)}`);
      const doc = new JSDOM(html, { url: source.baseURL }).window.document;
      const items = [];
      const seen = new Set();
      for (const a of doc.querySelectorAll('a[href*="/n/"]')) {
        if (items.length===24) break;
        if (!a.href || seen.has(a.href)) continue;
        const m = a.href.match(/\/n\/([^/]+)\/?$/);
        if (!m) continue;
        const card = novelCard(a,/\/n\/[^/]+\/?$/);
        const heading = [...card.querySelectorAll('h2 a[href], h3 a[href], .title a[href], a[itemprop="url"]')]
          .find(link=>link.href===a.href);
        const title = searchTitle(heading || a);
        if (!title) continue;
        seen.add(a.href);
        const image = card.querySelector('img');
        const img = image?.getAttribute('data-src') || image?.getAttribute('data-original') || image?.src || '';
        const meta = novelMetadata(card);
        items.push({
          title,
          ...meta,
          cover: img && streamProxy ? streamProxy.buildImageProxyUrl(resolveUrl(img, source.baseURL), source.baseURL) : resolveUrl(img,source.baseURL),
          detailUrl: a.href,
          remarks: meta.status || meta.author || '全本小说网',
          sourceId: source.id,
          sourceName: source.name,
          category: 'novel',
        });
      }
      return { items: items.slice(0, 24) };
    }

    if (source.mode === 'biquge-gbk') {
      const html = await load(
        `${source.baseURL}/modules/article/search.php?searchkey=${encodeGbkPercent(kw)}`,
        { charset: 'gbk' }
      );
      const doc = new JSDOM(html, { url: source.baseURL }).window.document;
      const items = [];
      for (const tr of doc.querySelectorAll('table tr, .grid tr, .item')) {
        if (items.length===24) break;
        const a = tr.querySelector('td a, dl dt a, a[href]');
        if (!a?.href) continue;
        const href = a.href;
        if (/\/(\d+)\.html$/i.test(href) && !tr.matches('#nr')) continue;
        const title = searchTitle(a);
        if (!title) continue;
        const tds = tr.querySelectorAll('td');
        const headers = [...(tr.closest('table')?.rows[0]?.cells || [])].map(cell=>fieldText(cell).replace(/\s/g,''));
        const column = headers.findIndex(label=>/^(?:作者|作家|著者)$/.test(label));
        const fallback = !headers.some(label=>/书名|小说名|章节|作者|字数/.test(label)) && tds[0]?.contains(a);
        const authorCell = column >= 0 ? tds[column] : fallback ? tds[2] : null;
        const meta = novelMetadata(tr,fieldText(authorCell));
        const status = [...tds].map(fieldText).find(label=>statusText.test(label));
        if (status) meta.status = status;
        items.push({
          title,
          ...meta,
          cover: '',
          detailUrl: href,
          remarks: meta.status || meta.author || '笔趣阁',
          sourceId: source.id,
          sourceName: source.name,
          category: 'novel',
        });
      }
      // Jieqi CMS redirects straight to book page on exact single hit
      if (items.length === 0 && doc.querySelector('#list dd a')) {
        const bookTitle = searchTitle(doc.querySelector('#info h1, h1')) ||
          fieldText(doc.querySelector('meta[property="og:novel:book_name"]'));
        const meta = novelMetadata(doc.querySelector('#info') || doc,
          fieldText(doc.querySelector('meta[property="og:novel:author"]')),fieldText(doc.querySelector('#intro')));
        const canonical = doc.querySelector('meta[property="og:url"]')?.getAttribute('content') || doc.URL;
        if (bookTitle && canonical && /^https?:\/\//i.test(canonical)) {
          items.push({
            title: bookTitle,
            ...meta,
            cover: '',
            detailUrl: canonical,
            remarks: meta.status || meta.author || '笔趣阁',
            sourceId: source.id,
            sourceName: source.name,
            category: 'novel',
          });
        }
      }
      return { items: items.slice(0, 24) };
    }

    if (source.mode === 'linovelib') {
      // Search endpoint /S6/ enforces visual CAPTCHA, so index public home + popular rank lists without bypassing CAPTCHA
      const pages = await Promise.allSettled([
        load(`${source.baseURL}/`),
        load(`${source.baseURL}/top/monthvisit/1.html`),
        load(`${source.baseURL}/top/allvisit/1.html`),
      ]);
      // A single slow catalogue must not discard lists already loaded. The
      // outer request still handles cancellation when the user changes query.
      const items = [];
      const seen = new Map();
      const kwLower = kw.toLowerCase();
      for (const pageRes of pages) {
        if (pageRes.status !== 'fulfilled' || !pageRes.value) continue;
        const doc = new JSDOM(pageRes.value, { url: source.baseURL }).window.document;
        for (const el of doc.querySelectorAll('a[href*="/novel/"]')) {
          if (!el.href || !/\/novel\/\d+\.html$/i.test(el.href)) continue;
          const prior = seen.get(el.href);
          if (!prior && items.length===20) continue;
          const title = compact(el.getAttribute('title')) || searchTitle(el);
          if (!prior && (!title || !title.toLowerCase().includes(kwLower))) continue;
          const card = novelCard(el,/\/novel\/\d+\.html$/i);
          const meta = novelMetadata(card);
          const image = el.querySelector('img') || card.querySelector('img');
          const img = image?.getAttribute('data-original') || image?.getAttribute('data-src') || image?.src || '';
          const cover = img && streamProxy ? streamProxy.buildImageProxyUrl(resolveUrl(img, source.baseURL), source.baseURL) : resolveUrl(img,source.baseURL);
          if (prior) {
            for (const [key,value] of Object.entries(meta)) if (prior[key]===undefined || prior[key]==='') prior[key] = value;
            prior.cover ||= cover;
            continue;
          }
          const entry = {
            title, ...meta, cover,
            detailUrl: el.href,
            remarks: '哔哩轻小说',
            sourceId: source.id,
            sourceName: source.name,
            category: 'novel',
          };
          seen.set(el.href,entry);
          items.push(entry);
        }
      }
      const failed = pages.find(page => page.status === 'rejected');
      const partial = !!failed && pages.some(page => page.status === 'fulfilled' && page.value);
      return { items:items.slice(0, 20), partial, ...(failed && failure(source, failed.reason)) };
    }

    if (source.mode === 'legado' && source.legado) {
      const leg = source.legado;
      if (!leg.ruleSearch?.bookList || !leg.ruleSearch.name || !leg.ruleSearch.bookUrl) throw searchError('parse');
      const searchUrl = String(leg.searchUrl || '').replace(/\{\{key\}\}|@keyword/gi, encodeURIComponent(kw));
      const fullSearchUrl = resolveUrl(searchUrl, leg.bookSourceUrl || source.baseURL);
      const html = await load(fullSearchUrl, { headers: { Referer: source.baseURL } });
      const doc = new JSDOM(html, { url: fullSearchUrl }).window.document;
      const rows = evalLegadoList(doc, leg.ruleSearch?.bookList);
      const items = [];
      for (const row of rows) {
        if (items.length===24) break;
        const title = evalLegadoRule(withoutBadges(row), leg.ruleSearch?.name, fullSearchUrl);
        const bookUrl = evalLegadoRule(row, leg.ruleSearch?.bookUrl, fullSearchUrl);
        const author = evalLegadoRule(row, leg.ruleSearch?.author, fullSearchUrl);
        const rawCover = evalLegadoRule(row, leg.ruleSearch?.coverUrl, fullSearchUrl);
        const cover = source._subscribed && !publicLink(rawCover) ? '' : rawCover;
        const intro = evalLegadoRule(row, leg.ruleSearch?.intro, fullSearchUrl);
        if (!title || !bookUrl || !isSafeNovel(source.category, title, intro)) continue;
        const meta = novelMetadata(row,author,intro);
        items.push({
          title, ...meta,
          cover: cover && streamProxy ? streamProxy.buildImageProxyUrl(cover, source.baseURL) : cover,
          detailUrl: bookUrl,
          remarks: meta.status || meta.author,
          sourceId: source.id,
          sourceName: source.name,
          category: source.category || 'novel',
        });
      }
      if (rows.length && !items.length && source.category !== 'nsfw') throw searchError('parse');
      return { items: items.slice(0, 24) };
    }

    throw searchError('parse');
  });
}

async function searchNovelsAll(sources, keyword, { scope = 'all', includeNsfw = false, streamProxy, signal } = {}) {
  const list = (sources || DEFAULT_NOVEL_SOURCES).filter((s) => {
    if (s.enabled === false) return false;
    const isNsfw = s.category === 'nsfw';
    if (isNsfw) return includeNsfw && scope === 'nsfw';
    if (scope === 'nsfw') return false;
    return true;
  });
  return Promise.all(list.map((s) => searchSingleNovelSource(s, keyword, streamProxy, signal)));
}

const QUANBEN_HOME = 'https://www.quanben.io/';

function parseNovelDiscover(html) {
  const doc = JSDOM.fragment(html);
  const books = new Map();
  function add(link, card) {
    if (!link) return;
    let url;
    try { url = new URL(link.getAttribute('href'), QUANBEN_HOME); } catch { return; }
    const path = /^\/n\/([^/]+)\/?$/.exec(url.pathname);
    if (!path || !/^https?:$/.test(url.protocol) || !/^(www\.)?quanben\.io$/.test(url.host)) return;
    const detailUrl = QUANBEN_HOME + 'n/' + path[1] + '/';
    const title = (card?.querySelector('[itemprop="name"]') || link).textContent.trim();
    if (!title) return;
    const book = books.get(detailUrl) || { title, detailUrl, author:'', cover:'' };
    if (card) {
      const img = card.querySelector('img');
      const raw = img?.getAttribute('data-src') || img?.getAttribute('data-original') || img?.getAttribute('src');
      if (raw) {
        try {
          const cover = new URL(raw, QUANBEN_HOME);
          book.cover ||= discoveryCover(cover.href);
        } catch { /* Keep the book even if its image is missing. */ }
      }
      book.author ||= card.querySelector('[itemprop="author"], .author')?.textContent.trim() || '';
    }
    books.set(detailUrl, book);
  }
  // The quick links precede the actual featured books and often have no images.
  for (const card of doc.querySelectorAll('.list2, [itemtype$="/Book"]')) {
    add(card.querySelector('h3 a[href*="/n/"], a[itemprop="url"][href*="/n/"]') ||
        card.querySelector('a[href*="/n/"]'), card);
    if (books.size >= 18) break;
  }
  if (books.size < 18) {
    for (const link of doc.querySelectorAll('a[href*="/n/"]')) {
      add(link);
      if (books.size >= 18) break;
    }
  }
  return { items: [...books.values()] };
}

function novelShelf(list, streamProxy) {
  if (!list) return null;
  // Loopback ports change at startup. Only the original public URLs belong on disk.
  return {
    stale: list.stale === true || list.cacheState === 'stale',
    items: list.items.map(({title, author, detailUrl, cover}) => ({
      title, author, detailUrl, remarks:'全本精选', sourceId:'quanben', sourceName:'全本小说网', category:'novel',
      cover: cover && streamProxy ? streamProxy.buildImageProxyUrl(cover, QUANBEN_HOME) : '',
    })),
  };
}

async function peekNovelDiscover(streamProxy, cache) {
  return novelShelf(await cache.peekDiscovery(), streamProxy);
}

async function fetchNovelDiscover(streamProxy, cache, refresh = false) {
  const fetchList = async () => parseNovelDiscover(await fetchHtml(QUANBEN_HOME, {
    headers: { Referer: QUANBEN_HOME },
  }));
  try {
    const list = cache ? await cache.discovery(fetchList, refresh) : await fetchList();
    return novelShelf(list, streamProxy);
  } catch {
    return { items: [] };
  }
}

function quanbenBase64(str) {
  const s = 'PXhw7UT1B0a9kQDKZsjIASmOezxYG4CHo5Jyfg2b8FLpEvRr3WtVnlqMidu6cN';
  let out = '';
  for (let i = 0; i < str.length; i += 1) {
    const idx = s.indexOf(str[i]);
    const code = idx === -1 ? str[i] : s[(idx + 3) % 62];
    const n1 = Math.floor(Math.random() * 62);
    const n2 = Math.floor(Math.random() * 62);
    out += s[n1] + code + s[n2];
  }
  return out;
}

async function fetchNovelDetails(source, novelItem, streamProxy) {
  const mode = source.mode || source.id;
  if (mode === 'quanben') {
    const baseBookUrl = novelItem.detailUrl.replace(/\/$/, '');
    const listUrl = `${baseBookUrl}/list.html`;
    const [infoHtml, listHtml] = await Promise.all([
      fetchHtml(`${baseBookUrl}/`, { headers: { Referer: 'https://www.quanben.io/' } }).catch(() => ''),
      fetchHtml(listUrl, { headers: { Referer: `${baseBookUrl}/` } }),
    ]);

    let intro = '';
    let cover = novelItem.cover || '';
    if (infoHtml) {
      const idoc = new JSDOM(infoHtml, { url: baseBookUrl }).window.document;
      intro = (idoc.querySelector('.description, .intro, p')?.textContent || '').trim();
      const img = idoc.querySelector('.list2 img, img')?.src || '';
      if (!cover && img) {
        cover = streamProxy ? streamProxy.buildImageProxyUrl(resolveUrl(img, baseBookUrl), baseBookUrl) : img;
      }
    }

    // Expand middle chapters via quanben list.jsonp if load_more('bookId') is present
    let extraHtml = '';
    const cbMatch = listHtml.match(/var\s+callback\s*=\s*['"]([^'"]+)['"]/);
    const lmMatch = listHtml.match(/load_more\(['"](\d+)['"]\)/);
    if (cbMatch && lmMatch) {
      try {
        const jsonpUrl = `https://www.quanben.io/index.php?c=book&a=list.jsonp&callback=${cbMatch[1]}&book_id=${lmMatch[1]}&b=${quanbenBase64(cbMatch[1])}`;
        const jp = await fetchHtml(jsonpUrl, { headers: { Referer: listUrl } });
        const jsonText = jp.replace(/^[a-z0-9_]+\(/i, '').replace(/\);?\s*$/, '');
        const parsed = JSON.parse(jsonText);
        if (parsed?.content) extraHtml = parsed.content;
      } catch {
        // fallback to initial chapters if expand endpoint fails
      }
    }

    const ldoc = new JSDOM(listHtml, { url: listUrl }).window.document;
    const edoc = extraHtml ? new JSDOM(extraHtml, { url: listUrl }).window.document : null;
    const chapters = [];
    const seen = new Set();

    for (const doc of [ldoc, edoc].filter(Boolean)) {
      for (const a of doc.querySelectorAll('a[href$=".html"]')) {
        const m = a.href && a.href.match(/\/(\d+)\.html$/);
        if (!m || seen.has(a.href)) continue;
        seen.add(a.href);
        chapters.push({
          num: Number(m[1]),
          name: (a.textContent || '').trim() || `第${chapters.length + 1}章`,
          url: a.href,
        });
      }
    }

    chapters.sort((a, b) => a.num - b.num);
    return {
      title: novelItem.title,
      author: novelItem.author || '',
      cover,
      description: intro,
      chapters: chapters.map(({ name, url }) => ({ name, url })),
    };
  }

  if (mode === 'biquge-gbk') {
    const html = await fetchHtml(novelItem.detailUrl, { charset: 'gbk', headers: { Referer: source.baseURL } });
    const doc = new JSDOM(html, { url: novelItem.detailUrl }).window.document;
    const intro = (doc.querySelector('#intro')?.textContent || '').trim();
    const chapters = [];
    for (const a of doc.querySelectorAll('#list dd a')) {
      if (!a.href) continue;
      chapters.push({ name: (a.textContent || '').trim(), url: a.href });
    }
    return { title: novelItem.title, author: novelItem.author || '', cover: novelItem.cover, description: intro, chapters };
  }

  if (mode === 'linovelib') {
    const catalogUrl = novelItem.detailUrl.replace(/\.html$/i, '/catalog');
    const html = await fetchHtml(catalogUrl, { headers: { Referer: source.baseURL } });
    const doc = new JSDOM(html, { url: catalogUrl }).window.document;
    const chapters = [];
    for (const a of doc.querySelectorAll('a[href*=".html"]')) {
      if (!a.href || !/\/novel\/\d+\/\d+\.html$/i.test(a.href)) continue;
      chapters.push({ name: (a.textContent || '').trim(), url: a.href });
    }
    return { title: novelItem.title, author: novelItem.author || '', cover: novelItem.cover, description: '', chapters };
  }

  if (mode === 'legado' && source.legado) {
    const leg = source.legado;
    const html = await fetchHtml(novelItem.detailUrl, { headers: { Referer: source.baseURL } });
    const doc = new JSDOM(html, { url: novelItem.detailUrl }).window.document;
    const tocUrl = leg.ruleBookInfo?.tocUrl
      ? resolveUrl(evalLegadoRule(doc.documentElement, leg.ruleBookInfo.tocUrl, novelItem.detailUrl), novelItem.detailUrl)
      : novelItem.detailUrl;
    const tocHtml = tocUrl === novelItem.detailUrl ? html : await fetchHtml(tocUrl, { headers: { Referer: novelItem.detailUrl } });
    const tdoc = new JSDOM(tocHtml, { url: tocUrl }).window.document;
    const rows = evalLegadoList(tdoc, leg.ruleToc?.chapterList);
    const chapters = rows
      .map((r) => ({
        name: evalLegadoRule(r, leg.ruleToc?.chapterName, tocUrl),
        url: evalLegadoRule(r, leg.ruleToc?.chapterUrl, tocUrl),
      }))
      .filter((c) => c.name && c.url);
    return { title: novelItem.title, author: novelItem.author || '', cover: novelItem.cover, description: '', chapters };
  }

  return { title: novelItem.title, author: '', cover: novelItem.cover, description: '', chapters: [] };
}

async function fetchNovelChapterContent(source, chapter) {
  const mode = source.mode || source.id;
  if (mode === 'quanben') {
    const html = await fetchHtml(chapter.url, { headers: { Referer: 'https://www.quanben.io/' } });
    const doc = new JSDOM(html, { url: chapter.url }).window.document;
    const box = doc.querySelector('#content, .content, article');
    if (box) {
      box.querySelectorAll('script, style, ins, .ads').forEach((el) => el.remove());
      box.innerHTML = box.innerHTML.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n');
    }
    const text = sanitizeChapterText(box?.textContent || '');
    return { ok: Boolean(text), title: chapter.name, text };
  }

  if (mode === 'biquge-gbk') {
    const html = await fetchHtml(chapter.url, { charset: 'gbk', headers: { Referer: source.baseURL } });
    const doc = new JSDOM(html, { url: chapter.url }).window.document;
    const box = doc.querySelector('#content');
    if (box) box.innerHTML = box.innerHTML.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n');
    const text = sanitizeChapterText(box?.textContent || '');
    return { ok: Boolean(text), title: chapter.name, text };
  }

  if (mode === 'linovelib') {
    const html = await fetchHtml(chapter.url, { headers: { Referer: source.baseURL } });
    const doc = new JSDOM(html, { url: chapter.url }).window.document;
    const box = doc.querySelector('#TextContent, .TextContent, #acontent');
    if (box) {
      box.querySelectorAll('script, style').forEach((el) => el.remove());
      box.innerHTML = box.innerHTML.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n');
    }
    const text = sanitizeChapterText(box?.textContent || '');
    return { ok: Boolean(text), title: chapter.name, text };
  }

  if (mode === 'legado' && source.legado) {
    const html = await fetchHtml(chapter.url, { headers: { Referer: source.baseURL } });
    const doc = new JSDOM(html, { url: chapter.url }).window.document;
    const raw = evalLegadoRule(doc.documentElement, source.legado.ruleContent?.content || '#content@html', chapter.url);
    const cleanedHtml = raw.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, '');
    const text = sanitizeChapterText(cleanedHtml);
    return { ok: Boolean(text), title: chapter.name, text };
  }

  return { ok: false, title: chapter.name, text: '' };
}

// A rule set belongs to its source address, independent of batch order or display name.
function legadoSourceId(address) {
  let key = String(address || '').trim();
  try {
    const url = new URL(key);
    url.hash = '';
    url.pathname = url.pathname.replace(/\/+$/, '');
    key = url.href;
  } catch { /* Preserve nonstandard Legado identifiers verbatim. */ }
  return 'legado-' + createHash('sha256').update(key).digest('hex');
}

function parseLegadoBookSources(rawJson) {
  const parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
  const arr = Array.isArray(parsed) ? parsed : [parsed];
  const unique = new Map();
  for (const b of arr) {
    if (!b?.bookSourceName || typeof b.bookSourceUrl !== 'string' || !b.bookSourceUrl.trim() || !b.searchUrl) continue;
    const baseURL = b.bookSourceUrl.trim();
    const id = legadoSourceId(baseURL);
    unique.set(id, {
      id,
      name: b.bookSourceName,
      tag: 'Legado 书源',
      baseURL,
      category: 'novel',
      mode: 'legado',
      enabled: b.enabled !== false,
      priority: unique.get(id)?.priority ?? 30 + unique.size,
      legado: { ...b, bookSourceUrl: baseURL },
    });
  }
  return [...unique.values()];
}

function mergeLegadoBookSources(current, imported) {
  const updates = new Map(imported.map(item => [item.id, item]));
  const matched = new Set();
  const sources = current.map(source => {
    if (source.mode !== 'legado') return source;
    const update = updates.get(legadoSourceId(source.legado?.bookSourceUrl || source.baseURL));
    if (!update) return source;
    // Older installations may have multiple IDs for this address. Shelf, history
    // and cached chapters all reference those IDs, so refresh each in place.
    matched.add(update.id);
    return {
      ...source, ...update,
      id: source.id,
      priority: source.priority ?? update.priority,
      enabled: source.enabled ?? update.enabled,
    };
  });
  return sources.concat(imported.filter(item => !matched.has(item.id)));
}

// Pure-Node minimal PKZIP builder for valid standard .epub files (Store mode for zero dependencies)
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const { name, data, storeOnly = false } of entries) {
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(raw);
    const compressed = storeOnly ? raw : zlib.deflateRawSync(raw);
    const method = storeOnly ? 0 : 8;

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    locals.push(local, compressed);
    centrals.push(central);
    offset += local.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, centralBuf, eocd]);
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildEpubBuffer({ title, author = '未知作者', chapters = [] }) {
  const uid = `urn:uuid:${Date.now()}`;
  const entries = [
    { name: 'mimetype', data: 'application/epub+zip', storeOnly: true },
    {
      name: 'META-INF/container.xml',
      data: `<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    },
  ];

  const manifestItems = [`<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>`];
  const spineItems = [];
  const navPoints = [];

  chapters.forEach((ch, idx) => {
    const id = `ch${idx + 1}`;
    const fname = `${id}.xhtml`;
    manifestItems.push(`<item id="${id}" href="${fname}" media-type="application/xhtml+xml"/>`);
    spineItems.push(`<itemref idref="${id}"/>`);
    navPoints.push(
      `<navPoint id="nav-${idx + 1}" playOrder="${idx + 1}"><navLabel><text>${escapeHtml(ch.title)}</text></navLabel><content src="${fname}"/></navPoint>`
    );

    const paragraphs = String(ch.text || '')
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => `<p>${escapeHtml(p)}</p>`)
      .join('\n');

    entries.push({
      name: `OEBPS/${fname}`,
      data: `<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh-CN"><head><meta charset="utf-8"/><title>${escapeHtml(ch.title)}</title><style>body{line-height:1.8;padding:1em;}p{text-indent:2em;margin:0.6em 0;}</style></head><body><h2>${escapeHtml(ch.title)}</h2>${paragraphs}</body></html>`,
    });
  });

  entries.push({
    name: 'OEBPS/toc.ncx',
    data: `<?xml version="1.0" encoding="UTF-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="${uid}"/></head><docTitle><text>${escapeHtml(title)}</text></docTitle><navMap>${navPoints.join('')}</navMap></ncx>`,
  });

  entries.push({
    name: 'OEBPS/content.opf',
    data: `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" unique-identifier="BookId" version="2.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${escapeHtml(title)}</dc:title><dc:creator>${escapeHtml(author)}</dc:creator><dc:language>zh-CN</dc:language><dc:identifier id="BookId">${uid}</dc:identifier></metadata><manifest>${manifestItems.join('')}</manifest><spine toc="ncx">${spineItems.join('')}</spine></package>`,
  });

  return buildZipBuffer(entries);
}

module.exports = {
  DEFAULT_NOVEL_SOURCES,
  searchNovelsAll,
  fetchNovelDiscover,
  peekNovelDiscover,
  fetchNovelDetails: managedLoad(fetchNovelDetails),
  fetchNovelChapterContent: managedLoad(fetchNovelChapterContent),
  parseLegadoBookSources,
  mergeLegadoBookSources,
  buildZipBuffer,
  buildEpubBuffer,
};
