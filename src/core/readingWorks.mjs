import { locateChapter } from './locateChapter.mjs';
import { cleanTitle, normalizeCredit, normalizeTitle, editionKind } from './searchIdentity.mjs';

const text = value => typeof value === 'string' ? value.trim() : '';
const normal = value => text(value).normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ');
const version = item => JSON.stringify([item.sourceId, item.detailUrl]);
const titleOf = item => normalizeTitle(item?.title);
const domain = item => [item.mediaType, item.category].find(k => k === 'comic' || k === 'novel') || '';
const roles = ['author','originalAuthor','artist'];

function credit(item, role) {
  const author = text(item?.[role]).replace(/^(?:作者|作家|著者|原著|原作|作画|作畫|绘者|繪者)\s*[:：]\s*/, '').trim();
  if (!author) return '';
  const site = normalizeCredit(item?.sourceName);
  const id = normalizeCredit(item?.sourceId);
  const name = normalizeCredit(author);
  if (/^(?:(?:未知|暂无|无)(?:作者)?|(?:作者|原著|作画)?(?:佚名|匿名|不详|未知|未填写)|unknown|null|n\/a|[-—]+)$/i.test(name)
      || /https?:\/\//i.test(author) || name === site || (id.length > 1 && name === id)
      || (site.length > 1 && name.includes(site))) return '';
  return author;
}

export function readingAuthor(item) {
  return credit(item,'author');
}

export function readingCredit(item) {
  const author = readingAuthor(item) || [credit(item,'originalAuthor'),credit(item,'artist')].filter(Boolean).join(' · ');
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
  if (!text(value)) return '';
  try {
    let url = new URL(webAddress(value));
    if (url.hostname === '127.0.0.1' && url.pathname === '/proxy-image') {
      url = new URL(webAddress(url.searchParams.get('url')));
    }
    if (/^(?:localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(url.hostname)) return '';
    url.hash = '';
    const decoded = decodeURIComponent(url.href);
    if (/placeholder|default|loading|blank|fallback|missing|favicon|logo|transparent|unknown|no[-_ ]?(?:pic|img|image|cover)|暂无封面|暫無封面/i.test(decoded)
        || /\/(?:404|none|null|empty|spacer|pixel)(?:[._?-]|$)/i.test(decoded)) return '';
    return url.href;
  } catch { return ''; }
}

function kindOf(item, author = readingAuthor(item), originalAuthor = credit(item,'originalAuthor')) {
  return editionKind({...item, author, originalAuthor});
}

// Use exact evidence buckets, never a wildcard match on a missing credit.
// In particular two drawings of the same original must not meet via a third
// listing that only names the author of the original.
function workKey(item, title = titleOf(item), fields = byline(item)) {
  const [author, original, artist] = roles.map(role => normalizeCredit(fields[role]));
  const identity = [domain(item), title, fields.editionKind || 'unknown', author, original, artist];
  if (title && (author || (original && artist))) return JSON.stringify(identity);
  const cover = title && coverAddress(item.cover);
  if (cover && cover !== webAddress(item.detailUrl)) return JSON.stringify([...identity, 'cover', cover]);
  return JSON.stringify([...identity, 'entry', version(item)]);
}

// Older history and directory responses may omit title, mode or bylines.
// Absence is tolerated for the exact same source + address, never used as
// evidence for matching a new source.
function conflicts(a, b) {
  if (text(a.title) && text(b.title) && titleOf(a) !== titleOf(b)) return true;
  if (domain(a) && domain(b) && domain(a) !== domain(b)) return true;
  const left = kindOf(a), right = kindOf(b);
  if (left !== 'unknown' && right !== 'unknown' && left !== right) return true;
  return roles.some(role => {
    const x = normalizeCredit(credit(a,role)), y = normalizeCredit(credit(b,role));
    return x && y && x !== y;
  });
}

function byline(item, extra) {
  const author = readingAuthor(item), original = credit(item,'originalAuthor');
  const result = {author:author || readingAuthor(extra)};
  const originalAuthor = original || credit(extra,'originalAuthor');
  const artist = credit(item,'artist') || credit(extra,'artist');
  if (originalAuthor) result.originalAuthor = originalAuthor;
  if (artist) result.artist = artist;
  const kind = kindOf(item,author,original);
  const found = kind === 'unknown' && extra ? kindOf(extra) : kind;
  if (found !== 'unknown') result.editionKind = found;
  return result;
}

function edition({item, fields}) {
  const { sourceId, sourceName, detailUrl, title, cover, category, mediaType, key } = item;
  return {sourceId,sourceName,detailUrl,title:cleanTitle(title),cover,category,mediaType,...(key && {key}),...fields};
}

// A repeated URL with inconsistent metadata is safe to show once, but not
// as a candidate for switching. Keep this rule for saved and late hits too.
function listings(items) {
  const rows = new Map();
  for (const item of items) {
    if (!item?.sourceId || !item.detailUrl || !text(item.title)) continue;
    const title = titleOf(item);
    if (!title) continue;
    const id = version(item);
    const prev = rows.get(id);
    const fields = byline(item), key = workKey(item,title,fields);
    if (!prev) rows.set(id,{item,key,fields});
    else if (prev.key !== key) prev.ambiguous = true;
  }
  return rows;
}

// Items are ordered by search relevance and configured priority. Keep the
// primary record's key independent of the site that ultimately serves the book.
export function groupReadingWorks(items) {
  const works = new Map();
  for (const [id, row] of listings(items)) {
    const {item, ambiguous} = row;
    const key = ambiguous ? 'entry:' + id : row.key;
    const existing = works.get(key);
    if (!existing) {
      const primary = {...item,...edition(row),readingAlternates:[]};
      if (ambiguous) primary.readingRejectedVersions = [id];
      works.set(key, {key,item:primary});
    } else {
      existing.item.readingAlternates.push(edition(row));
      if (!coverAddress(existing.item.cover) && coverAddress(item.cover)) existing.item.cover = item.cover;
    }
  }
  return [...works.values()];
}

function alternatives(item, entries = item.readingAlternates) {
  if (!Array.isArray(entries)) return [];
  const key = workKey(item);
  const id = version(item);
  const rejected = new Set(Array.isArray(item.readingRejectedVersions) ? item.readingRejectedVersions : []);
  if (rejected.has(id)) return [];
  // A pre-versioned alternate may only carry the locator, title and author.
  // The original reader fixes the domain when the record does not name one.
  const scope = domain(item);
  const rows = listings(scope ? entries.map(row =>
    row && !row.mediaType && !row.category ? {...row,mediaType:scope} : row) : entries);
  const same = rows.get(id);
  if (same && (same.ambiguous || conflicts(item,same.item))) return [];
  const result = [];
  for (const [address, row] of rows) {
    if (address !== id && !rejected.has(address) && !row.ambiguous && row.key === key) result.push(edition(row));
  }
  return result;
}

function refine(item, evidence) {
  return {...item, ...byline(item,evidence), cover:text(evidence.cover) || item.cover};
}

export function readingRecordMatches(item, record, primary = item) {
  if (!item?.sourceId || !item.detailUrl || !record || version(item) !== version(record) || conflicts(item,record)) {
    return false;
  }
  if (version(item) === version(primary)) return true;
  // Another site must already belong to this group. Historical credits must
  // not supply the evidence missing from the current search result.
  const key = workKey(primary);
  return !!text(record.title) && workKey(item) === key && workKey(refine(item,record)) === key;
}

export function preferredReadingWork(item, history = [], favorites = []) {
  const candidates = [item, ...alternatives(item)];
  const index = new Map(candidates.map(candidate => [version(candidate),candidate]));
  const key = workKey(item), title = titleOf(item);
  const rejected = new Set(Array.isArray(item.readingRejectedVersions) ? item.readingRejectedVersions : []);
  const matches=[];
  for (const known of [...history, ...favorites]) {
    if (!known?.sourceId || !known.detailUrl) continue;
    const id = version(known);
    const hit = index.get(id);
    if (!hit) {
      if (title === titleOf(known) && (conflicts(item,known) || workKey(refine(item,known)) !== key)) rejected.add(id);
      continue;
    }
    if (!readingRecordMatches(hit,known,item)) {
      rejected.add(id);
      continue;
    }
    matches.push({hit,known});
  }
  const match=matches.find(candidate=>!rejected.has(version(candidate.hit)));
  // The selected URL may still be opened explicitly even if its old record
  // conflicts. It must not become an automatic fallback after another wins.
  rejected.delete(version(match?.hit || item));
  if (!match && !rejected.size) {
    return Array.isArray(item.readingAlternates) && candidates.length - 1 !== item.readingAlternates.length
      ? {...item,readingAlternates:candidates.slice(1)} : item;
  }
  const {hit,known} = match || {hit:item,known:{}};
  const primary = {...hit, ...byline(hit,known), cover:hit.cover || known.cover};
  // Keep rejected addresses only on this open search so late arrivals
  // cannot reintroduce a source contradicted by the reader's own history.
  if (rejected.size) primary.readingRejectedVersions = [...rejected];
  const saved = Array.isArray(known.readingAlternates) ? known.readingAlternates : [];
  return {...primary, ...(known.key && {key:known.key}), readingVersion:known.readingVersion || hit.readingVersion,
    readingAlternates:alternatives(primary,[...candidates, ...saved])};
}

export function readingWorkInSearch(item, results) {
  if (!item || !results?.length) return item;
  const known = Array.isArray(item.readingAlternates) ? item.readingAlternates : [];
  const previous = new Set(known.filter(Boolean).map(version));
  previous.add(version(item));
  const title = titleOf(item);
  const additions = results.flatMap(group => (group.items || [])
    .filter(hit => hit?.detailUrl)
    .map(hit => ({...hit, sourceId:group.sourceId || hit.sourceId, sourceName:group.sourceName || hit.sourceName}))
    .filter(hit => titleOf(hit) === title || previous.has(version(hit))));
  const merged = alternatives(item,[...known, ...additions]);
  return merged.length === known.length && merged.every((hit,i) => known[i] && version(hit) === version(known[i]))
    ? item : {...item,readingAlternates:merged};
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
  let authority = workKey(item);
  while (pending && !cancelled()) {
    const candidates = await candidatesFor(api, pending, tried);
    for (const candidate of candidates) {
      if (cancelled()) return null;
      const id = version(candidate);
      if (tried.has(id) || (id !== version(item) && workKey(candidate) !== authority)) continue;
      tried.add(id);
      try {
        const result = await api.details(candidate.sourceId, candidate, refresh);
        if (cancelled()) return null;
        if (!result || result.error || result.blocked || result.ok === false) continue;
        if (result.sourceId && result.sourceId !== candidate.sourceId) continue;
        const detail = {...result,sourceName:candidate.sourceName,sourceId:candidate.sourceId};
        if (conflicts(candidate,detail)) continue;
        const verified = workKey(refine(candidate,detail));
        // Even an empty primary directory may reveal a different edition or
        // supply an author the search did not know. Never widen on that evidence.
        if (id === version(item)) authority = verified;
        else if (verified !== authority) continue;
        if (!Array.isArray(result.chapters) || !result.chapters.length ||
            !result.chapters.every(chapter => text(chapter?.url))) continue;
        return { ...result, ...byline(candidate,detail), ...(text(result.title) && {title:cleanTitle(result.title)}),
          resolvedSourceId:candidate.sourceId, resolvedDetailUrl:candidate.detailUrl };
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
  const fields = byline(item,detail || {});
  return {
    ...fields,
    readingAlternates:alternatives({...item,...fields}),
    readingVersion:readingVersion(item, detail),
  };
}

export function locateReadingChapter(item, detail, context) {
  if (context && (conflicts(item,context) || conflicts(detail,context))) return -1;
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
