// Nemu Read's local TOC + chapter model, shared by the main reader and detached windows.
// Only disposable cache entries belong here. Library records and reading positions stay in AppStore.
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const digest = key => createHash('sha256').update(JSON.stringify(key)).digest('hex');
const bookKey = (sourceId, detailUrl) => digest([sourceId, detailUrl]) + '-';
const pageKey = (book, chapter) => book + digest([chapter.url, chapter.name]) + '.json';
const entry = /^[a-f0-9]{64}-(?:toc|discover|[a-f0-9]{64})\.json$/;
const isDiscovery = data => Array.isArray(data?.items) && data.items.length > 0 && data.items.length <= 18 &&
  data.items.every(book => typeof book?.title === 'string' && book.title.trim() &&
    typeof book.author === 'string' && /^https:\/\/www\.quanben\.io\/n\/[^/]+\/$/.test(book.detailUrl) &&
    typeof book.cover === 'string' && (!book.cover || /^https?:\/\//.test(book.cover)));
const isCatalog = data => Array.isArray(data?.chapters) && data.chapters.length > 0 &&
  data.chapters.every(ch => typeof ch?.url === 'string' && ch.url.trim() && typeof ch.name === 'string');
const isPage = data => data?.ok === true && typeof data.text === 'string' && !!data.text.trim();
const MAX_ENTRY = 2 * 1024 * 1024;
const FRESH = 15 * 60 * 1000;

function createNovelCache(dataDir, { maxBytes = 64 * 1024 * 1024, maxFiles = 1024, now = Date.now } = {}) {
  const root = dataDir && path.join(dataDir, 'novel-cache-v1');
  const files = new Map();
  const pending = new Map();
  let initialized = false, tail = Promise.resolve();
  // Serialize only disk operations. A slow site must not hold up another book.
  function disk(fn) {
    const result = tail.then(async () => {
      if (!initialized) {
        await fs.mkdir(root, { recursive:true });
        const names = (await fs.readdir(root, {withFileTypes:true}))
          .filter(d => d.isFile() && entry.test(d.name)).map(d => d.name);
        for (let i = 0; i < names.length; i += 32) {
          await Promise.all(names.slice(i,i+32).map(async name => {
            const info = await fs.stat(path.join(root,name)).catch(() => null);
            if (info) files.set(name, { size:info.size, used:info.mtimeMs });
          }));
        }
        initialized = true;
      }
      return fn();
    });
    tail = result.catch(() => {});
    return result;
  }

  async function remove(name) {
    await fs.rm(path.join(root,name), {force:true});
    files.delete(name);
  }

  async function read(name, valid) {
    const meta = files.get(name);
    if (!meta || meta.size > MAX_ENTRY) return;
    const record = JSON.parse(await fs.readFile(path.join(root,name),'utf8'));
    if (record.key !== name || !Number.isFinite(record.at) || !valid(record.value)) return;
    meta.used = now();
    return record;
  }

  async function save(name, value, revision) {
    const data = JSON.stringify({key:name, at:now(), value, revision: revision || undefined});
    const size = Buffer.byteLength(data);
    if (size > Math.min(maxBytes,MAX_ENTRY)) return false;
    const file = path.join(root,name);
    const tmp = file + '.' + randomUUID() + '.tmp';
    try {
      await fs.writeFile(tmp, data, {flag:'wx'});
      await fs.rename(tmp, file);
    } finally {
      await fs.rm(tmp,{force:true}).catch(() => {});
    }
    files.set(name, {size, used:now()});
    let bytes = 0;
    for (const meta of files.values()) bytes += meta.size;
    if (files.size > maxFiles || bytes > maxBytes) {
      // Keep the directory for a long book available even as its oldest chapters expire.
      const toc = name.slice(0,65) + 'toc.json';
      const rank = key => key === name ? 2 : key === toc ? 1 : 0;
      const oldest = [...files].sort(([a,x],[b,y]) => rank(a)-rank(b) || x.used-y.used);
      for (const [key, meta] of oldest) {
        if (files.size <= maxFiles && bytes <= maxBytes) break;
        await remove(key);
        bytes -= meta.size;
      }
    }
    return files.has(name);
  }

  function load(name, valid, fetch, refresh = false, revision = '') {
    const flight = name + (refresh ? ':refresh:' : ':normal:') + revision;
    if (pending.has(flight)) return pending.get(flight);
    // A late prefetch from the previous rule must not replace the new response.
    for (const key of pending.keys()) {
      if (key.startsWith(name + ':') && !key.endsWith(':' + revision)) pending.delete(key);
    }
    const run = async () => {
      const record = await disk(() => read(name, valid)).catch(() => null);
      // Revalidate after a rule change or rollback. The old copy remains available offline.
      if (record && (record.revision || '') !== revision) refresh = true;
      const catalog = valid === isCatalog;
      const discovery = valid === isDiscovery;
      if (record && discovery && !refresh && now() - record.at >= FRESH) {
        return { ...record.value, cacheState:'stale' };
      }
      if (record && !refresh && (!catalog || now() - record.at < FRESH)) {
        return { ...record.value, cacheState:'local' };
      }
      let fresh;
      try {
        fresh = await fetch();
        if (!valid(fresh)) throw Error(discovery ? '书源没有返回推荐' : catalog ? '书源没有返回有效目录' : '本章暂无正文，本机也没有可用缓存');
        if (catalog && record && fresh.chapters.length < record.value.chapters.length) {
          return {...record.value, cacheState:'incomplete'};
        }
      } catch (error) {
        if (record) return { ...record.value, cacheState:'fallback' };
        throw error;
      }
      // Avoid persisting proxy URLs and unrelated upstream fields across restarts.
      const value = discovery ? { items:fresh.items } : catalog ? {
        title:fresh.title, author:fresh.author, description:fresh.description,
        chapters:fresh.chapters.map(({name,url}) => ({name,url})),
      } : {ok:true,text:fresh.text};
      const saved = await disk(() => pending.get(flight) === task && save(name, value, revision)).catch(() => false);
      return { ...fresh, cacheState:saved ? 'saved' : 'unsaved' };
    };
    const task = run().finally(() => {
      if (pending.get(flight) === task) pending.delete(flight);
    });
    pending.set(flight, task);
    return task;
  }

  return {
    discovery(fetch, refresh) {
      if (!root) return fetch();
      return load(digest(['quanben', 'home']) + '-discover.json', isDiscovery, fetch, refresh);
    },
    details(sourceId, url, fetch, refresh, revision) {
      if (!root || !url) return fetch();
      return load(bookKey(sourceId,url) + 'toc.json', isCatalog, fetch, refresh, revision);
    },
    chapter(sourceId, url, chapter, fetch, revision) {
      if (!root || !url || !chapter?.url) return fetch();
      return load(pageKey(bookKey(sourceId,url),chapter), isPage, fetch, false, revision);
    },
    cached(sourceId, url, chapters) {
      const book = bookKey(sourceId,url);
      return disk(() => chapters.flatMap((ch,i) => files.has(pageKey(book,ch)) ? [i] : []));
    },
    clear(sourceId, url) {
      const book = bookKey(sourceId,url);
      // Don't let a late prefetch repopulate a book the user just cleared.
      for (const key of pending.keys()) if (key.startsWith(book)) pending.delete(key);
      return disk(async () => {
        for (const name of files.keys()) if (name.startsWith(book)) await remove(name);
      });
    },
  };
}
module.exports = { createNovelCache };
