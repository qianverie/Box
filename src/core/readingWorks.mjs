import { locateChapter } from './locateChapter.mjs';

const text = value => typeof value === 'string' ? value.trim() : '';
const normal = value => text(value).normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ');
const version = item => JSON.stringify([item.sourceId, item.detailUrl]);

export function readingAuthor(item) {
  const author = text(item?.author).replace(/^(?:作者|作家)\s*[:：]\s*/, '').trim();
  const site = normal(item?.sourceName);
  const id = normal(item?.sourceId);
  if (!author || /^(?:(?:未知|暂无|无)(?:作者)?|佚名|匿名|不详|未填写|unknown|null|n\/a|[-—]+)$/i.test(author)
      || /https?:\/\//i.test(author) || normal(author) === site || (id.length > 1 && normal(author) === id)
      || (site.length > 1 && normal(author).includes(site))) return '';
  return author;
}

export function readingCredit(item) {
  const author = readingAuthor(item);
  if (author) return author;
  const label = text(item?.remarks);
  // The same field can contain a site name, a byline or a publication status.
  return /^(?:(?:更新至|最新)?\s*第?\s*[\d一二三四五六七八九十百千零.]+\s*[章话卷]|连载中?|已?完结|全本)$/u.test(label) ? label : '';
}

function webAddress(value) {
  if (!text(value)) return '';
  try {
    const url = new URL(value);
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password && (url.pathname !== '/' || url.search)) return url.href;
  } catch { /* Some providers use an opaque book ID. */ }
  return '';
}

function coverAddress(value) {
  const link = webAddress(value);
  if (!link) return '';
  const url = new URL(link);
  return url.hostname === '127.0.0.1' && url.pathname === '/proxy-image'
    ? webAddress(url.searchParams.get('url')) : link;
}

function workKey(item) {
  const title = normal(item.title);
  const author = normal(readingAuthor(item));
  if (author) return JSON.stringify([title, 'author', author]);
  // Titles alone are ambiguous. Never let an anonymous listing bridge two
  // different authors, even when they share a placeholder cover.
  const cover = coverAddress(item.cover);
  if (cover && !/localhost|127\.0\.0\.1|placeholder|default|loading|blank|fallback|missing|favicon|logo|no[-_ ]?(?:pic|image|cover)/i.test(cover)) {
    return JSON.stringify([title, 'cover', cover]);
  }
  return JSON.stringify([title, 'detail', webAddress(item.detailUrl) || version(item)]);
}

function edition(item) {
  const { sourceId, sourceName, detailUrl, title, cover, category } = item;
  return { sourceId, sourceName, detailUrl, title, cover, category, author:readingAuthor(item) };
}

// Items are ordered by search relevance and configured priority. Keep the
// primary record's key independent of the site that ultimately serves the book.
export function groupReadingWorks(items) {
  const works = new Map();
  const seen = new Set();
  for (const item of items) {
    if (!item?.sourceId || !item.detailUrl || !text(item.title)) continue;
    const id = version(item);
    if (seen.has(id)) continue;
    seen.add(id);
    const key = workKey(item);
    const existing = works.get(key);
    if (!existing) {
      works.set(key, { key, item:{ ...item, author:readingAuthor(item), readingAlternates:[] } });
    } else {
      existing.item.readingAlternates.push(edition(item));
      existing.item.cover ||= item.cover;
    }
  }
  return [...works.values()];
}

function alternatives(item) {
  if (!Array.isArray(item.readingAlternates)) return [];
  const key = workKey(item);
  const seen = new Set([version(item)]);
  const result = [];
  for (const other of item.readingAlternates) {
    if (!other?.sourceId || !other.detailUrl || !text(other.title) || workKey(other) !== key) continue;
    const id = version(other);
    if (seen.has(id)) continue;
    seen.add(id);
    result.push(edition(other));
  }
  return result;
}

export function preferredReadingWork(item, history, favorites) {
  const candidates = [item, ...alternatives(item)];
  const known = [...history, ...favorites].find(record =>
    candidates.some(candidate => version(candidate) === version(record)) &&
    normal(record.title) === normal(item.title) &&
    (!readingAuthor(record) || !readingAuthor(item) || normal(readingAuthor(record)) === normal(readingAuthor(item))));
  if (!known) return item;
  const primary = candidates.find(candidate => version(candidate) === version(known));
  const readingAlternates = alternatives({ ...primary, readingAlternates:[...candidates, ...alternatives(known)] });
  return { ...primary, readingAlternates, readingVersion:known.readingVersion };
}

export function readingWorkInSearch(item, results) {
  if (!item || !results?.length) return item;
  const title = normal(item.title);
  const additions = results.flatMap(group => (group.items || [])
    .filter(hit => normal(hit.title) === title)
    .map(hit => ({...hit, sourceId:group.sourceId || hit.sourceId, sourceName:group.sourceName || hit.sourceName})));
  const known = alternatives(item);
  const merged = alternatives({ ...item, readingAlternates:[...known, ...additions] });
  return merged.length === known.length ? item : { ...item, readingAlternates:merged };
}

async function candidatesFor(api, item, tried) {
  const backups = alternatives(item).filter(other => !tried.has(version(other)));
  let enabled;
  if (backups.length) {
    // A saved result can outlive an individual site's removal or deactivation.
    try {
      const sources = await api.sourcesList();
      enabled = new Set(sources.filter(s => s.enabled !== false).map(s => s.id));
    } catch { /* Never switch automatically if current preferences are unknown. */ }
  }
  const candidates = [item, ...backups.filter(other => enabled?.has(other.sourceId) &&
    (webAddress(other.detailUrl) || /^[\p{L}\p{N}._-]+$/u.test(text(other.detailUrl))))];
  const resumed = candidates.findIndex(candidate => version(candidate) === item.readingVersion);
  if (resumed > 0) candidates.unshift(...candidates.splice(resumed, 1));
  return candidates;
}

export async function loadReadingDirectory(api, item, refresh = false, cancelled = () => false, more) {
  const tried = new Set();
  let pending = item;
  while (pending && !cancelled()) {
    const candidates = await candidatesFor(api, pending, tried);
    for (const candidate of candidates) {
      if (cancelled()) return null;
      const id = version(candidate);
      if (tried.has(id)) continue;
      tried.add(id);
      try {
        const result = await api.details(candidate.sourceId, candidate, refresh);
        if (cancelled()) return null;
        if (!result || result.error || result.blocked || result.ok === false ||
            !Array.isArray(result.chapters) || !result.chapters.length ||
            !result.chapters.every(chapter => text(chapter?.url))) continue;
        if (text(result.title) && normal(result.title) !== normal(item.title)) continue;
        const author = readingAuthor(result);
        if (author && readingAuthor(item) && normal(author) !== normal(readingAuthor(item))) continue;
        return { ...result, resolvedSourceId:candidate.sourceId, resolvedDetailUrl:candidate.detailUrl };
      } catch { /* Try the next verified edition, if any. */ }
    }
    if (!more || cancelled()) break;
    const next = await more(pending);
    if (!next || next === pending || version(next) !== version(item) || workKey(next) !== workKey(item)) break;
    pending = next;
  }
  if (cancelled()) return null;
  throw new Error('目录暂不可用');
}

export function readingVersion(item, detail) {
  return JSON.stringify([detail?.resolvedSourceId || item.sourceId, detail?.resolvedDetailUrl || item.detailUrl]);
}

export function readingMetadata(item, detail) {
  return {
    author:readingAuthor(item) || readingAuthor(detail),
    readingAlternates:alternatives(item),
    readingVersion:readingVersion(item, detail),
  };
}

export function locateReadingChapter(item, detail, context) {
  if (!context || (context.readingVersion || item.readingVersion || version(item)) === readingVersion(item, detail)) {
    return locateChapter(detail.chapters, context);
  }
  // Numeric positions are local to a directory. A different edition must
  // contain one unique chapter with the recorded name before writing progress.
  const name = normal(context.episodeName);
  if (!name) return -1;
  const matches = detail.chapters.map((c,i) => normal(c.name) === name ? i : -1).filter(i => i >= 0);
  return matches.length === 1 ? matches[0] : -1;
}
