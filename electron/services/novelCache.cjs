// Nemu Read's local TOC + chapter model, shared by the main reader and detached windows.
// Only disposable cache entries belong here. Library records and reading positions stay in AppStore.
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { publicLink } = require('./subscriptionTransport.cjs');
const { publicImageUrl } = require('./streamProxy.cjs');

// Legacy public covers may still use HTTP. Never persist loopback or signed URLs.
function discoveryCover(raw) {
  return raw && typeof raw === 'string' && publicLink(raw.replace(/^http:/, 'https:')) && publicImageUrl(raw) ? raw : '';
}

const digest = key => createHash('sha256').update(JSON.stringify(key)).digest('hex');
const bookKey = (sourceId, detailUrl) => digest([sourceId, detailUrl]) + '-';
const pageKey = (book, chapter) => book + digest([chapter.url, chapter.name]) + '.json';
const entry = /^[a-f0-9]{64}-(?:toc|discover|[a-f0-9]{64})\.json$/;
const isNovelDiscovery = data => Array.isArray(data?.items) && data.items.length > 0 && data.items.length <= 18 &&
  data.items.every(book => typeof book?.title === 'string' && book.title.trim() &&
    typeof book.author === 'string' && typeof book.detailUrl === 'string' && /^https:\/\/www\.quanben\.io\/n\/[^/?#]+\/$/.test(book.detailUrl) &&
    book.cover === discoveryCover(book.cover));
const isCatalog = data => Array.isArray(data?.chapters) && data.chapters.length > 0 &&
  data.chapters.every(ch => typeof ch?.url === 'string' && ch.url.trim() && typeof ch.name === 'string');
const isPage = data => data?.ok === true && typeof data.text === 'string' && !!data.text.trim();
const MAX_ENTRY = 2 * 1024 * 1024;
const FRESH = 15 * 60 * 1000;

// Readers, prefetchers and the settings panel must share the same queue.
const instances = new WeakMap();
function getNovelCache(store) {
  if (!store?.dataDir) return createNovelCache();
  if (!instances.has(store)) instances.set(store, createNovelCache(store.dataDir));
  return instances.get(store);
}

async function inspect(file) {
  try { return await fs.lstat(file); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

function regular(info) {
  return info?.isFile() && !info.isSymbolicLink() && info.nlink === 1;
}

// A matching filename alone is not proof of ownership. Check just the small
// prefix the writer emits, without loading whole books into the settings pane.
async function owned(file, name) {
  const prefix = Buffer.from('{"key":"' + name + '","at":');
  const header = Buffer.alloc(prefix.length);
  const handle = await fs.open(file,'r');
  try { await handle.read(header); } finally { await handle.close(); }
  return header.equals(prefix);
}

// Other modules get one fixed, isolated shelf, never the reader's book operations.
function createDiscoveryStore(dataDir, {folder, key, valid, freshMs, now}) {
  if (!/^[a-z0-9_-]+$/.test(folder || '') || folder === 'novel-cache-v1' || !key || typeof valid !== 'function')
    throw Error('无效的发现页缓存配置');
  const {discovery, peekDiscovery, saveDiscovery, stats, clearAll, setEnabled} = createCache(dataDir,
    {maxBytes:MAX_ENTRY, maxFiles:1, now}, {folder, key, valid, freshMs});
  return {discovery, peekDiscovery, saveDiscovery, stats, clearAll, setEnabled};
}

function createNovelCache(dataDir, options) {
  return createCache(dataDir, options, {folder:'novel-cache-v1', key:['quanben','home'], valid:isNovelDiscovery, books:true});
}

function createCache(dataDir, { maxBytes = 64 * 1024 * 1024, maxFiles = 1024, now = Date.now } = {},
  {folder, key, valid:isDiscovery, books = false, freshMs = 5 * 60_000}) {
  const root = dataDir && path.join(dataDir, folder);
  const shelf = digest(key) + '-discover.json';
  const files = new Map();
  const pending = new Map();
  let enabled = true, initialized = false, generation = 0, tail = Promise.resolve();

  async function checkFolder(create) {
    if (!root) return false;
    const parent = await inspect(dataDir);
    if (!parent?.isDirectory() || parent.isSymbolicLink()) throw Error('缓存目录不可用');
    let folder = await inspect(root);
    if (!folder && create) {
      await fs.mkdir(root);
      folder = await inspect(root);
    }
    if (!folder) return false;
    if (!folder.isDirectory() || folder.isSymbolicLink()) throw Error('缓存目录不可用');
    return true;
  }

  // Serialize only disk operations. A slow site must not hold up another book.
  function disk(fn, {create = false, rescan = false, peek = false} = {}) {
    const result = tail.then(async () => {
      if (!await checkFolder(create)) {
        if (peek) return null;
        files.clear();
        initialized = false;
      } else if (!peek && (!initialized || rescan)) {
        initialized = false;
        const index = new Map();
        const names = (await fs.readdir(root, {withFileTypes:true}))
          .filter(d => d.isFile() && (books ? entry.test(d.name) : d.name === shelf)).map(d => d.name);
        for (let i = 0; i < names.length; i += 32) {
          await Promise.all(names.slice(i,i+32).map(async name => {
            const file = path.join(root,name);
            const info = await inspect(file);
            if (!regular(info) || info.size <= name.length || info.size > MAX_ENTRY) return;
            const known = files.get(name);
            if (known?.size !== info.size && !await owned(file,name)) return;
            index.set(name, { size:info.size, used:known?.used ?? info.mtimeMs });
          }));
        }
        files.clear();
        for (const [name, meta] of index) files.set(name,meta);
        initialized = true;
      }
      return fn();
    });
    tail = result.catch(() => {});
    return result;
  }

  async function remove(name) {
    const file = path.join(root,name);
    const info = await inspect(file);
    if (regular(info) && info.size <= MAX_ENTRY && await owned(file,name)) await fs.unlink(file);
    files.delete(name);
  }

  async function read(name, valid, peek = false) {
    const meta = files.get(name);
    if (!peek && !meta) return;
    const file = path.join(root,name);
    const info = await inspect(file);
    if (!regular(info) || info.size > MAX_ENTRY || (peek && !await owned(file,name))) return;
    const record = JSON.parse(await fs.readFile(file,'utf8'));
    if (record.key !== name || !Number.isFinite(record.at) || !valid(record.value)) return;
    if (!peek) meta.used = now();
    return record;
  }

  async function save(name, value, revision, mayStore) {
    const data = JSON.stringify({key:name, at:now(), value, revision: revision || undefined});
    const size = Buffer.byteLength(data);
    if (size > Math.min(maxBytes,MAX_ENTRY)) return false;
    const file = path.join(root,name);
    const tmp = file + '.' + randomUUID() + '.tmp';
    const existing = await inspect(file);
    if (existing && (!regular(existing) || !files.has(name))) return false;
    try {
      await fs.writeFile(tmp, data, {flag:'wx'});
      if (!mayStore()) return false;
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
    const saving = enabled;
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
      if (record && discovery && !refresh && now() - record.at >= freshMs) {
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
      const mayStore = () => enabled && pending.get(flight) === task;
      const saved = mayStore() && await disk(() => mayStore() && save(name, value, revision, mayStore),
        {create:true}).catch(() => false);
      return { ...fresh, cacheState:saved ? 'saved' : saving && enabled ? 'unsaved' : 'disabled' };
    };
    const task = run().finally(() => {
      if (pending.get(flight) === task) pending.delete(flight);
    });
    pending.set(flight, task);
    return task;
  }

  return {
    setEnabled(value) {
      // The switch only stops new saves. Existing offline books stay readable.
      if (enabled !== value) { pending.clear(); generation++; }
      enabled = value;
    },
    stats() {
      return disk(() => {
        let diskBytes = 0;
        for (const meta of files.values()) diskBytes += meta.size;
        return {diskBytes};
      }, {rescan:true});
    },
    clearAll() {
      generation++;
      pending.clear();
      return disk(async () => {
        let failed = false;
        for (const name of files.keys()) {
          try { await remove(name); } catch { failed = true; }
        }
        if (failed) throw Error('部分缓存未清理');
      }, {rescan:true});
    },
    async peekDiscovery() {
      // No directory scan, writes, fallback fetch or waiting for a network request.
      if (!root || !enabled) return null;
      const ticket = generation;
      const record = await disk(() => read(shelf, isDiscovery, true), {peek:true}).catch(() => null);
      if (!record || ticket !== generation) return null;
      return {items:record.value.items, stale:now() - record.at >= freshMs};
    },
    // A feed already loaded elsewhere must not join a different request in flight.
    // Enqueue immediately, so a subsequent peek or clear always runs after this save.
    async saveDiscovery(data) {
      if (!root || !enabled || !isDiscovery(data)) return false;
      const ticket = generation;
      const mayStore = () => enabled && generation === ticket;
      return disk(() => mayStore() && save(shelf, {items:data.items}, '', mayStore), {create:true})
        .catch(() => false);
    },
    discovery(fetch, refresh) {
      if (!root) return fetch();
      return load(shelf, isDiscovery, fetch, refresh);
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
module.exports = { createNovelCache, getNovelCache, createDiscoveryStore, discoveryCover };
