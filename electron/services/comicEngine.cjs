const vm = require('vm');
const crypto = require('crypto');
const { JSDOM } = require('jsdom');

function normalizeComicTitle(raw = '') {
  const trad = '蓮國龍劍滅宮飯進級獨電鋸隸與樂隊記時畫話傳邊萬門風雲戀愛學園書聖將開關無為個們來裡說見動實體戰術師義頭顏氣長飛機車點變雙發過這還對題錯總結線網紅藍綠黃歲終';
  const simp = '莲国龙剑灭宫饭进级独电锯隶与乐队记时画话传边万门风云恋爱学园书圣将开关无为个们来里说见动实体战术师义头颜气长飞机车点变双发过这还对题错总结线网红蓝绿黄岁终';
  let s = String(raw || '').toLowerCase().replace(/[\s·・:：!！?？~～()（）【】\[\]—\-_「」『』,，.。]+/g, '');
  let out = '';
  for (const ch of s) {
    const idx = trad.indexOf(ch);
    out += idx >= 0 ? simp[idx] : ch;
  }
  return out;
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
    baseURL: 'https://api.mangacopy.com',
    category: 'comic',
    mode: 'copymanga',
    enabled: true,
    priority: 4,
  },
];

async function fetchText(url, headers = {}, timeoutMs = 10000) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      headers: { 'User-Agent': DEFAULT_UA, ...headers },
      redirect: 'follow',
      signal: ac.signal,
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return await resp.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url, headers = {}, timeoutMs = 10000) {
  const txt = await fetchText(url, { Accept: 'application/json', ...headers }, timeoutMs);
  return JSON.parse(txt);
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
  if (!url) return '';
  return streamProxy ? streamProxy.buildImageProxyUrl(url, referer) : url;
}

function unpackPackerCode(html) {
  const match = String(html || '').match(/eval\((function\(p,a,c,k,e,d\)[\s\S]*?)\)\s*<\/script>/);
  if (!match) return '';
  try {
    const out = vm.runInNewContext(`(${match[1]})`, {}, { timeout: 500 });
    return String(out || '');
  } catch {
    return '';
  }
}

async function searchSingleComicSource(source, keyword, streamProxy) {
  const kw = String(keyword || '').trim();
  if (!kw) return { sourceId: source.id, sourceName: source.name, items: [] };

  try {
    if (source.mode === 'xmanhua') {
      const base = source.baseURL.replace(/\/+$/, '');
      const html = await fetchText(`${base}/search?title=${encodeURIComponent(kw)}`, { Referer: `${base}/` });
      const doc = new JSDOM(html, { url: base }).window.document;
      const items = [];
      const seen = new Set();

      for (const a of doc.querySelectorAll('a[href]')) {
        if (!a.href || !/\/\d+xm\/?$/i.test(a.href) || seen.has(a.href)) continue;
        const card = a.closest('.mh-item, li, div');
        const title = (
          card?.querySelector('.title a, .title')?.textContent ||
          a.getAttribute('title') ||
          a.textContent ||
          ''
        )
          .replace(/\s+/g, ' ')
          .trim();
        if (!title) continue;
        seen.add(a.href);
        const img = card?.querySelector('img');
        const coverRaw = img?.getAttribute('data-src') || img?.src || '';
        const remarks = (card?.querySelector('.chapter, .mh-item-tip-detali, .zl')?.textContent || '')
          .replace(/\s+/g, ' ')
          .trim();
        items.push({
          title,
          cover: wrapCover(resolveAbsUrl(coverRaw, base), `${base}/`, streamProxy),
          detailUrl: a.href,
          remarks: remarks || 'XManhua 全集',
          sourceId: source.id,
          sourceName: source.name,
          category: 'comic',
        });
      }
      return { sourceId: source.id, sourceName: source.name, items: items.slice(0, 24) };
    }

    if (source.mode === 'manhuaren' || source.mode === 'dm5') {
      const base = source.baseURL.replace(/\/+$/, '');
      const html = await fetchText(`${base}/search?title=${encodeURIComponent(kw)}`, { Referer: `${base}/` });
      const doc = new JSDOM(html, { url: base }).window.document;
      const items = [];
      const seen = new Set();

      const cards = doc.querySelectorAll('.mh-item, .book-list li, .banner_detail_form, li');
      for (const el of cards) {
        const a = el.querySelector('.title a, a[href*="/manhua-"]');
        if (!a || !a.href || !a.href.includes('/manhua-')) continue;
        if (/\/manhua-(list|rank|new|update|jp|hk|kr|finish|serial|tag)/i.test(a.href)) continue;
        if (seen.has(a.href)) continue;

        const title = (
          el.querySelector('.book-list-info-title, .title a, .title')?.textContent ||
          a.getAttribute('title') ||
          a.textContent ||
          ''
        )
          .replace(/\s+/g, ' ')
          .trim();
        if (!title) continue;
        seen.add(a.href);

        const imgEl = el.querySelector('img');
        const coverRaw =
          imgEl?.getAttribute('data-src') ||
          imgEl?.getAttribute('src') ||
          extractBgStyleUrl(el.querySelector('.mh-cover, p.mh-cover')?.getAttribute('style'), base);
        const remarks = (
          el.querySelector('.book-list-info-bottom-right-font, .chapter, .tip, .zl')?.textContent || ''
        )
          .replace(/\s+/g, ' ')
          .trim();

        items.push({
          title,
          cover: wrapCover(resolveAbsUrl(coverRaw, base), `${base}/`, streamProxy),
          detailUrl: a.href,
          remarks: remarks || source.name,
          sourceId: source.id,
          sourceName: source.name,
          category: 'comic',
        });
      }

      // Generic anchor fallback if search page uses plain a[href*="/manhua-"] cards
      if (items.length === 0) {
        for (const a of doc.querySelectorAll('a[href*="/manhua-"]')) {
          if (!a.href || seen.has(a.href)) continue;
          const imgEl = a.querySelector('img');
          const rawTitle = (a.getAttribute('title') || imgEl?.getAttribute('alt') || a.textContent || '')
            .split('\n')[0]
            .trim();
          if (!rawTitle || rawTitle.length > 60) continue;
          seen.add(a.href);
          const coverRaw = imgEl?.getAttribute('data-src') || imgEl?.src || '';
          items.push({
            title: rawTitle,
            cover: wrapCover(resolveAbsUrl(coverRaw, base), `${base}/`, streamProxy),
            detailUrl: a.href,
            remarks: source.name,
            sourceId: source.id,
            sourceName: source.name,
            category: 'comic',
          });
        }
      }
      return { sourceId: source.id, sourceName: source.name, items: items.slice(0, 24) };
    }

    if (source.mode === 'copymanga') {
      const j = await fetchJson(
        `${source.baseURL.replace(/\/+$/, '')}/api/v3/search/comic?format=json&limit=20&offset=0&q=${encodeURIComponent(kw)}`,
        { platform: '3', version: '3.0.0', region: '1' }
      );
      const list = j?.results?.list || [];
      return {
        sourceId: source.id,
        sourceName: source.name,
        items: list.map((row) => ({
          title: row.name,
          cover: wrapCover(row.cover || '', 'https://www.mangacopy.com/', streamProxy),
          detailUrl: row.path_word,
          remarks: (row.author || []).map((a) => a.name).join(' · ') || '拷贝漫画',
          sourceId: source.id,
          sourceName: source.name,
          category: 'comic',
        })),
      };
    }

    if (source.mode === 'custom' && source.searchURL) {
      const url = source.searchURL.replace('@keyword', encodeURIComponent(kw));
      const html = await fetchText(url, { Referer: source.baseURL });
      const doc = new JSDOM(html, { url: source.baseURL }).window.document;
      const nodes = doc.querySelectorAll(source.searchList || '.item, li');
      const items = [];
      for (const node of nodes) {
        const titleEl = source.titleSelector ? node.querySelector(source.titleSelector) : node.querySelector('a');
        const urlEl = source.urlSelector ? node.querySelector(source.urlSelector) : node.querySelector('a');
        const coverEl = source.coverSelector ? node.querySelector(source.coverSelector) : node.querySelector('img');
        const title = (titleEl?.textContent || '').trim();
        const href = urlEl?.href || '';
        if (!title || !href) continue;
        items.push({
          title,
          cover: wrapCover(resolveAbsUrl(coverEl?.getAttribute('data-src') || coverEl?.src || '', source.baseURL), source.baseURL, streamProxy),
          detailUrl: resolveAbsUrl(href, source.baseURL),
          remarks: source.name,
          sourceId: source.id,
          sourceName: source.name,
          category: source.category || 'comic',
        });
      }
      return { sourceId: source.id, sourceName: source.name, items: items.slice(0, 24) };
    }

    return { sourceId: source.id, sourceName: source.name, items: [] };
  } catch (err) {
    return { sourceId: source.id, sourceName: source.name, items: [], error: err.message };
  }
}

async function searchComicsAll(sources, keyword, { streamProxy } = {}) {
  const list = (sources || DEFAULT_COMIC_SOURCES).filter(
    (s) => s.enabled !== false && s.category !== 'nsfw'
  );
  return Promise.all(list.map((s) => searchSingleComicSource(s, keyword, streamProxy)));
}

async function fetchComicDiscover({ streamProxy } = {}) {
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
            cover: wrapCover(resolveAbsUrl(coverRaw, 'https://www.xmanhua.com/'), 'https://www.xmanhua.com/', streamProxy),
            detailUrl: href,
            remarks: rem || 'XManhua 全集',
            sourceId: 'xmanhua',
            sourceName: 'XManhua (全本热漫)',
            category: 'comic',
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
          const slug = a.href.split('/').filter(Boolean).pop();
          sfwList.push({
            title: a.textContent.trim(),
            cover: wrapCover(coverRaw, 'https://www.dm5.com/', streamProxy),
            detailUrl: `https://www.manhuaren.com/${slug}/`,
            remarks: (el.querySelector('.chapter')?.textContent || '热门榜单').trim(),
            sourceId: 'manhuaren',
            sourceName: '漫画人 (高清直连)',
            category: 'comic',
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
    const k = String(it.title || '').replace(/\s+/g, '').toLowerCase();
    if (!k || seenDisc.has(k)) continue;
    seenDisc.add(k);
    deduped.push(it);
  }

  return {
    items: deduped.slice(0, 18),
  };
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
    try {
      const j = await fetchJson(
        `https://api.mangacopy.com/api/v3/comic/${encodeURIComponent(pathWord)}/group/default/chapters?limit=500&offset=0`,
        { platform: '3', version: '3.0.0', region: '1' }
      );
      const list = j?.results?.list || [];
      chapters = list.map((ch) => ({
        name: ch.name || `第${ch.index + 1}话`,
        url: `${pathWord}::${ch.uuid}`,
      }));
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

    // Auto-fallback to XManhua / Manhuaren ONLY on exact normalized title match
    if (chapters.length === 0 && comicItem.title) {
      const targetNorm = normalizeComicTitle(comicItem.title);
      for (const fallbackId of ['xmanhua', 'manhuaren']) {
        const fbSrc = DEFAULT_COMIC_SOURCES.find((s) => s.id === fallbackId);
        if (!fbSrc) continue;
        try {
          const sr = await searchSingleComicSource(fbSrc, comicItem.title, streamProxy);
          const candidate = (sr?.items || []).find((it) => normalizeComicTitle(it.title) === targetNorm);
          if (candidate) {
            const fbDetail = await fetchComicDetails(fbSrc, candidate, streamProxy);
            if (fbDetail?.chapters?.length > 0) {
              return {
                ...fbDetail,
                title: comicItem.title,
                resolvedSourceId: fbSrc.id,
                resolvedSourceName: `${fbSrc.name} (自动转源)`,
                chapters: fbDetail.chapters.map((ch) => ({ ...ch, sourceId: fbSrc.id })),
              };
            }
          }
        } catch {
          // continue next fallback
        }
      }
    }

    return {
      title: comicItem.title,
      cover: comicItem.cover,
      description: comicItem.remarks || '',
      chapters,
      errorReason:
        chapters.length === 0
          ? '拷贝漫画当前触发风控限制返回空目录（未在备选源匹配到同名全集），可点击下方「切换其他漫源搜索」尝试原名。'
          : '',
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
    const count = Math.min(250, Number(html.match(/XMANHUA_IMAGE_COUNT\s*=\s*(\d+)/)?.[1] || 0));

    const urls = [];
    const seen = new Set();
    if (cid && count > 0) {
      let page = 1;
      let guard = 0;
      while (urls.length < count && page <= count && guard < 150) {
        guard += 1;
        const ashxUrl = `https://www.xmanhua.com/m${cid}/chapterimage.ashx?cid=${cid}&page=${page}&key=&_cid=${cid}&_mid=${mid}&_dt=${encodeURIComponent(dt)}&_sign=${encodeURIComponent(sign)}`;
        const packed = await fetchText(ashxUrl, { Referer: chapter.url });
        let batch = [];
        if (packed.startsWith('eval(')) {
          try {
            const inner = packed.replace(/^eval\(/, '').replace(/\);?\s*$/, '');
            const decoded = vm.runInNewContext(`(${inner})`, {}, { timeout: 500 });
            batch = vm.runInNewContext(
              `(function(){ ${decoded}; return typeof d !== 'undefined' ? d : []; })()`,
              {},
              { timeout: 500 }
            );
          } catch {
            batch = [];
          }
        }
        if (!Array.isArray(batch) || batch.length === 0) break;
        let added = 0;
        for (const u of batch) {
          if (u && !seen.has(u)) {
            seen.add(u);
            urls.push(u);
            added += 1;
          }
        }
        if (added === 0) break;
        page = urls.length + 1;
      }
    }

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

  if (mode === 'manhuaren' || mode === 'dm5') {
    let targetUrl = chapter.url;
    if (mode === 'dm5' && targetUrl.includes('dm5.com')) {
      // Manhuaren shares identical chapter IDs with DM5 and exposes full page list inline
      targetUrl = targetUrl.replace(/https?:\/\/(?:www\.)?dm5\.com/i, 'https://www.manhuaren.com');
    }
    const html = await fetchText(targetUrl, { Referer: 'https://www.manhuaren.com/' });
    const unpacked = unpackPackerCode(html);
    let urls = [];
    const arrMatch = unpacked.match(/newImgs\s*=\s*(\[[^\]]+\])/);
    if (arrMatch) {
      try {
        urls = JSON.parse(arrMatch[1].replace(/'/g, '"'));
      } catch {
        // fallback regex
      }
    }
    if (!urls.length) {
      const mAll = unpacked.match(/https?:\/\/[^'"\s]+?\.(?:jpg|jpeg|png|webp)[^'"\s]*/gi);
      if (mAll) urls = mAll;
    }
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
    const [pathWord, uuid] = String(chapter.url).split('::');
    const j = await fetchJson(
      `https://api.mangacopy.com/api/v3/comic/${encodeURIComponent(pathWord)}/chapter2/${encodeURIComponent(uuid)}?platform=3`,
      { platform: '3', version: '3.0.0', region: '1' }
    );
    const contents = j?.results?.chapter?.contents || [];
    const words = j?.results?.chapter?.words || [];
    const ordered = words.length === contents.length
      ? words.map((w, i) => ({ w, item: contents[i] })).sort((a, b) => a.w - b.w).map((x) => x.item)
      : contents;
    const urls = ordered.map((c) => c.url).filter(Boolean);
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
      .filter(Boolean);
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
  DEFAULT_COMIC_SOURCES,
  searchComicsAll,
  fetchComicDiscover,
  fetchComicDetails,
  fetchComicPages,
};
