const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { sniffImageMime } = require('./streamProxy.cjs');

const MiB = 1024 * 1024;
const buckets = new Map([['video',32], ['comic',96], ['novel',32], ['music',32], ['shared',32]]);
const namePattern = /^[0-9a-f]{64}\.ilimg$/;
const raster = /^image\/(png|jpeg|gif|webp|avif|bmp)$/;
const signature = Buffer.from('ILI1');
const nameOf = key => createHash('sha256').update(key).digest('hex') + '.ilimg';
const maxFile = 6 * MiB;
const headerSize = 16;
const maxAge = 86400;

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
function createImageDisk(dataDir, {now = Date.now, limitBytes, maxFiles = 600} = {}) {
  const root = path.join(dataDir, 'image-cache-v1');
  const groups = new Map();
  function forModule(owner) {
    if (!buckets.has(owner)) throw Error('未知缓存模块');
    if (groups.has(owner)) return groups.get(owner);
    const folder = path.join(root, owner);
    const limit = limitBytes ?? buckets.get(owner) * MiB;
    let chain = Promise.resolve(), version = 0, enabled = true;
    let entries, used = 0, pendingBytes = 0;
    async function index() {
      const names = (await fs.readdir(folder)).filter(n => namePattern.test(n));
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
      used = found.reduce((n,item)=>n+item.size,0);
    }
    function operate(action, {create = false, scan = false} = {}) {
      const task = chain.then(async () => {
        if (!await directory(dataDir, false) || !await directory(root, create) || !await directory(folder, create)) {
          entries = null;
          used = 0;
          return null;
        }
        if (!entries || scan) await index();
        return action();
      });
      chain = task.catch(() => { entries = null; });
      return task;
    }
    async function remove(name) {
      const file = path.join(folder,name);
      if (await regularFile(file) && await hasSignature(file)) await fs.unlink(file);
      used -= entries.get(name) || 0;
      entries.delete(name);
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
      async read(key) {
        const ticket = version;
        return operate(async () => {
          const name = nameOf(key);
          if (!entries.has(name) || ticket !== version) return null;
          const file = path.join(folder,name);
          const info = await regularFile(file);
          if (!info || info.size <= headerSize || info.size > maxFile + headerSize) {
            await remove(name);
            return null;
          }
          const bytes = await fs.readFile(file);
          const buf = bytes.subarray(headerSize);
          const contentType = sniffImageMime(buf,'',true);
          const ttl = (bytes.readDoubleBE(8)-now())/1000;
          if (!signature.equals(bytes.subarray(0,4)) || bytes.readUInt32BE(4) !== buf.length ||
              !(ttl > 0 && ttl <= maxAge) || !raster.test(contentType)) {
            await remove(name);
            return null;
          }
          if (ticket !== version) return null;
          entries.delete(name);
          entries.set(name, bytes.length);
          return {buf, contentType, maxAgeSeconds:ttl};
        }).catch(()=>null);
      },
      async write(key, {buf, maxAgeSeconds = maxAge}) {
        if (!enabled || !Buffer.isBuffer(buf) || buf.length > maxFile || buf.length + headerSize > limit ||
            pendingBytes + buf.length > 16 * MiB || !Number.isFinite(maxAgeSeconds) || maxAgeSeconds <= 0 ||
            !raster.test(sniffImageMime(buf,'',true))) return;
        const ticket = version;
        const expires = now() + Math.min(maxAge, maxAgeSeconds)*1000;
        pendingBytes += buf.length;
        try {
          await operate(async () => {
            if (ticket !== version || expires <= now()) return;
            const name = nameOf(key);
            if (entries.has(name)) await remove(name);
            const size = headerSize + buf.length;
            while (entries.size && (entries.size >= maxFiles || used + size > limit)) {
              await remove(entries.keys().next().value);
            }
            const header = Buffer.alloc(headerSize);
            signature.copy(header);
            header.writeUInt32BE(buf.length,4);
            header.writeDoubleBE(expires,8);
            if (ticket !== version || expires <= now()) return;
            await fs.writeFile(path.join(folder,name), Buffer.concat([header,buf]), {flag:'wx',mode:0o600});
            entries.set(name,size);
            used += size;
            if (ticket !== version) await remove(name);
          }, {create:true});
        } catch { /* A full or locked disk must never prevent display. */ }
        finally { pendingBytes -= buf.length; }
      },
    };
    groups.set(owner,api);
    return api;
  }
  return {forModule, read:(id,key)=>forModule(id).read(key), write:(id,key,image)=>forModule(id).write(key,image)};
}
module.exports = { createImageDisk };
