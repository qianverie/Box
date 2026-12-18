const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { sniffImageMime } = require('./streamProxy.cjs');

const MiB = 1024 * 1024;
const buckets = new Map([['video',32], ['comic',96], ['novel',32], ['music',4096], ['shared',32]]);
const namePattern = /^[0-9a-f]{64}\.ilimg$/;
const coverPattern = /^([0-9a-f]{64})-([1-9]\d{0,4})\.ilimg$/;
const raster = /^image\/(png|jpeg|gif|webp|avif|bmp)$/;
const signature = Buffer.from('ILI1');
const digest = key => createHash('sha256').update(key).digest('hex');
const maxFile = 6 * MiB;
const headerSize = 16;
const day = 86400;

async function directory(folder, create) {
  if (create) {
    try { await fs.mkdir(folder); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  let info;
  try { info = await fs.lstat(folder); }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  if (!info.isDirectory() || info.isSymbolicLink()) throw Error('图片缓存路径不可用');
  return true;
}

async function regularFile(file) {
  try {
    const info = await fs.lstat(file);
    return info.isFile() && !info.isSymbolicLink() && info.nlink === 1 ? info : null;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

async function hasSignature(file) {
  const handle = await fs.open(file,'r');
  const prefix = Buffer.alloc(signature.length);
  try { await handle.read(prefix); } finally { await handle.close(); }
  return prefix.equals(signature);
}

// No URLs, cookies, response headers or per-account identifiers on disk.
// Use one queue per bucket so a clear always follows any write already in flight.
function createImageDisk(dataDir, {now = Date.now, limitBytes, maxFiles} = {}) {
  const root = path.join(dataDir, 'image-cache-v1');
  const groups = new Map();
  function forModule(owner) {
    if (!buckets.has(owner)) throw Error('未知缓存模块');
    if (groups.has(owner)) return groups.get(owner);
    const folder = path.join(root, owner);
    const limit = limitBytes ?? buckets.get(owner) * MiB;
    const fileLimit = maxFiles ?? (owner === 'music' ? 65536 : 600);
    // Each public cover has one best rendition. Keep its pixel bound in the
    // filename so that a cold start needs no separate database or URL index.
    let covers;
    const coldHits = new Set();
    const coverSize = size => owner === 'music' && Number.isInteger(size) && size > 0 && size <= 65535;
    const lifetime = size => coverSize(size) ? 30 * day : day;
    let chain = Promise.resolve(), version = 0, enabled = true;
    let entries, used = 0, pendingBytes = 0;
    function coverIndex(names) {
      const result = new Map();
      for (const name of names) {
        const m = coverPattern.exec(name);
        if (m && (result.get(m[1])?.size || 0) < Number(m[2])) {
          result.set(m[1], {name, size:Number(m[2])});
        }
      }
      return result;
    }
    async function index() {
      const names = (await fs.readdir(folder)).filter(n =>
        namePattern.test(n) || (owner === 'music' && coverPattern.test(n)));
      const found = [];
      for (let i=0; i<names.length; i+=24) {
        await Promise.all(names.slice(i,i+24).map(async name => {
          const file = path.join(folder,name);
          const info = await regularFile(file);
          if (info && (entries?.get(name) === info.size || await hasSignature(file))) {
            found.push({name, size:info.size, time:info.mtimeMs});
          }
        }));
      }
      entries = new Map(found.sort((a,b) => a.time-b.time).map(item => [item.name,item.size]));
      // Hits before the first write are newer than the on-disk timestamps.
      for (const name of coldHits) {
        const size = entries.get(name);
        if (entries.delete(name)) entries.set(name,size);
      }
      coldHits.clear();
      covers = coverIndex(entries.keys());
      used = found.reduce((n,item)=>n+item.size,0);
    }
    function operate(action, {create = false, scan = false} = {}) {
      const task = chain.then(async () => {
        if (!await directory(dataDir, false) || !await directory(root, create) || !await directory(folder, create)) {
          entries = null;
          covers = null;
          coldHits.clear();
          used = 0;
          return null;
        }
        // A large music library may contain tens of thousands of files. A
        // cold read needs names for size selection, then verifies just its
        // target. Only eviction, stats and clearing need the full quota scan.
        if (scan || (!entries && (create || owner !== 'music'))) await index();
        else if (!covers) covers = coverIndex(await fs.readdir(folder));
        return action();
      });
      chain = task.catch(() => { entries = null; covers = null; });
      return task;
    }
    async function remove(name) {
      const file = path.join(folder,name);
      if (await regularFile(file) && await hasSignature(file)) await fs.unlink(file);
      used -= entries?.get(name) || 0;
      entries?.delete(name);
      coldHits.delete(name);
      const cover = coverPattern.exec(name);
      if (cover && covers.get(cover[1])?.name === name) covers.delete(cover[1]);
    }
    const api = {
      setEnabled(value) { if (enabled !== value) { enabled = value; version++; } },
      async stats() {
        await operate(() => {}, {scan:true});
        return {diskBytes:used};
      },
      async clear() {
        version++;
        await operate(async () => {
          let failures = 0;
          for (const name of entries.keys()) {
            try { await remove(name); } catch { failures++; }
          }
          if (failures) throw Error('部分图片缓存未清理');
        }, {scan:true});
      },
      async read(key, pixels) {
        const ticket = version;
        return operate(async () => {
          const hash = digest(key);
          const cover = coverSize(pixels) && covers.get(hash);
          if (coverSize(pixels) && (!cover || cover.size < pixels)) return null;
          const name = cover ? cover.name : hash + '.ilimg';
          if (ticket !== version || (entries && !entries.has(name))) return null;
          const file = path.join(folder,name);
          const info = await regularFile(file);
          if (!info && !cover && !entries) return null;
          if (!info || info.size <= headerSize || info.size > maxFile + headerSize) {
            await remove(name);
            return null;
          }
          const bytes = await fs.readFile(file);
          const buf = bytes.subarray(headerSize);
          const contentType = sniffImageMime(buf,'',true);
          const ttl = (bytes.readDoubleBE(8)-now())/1000;
          if (!signature.equals(bytes.subarray(0,4)) || bytes.readUInt32BE(4) !== buf.length ||
              !(ttl > 0 && ttl <= lifetime(pixels)) || !raster.test(contentType)) {
            await remove(name);
            return null;
          }
          if (ticket !== version) return null;
          if (entries) {
            entries.delete(name);
            entries.set(name, bytes.length);
          } else {
            coldHits.delete(name);
            coldHits.add(name);
          }
          // Keep frequent covers near the end of the LRU after a restart too.
          // The expiry in the header is fixed, independent of access time.
          if (cover && enabled && Date.now()-info.mtimeMs > 3600000) {
            const touched = new Date();
            await fs.utimes(file,touched,touched).catch(()=>{});
            if (ticket !== version) return null;
          }
          return {buf, contentType, maxAgeSeconds:ttl};
        }).catch(()=>null);
      },
      async write(key, {buf, maxAgeSeconds = day, pixels}) {
        if (!enabled || !Buffer.isBuffer(buf) || buf.length > maxFile || buf.length + headerSize > limit ||
            pendingBytes + buf.length > 16 * MiB || !Number.isFinite(maxAgeSeconds) || maxAgeSeconds <= 0 ||
            !raster.test(sniffImageMime(buf,'',true))) return;
        const ticket = version;
        const expires = now() + Math.min(lifetime(pixels), maxAgeSeconds)*1000;
        pendingBytes += buf.length;
        try {
          await operate(async () => {
            if (ticket !== version || expires <= now()) return;
            const hash = digest(key);
            const isCover = coverSize(pixels);
            const older = isCover && covers.get(hash);
            // A smaller request can finish after the full-size request.
            if (older && older.size >= pixels) return;
            const name = hash + (isCover ? '-' + pixels : '') + '.ilimg';
            if (entries.has(name)) await remove(name);
            const size = headerSize + buf.length;
            const previousSize = entries.get(older?.name) || 0;
            // An upgrade replaces the old copy. Only count the difference
            // against the quota so it cannot evict an unrelated album.
            for (const victim of entries.keys()) {
              if (entries.size + (older ? 0 : 1) <= fileLimit && used - previousSize + size <= limit) break;
              if (victim !== older?.name) await remove(victim);
            }
            const header = Buffer.alloc(headerSize);
            signature.copy(header);
            header.writeUInt32BE(buf.length,4);
            header.writeDoubleBE(expires,8);
            if (ticket !== version || expires <= now()) return;
            await fs.writeFile(path.join(folder,name), Buffer.concat([header,buf]), {flag:'wx',mode:0o600});
            entries.set(name,size);
            used += size;
            if (ticket !== version) { await remove(name); return; }
            if (isCover) {
              covers.set(hash, {name,size:pixels});
              if (older && entries.has(older.name)) await remove(older.name);
            }
          }, {create:true});
        } catch { /* A full or locked disk must never prevent display. */ }
        finally { pendingBytes -= buf.length; }
      },
    };
    groups.set(owner,api);
    return api;
  }
  return {forModule, read:(id,key,pixels)=>forModule(id).read(key,pixels), write:(id,key,image)=>forModule(id).write(key,image)};
}
module.exports = { createImageDisk };
