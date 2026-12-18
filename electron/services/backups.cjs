const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { backupChanges, backupFields, extraLists, removeOptionalList, validDataFile } = require('./dataFiles.cjs');

const MiB = 1024 * 1024;
const limits = { daily: 7, before: 3, file: 16 * MiB, total: 64 * MiB };
const format = 'interlude-local-backups-v1';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const digest = value => hash(JSON.stringify(value));
const labels = {
  favorites: '收藏', history: '历史记录', settings: '设置', animePrefs: '单片偏好',
  sources: '影视源', comicSources: '漫画源', novelSources: '小说源', musicSources: '音乐源',
  platforms: '站点', iptvSources: '旧版频道', musicPlaylists: '歌单',
};

function parse(bytes) {
  try { return JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')); }
  catch { throw Error('备份内容损坏，无法读取 JSON'); }
}

function read(file, maxBytes) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.isSymbolicLink()) throw Error('找不到备份文件，或文件类型不受支持');
  if (stat.size > maxBytes) throw Error('文件超过 ' + maxBytes / MiB + ' MiB，已停止读取');
  return fs.readFileSync(file);
}

function writeAtomic(file, bytes) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(tmp, bytes, { flag: 'wx', mode: 0o600, flush: true });
    fs.renameSync(tmp, file);
  } catch (error) {
    if (error.code !== 'EEXIST') {
      try { fs.unlinkSync(tmp); } catch { /* leave an incomplete temp file alone */ }
    }
    throw error;
  }
}

// AppStore.exportBackup already excludes account files, browser partitions,
// downloads and caches. Custom rules or settings may also embed credentials.
const secretField = /^(?:cookies?|setcookie|(?:proxy)?authorization|auth|neteaseauth|password|passwd|(?:client|api)?secret|(?:x)?apikey|credentials?|(?:access|refresh|session|auth)?token|session(?:id|storage|data)?|websessions?|browser(?:history|sessions?)|localstorage)$/i;
const privateName = key => typeof key === 'string' &&
  secretField.test(key.trim().replace(/^x[-_]/i, '').replace(/[-_]/g, ''));

// Legado stores headers as a map, serialized JSON or raw HTTP lines. Preserve
// the original representation (including whitespace) if nothing was removed.
function cleanHeaders(value) {
  if (Array.isArray(value)) {
    if (privateName(value[0])) return undefined;
    return value.map(cleanHeaders).filter(row => row !== undefined);
  }
  if (value && typeof value === 'object') {
    if (Object.entries(value).some(([k, v]) => /^(name|key)$/i.test(k) && privateName(v))) return undefined;
    return value; // The JSON replacer checks the individual map keys next.
  }
  if (typeof value !== 'string') return value;
  if (/^\s*[\[{"]/.test(value)) {
    let parsed;
    try { parsed = JSON.parse(value.trim()); } catch { /* Check malformed headers as text. */ }
    if (parsed !== undefined) {
      const clean = JSON.stringify(cleanHeaders(parsed), withoutSecrets);
      return clean === JSON.stringify(parsed) ? value : clean;
    }
  }
  let hidden = false;
  const raw = value.split(/\r\n?|\n/);
  const lines = raw.filter(line => {
    if (hidden && /^\s/.test(line)) return false;
    hidden = false;
    for (const [, name] of line.matchAll(/(?:^|[,{;])\s*["']?([\w-]+)["']?\s*[:=]/g)) {
      if (privateName(name)) { hidden = true; break; }
    }
    return !hidden;
  });
  if (!lines.length) return undefined;
  return withoutSecrets('', raw.length === lines.length ? value : lines.join(value.match(/\r\n?|\n/)?.[0] || '\n'));
}

function withoutSecrets(key, value) {
  if (privateName(key) || /[?&](?:access_token|sessionid|token|auth|api_key)=/i.test(key)) return undefined;
  if (/^headers?$/i.test(key.trim())) return cleanHeaders(value);
  if (typeof value !== 'string') return value;
  if (/^(?:bearer|basic)\s+\S+/i.test(value)) return undefined;
  return value.replace(/(https?:\/\/)[^/\s?#]*@/gi, '$1')
    .replace(/([?&](?:access_token|refresh_token|token|sessionid|api_key|password|auth)=)[^&#\s]*/gi, '$1');
}

function compare(key, before, after) {
  function rows(value) {
    const pairs = Array.isArray(value)
      ? value.map((item, i) => [item.key ?? item.id ?? item.name ?? i, item])
      : Object.entries(value);
    const seen = new Map();
    return new Map(pairs.map(([id, item]) => {
      const count = seen.get(id) || 0;
      seen.set(id, count + 1);
      return [JSON.stringify([id, count]), JSON.stringify(item)];
    }));
  }
  const left = rows(before), right = rows(after);
  let added = 0, changed = 0;
  for (const [id, value] of right) {
    if (!left.has(id)) added++;
    else if (left.get(id) !== value) changed++;
  }
  return { key, label: labels[key], before: left.size, after: right.size, added, changed,
    removed: left.size + added - right.size };
}

function retained(points) {
  const seen = { daily: 0, before: 0 };
  const keep = points.filter(({ kind }) => {
    if (seen[kind] >= limits[kind]) return false;
    seen[kind]++;
    return true;
  });
  // Reserve one of each kind even when a large daily backup follows a restore.
  let total = keep.reduce((sum, point) => sum + point.bytes, 0);
  for (let i = keep.length - 1; total > limits.total && i >= 0; i--) {
    if (seen[keep[i].kind] <= 1) continue;
    seen[keep[i].kind]--;
    total -= keep[i].bytes;
    keep.splice(i, 1);
  }
  return keep;
}

class BackupService {
  constructor(store, now = Date.now) {
    this.store = store;
    this.now = now;
    this.dir = path.join(store.dataDir, 'backup-points');
    this.manifest = path.join(this.dir, 'index.json');
    this.previews = new Map();
    this.warning = '';
  }

  // Never scan the user's directory for matching names. This private index
  // is the sole list of files the app may open or prune.
  index() {
    const dir = fs.lstatSync(this.dir, { throwIfNoEntry: false });
    if (dir && (!dir.isDirectory() || dir.isSymbolicLink())) throw Error('本地备份目录不可用');
    if (!dir || !fs.lstatSync(this.manifest, { throwIfNoEntry: false })) {
      return { format, enabled: false, points: [] };
    }
    const state = parse(read(this.manifest, MiB));
    if (state?.format !== format || typeof state.enabled !== 'boolean' || !Array.isArray(state.points) ||
        new Set(state.points.map(p => p?.id)).size !== state.points.length ||
        state.points.some(p => !p || typeof p.id !== 'string' || !uuid.test(p.id) || !['daily', 'before'].includes(p.kind) ||
          !Number.isSafeInteger(p.createdAt) || !Number.isFinite(new Date(p.createdAt).getTime()) ||
          !/^\d{4}-\d\d-\d\d$/.test(p.day) ||
          !Number.isSafeInteger(p.bytes) || p.bytes < 1 || p.bytes > limits.file ||
          !/^[0-9a-f]{64}$/.test(p.hash) || !Array.isArray(p.absent) ||
          p.absent.some(key => !extraLists.includes(key)))) {
      throw Error('本地备份索引异常，备份文件已保留');
    }
    return state;
  }

  writeIndex(state) {
    if (!fs.existsSync(this.dir)) fs.mkdirSync(this.dir, { mode: 0o700 });
    writeAtomic(this.manifest, JSON.stringify(state));
  }

  file(point) {
    return path.join(this.dir, 'interlude-' + point.id + '.json');
  }

  verify(point) {
    const bytes = read(this.file(point), limits.file);
    if (bytes.length !== point.bytes || hash(bytes) !== point.hash) throw Error('备份校验失败，文件可能已损坏或被替换');
    return bytes;
  }

  status() {
    const { enabled, points } = this.index();
    return { enabled, limits, warning: this.warning,
      points: points.map(({ id, kind, createdAt, bytes }) => ({ id, kind, createdAt, bytes })) };
  }

  snapshot() {
    if (this.store.dataLocked || this.store.progressLocked) throw Error('请先重启并完成上次数据恢复');
    let total = 0;
    const absent = [];
    for (const key of backupFields) {
      const stat = fs.lstatSync(this.store.files[key], { throwIfNoEntry: false });
      if (stat && !stat.isFile()) throw Error('数据文件类型异常，已停止备份');
      if (!stat && extraLists.includes(key)) absent.push(key);
      total += stat?.size || 0;
      if (total > limits.total) throw Error('本地数据超过读取上限，未生成备份');
      // Normal app reads quarantine malformed files and return defaults.
      // A preview must instead be read-only and never snapshot those defaults.
      if (stat && !validDataFile(key, parse(read(this.store.files[key], limits.total)))) {
        throw Error('本地' + labels[key] + '格式异常，已保留原文件');
      }
    }
    const exported = this.store.exportBackup();
    const current = Object.fromEntries(['app', 'version', 'exportedAt', ...backupFields].map(k => [k, exported[k]]));
    const bundle = JSON.parse(JSON.stringify(current, withoutSecrets));
    const text = JSON.stringify(bundle);
    if (Buffer.byteLength(text) > limits.file) throw Error('本地备份超过 16 MiB，已保留原数据，请手动导出');
    backupChanges(this.store, bundle, true);
    return { current, bundle, text, absent };
  }

  prune(state) {
    const keep = retained(state.points);
    if (keep.length === state.points.length) return;
    this.writeIndex({ ...state, points: keep });
    for (const point of state.points) {
      if (keep.includes(point)) continue;
      try {
        this.verify(point);
        fs.unlinkSync(this.file(point));
      } catch { this.warning = '部分旧文件已改变或不可用，未清理这些文件'; }
    }
  }

  // Persist and verify the restore point before starting the existing
  // cross-file transaction. Never rotate away an older point on failure.
  savePoint(state, kind, snapshot, commit) {
    const createdAt = this.now();
    const point = { id: randomUUID(), kind, createdAt, day: this.store._localDateKey(new Date(createdAt)),
      bytes: Buffer.byteLength(snapshot.text), hash: hash(snapshot.text), absent: snapshot.absent };
    const file = this.file(point);
    const next = { ...state, points: [point, ...state.points] };
    let indexed = false;
    try {
      fs.writeFileSync(file, snapshot.text, { flag: 'wx', mode: 0o600, flush: true });
      this.verify(point);
      this.writeIndex(next);
      indexed = true;
      commit?.();
    } catch (error) {
      if (this.store.dataLocked || this.store.progressLocked) throw error;
      try {
        if (indexed) this.writeIndex(state);
        if (error.code !== 'EEXIST') fs.unlinkSync(file);
      } catch { /* Preserve the new point if the index cannot be rolled back. */ }
      throw error;
    }
    try { this.prune(next); }
    catch { this.warning = '备份已保存，将在下次备份时重试清理'; }
    return point;
  }

  checkDaily() {
    const state = this.index();
    if (!state.enabled) return false;
    const day = this.store._localDateKey(new Date(this.now()));
    const today = state.points.find(p => p.kind === 'daily' && p.day === day);
    if (today) {
      try { this.verify(today); return false; }
      catch {
        // Replace its index entry only. The changed file may now belong to the user.
        state.points = state.points.filter(p => p !== today);
      }
    }
    this.warning = '';
    this.savePoint(state, 'daily', this.snapshot());
    return true;
  }

  schedule(delay) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      try { this.checkDaily(); }
      catch (error) { this.warning = error.message; }
      this.start(30 * 60 * 1000);
    }, delay);
    this.timer.unref();
  }

  start(delay = 15000) {
    try { if (this.index().enabled) this.schedule(delay); }
    catch (error) { this.warning = error.message; }
  }

  stop() {
    clearTimeout(this.timer);
    this.previews.clear();
  }

  automatic(enabled) {
    if (typeof enabled !== 'boolean') throw Error('自动备份选项无效');
    this.writeIndex({ ...this.index(), enabled });
    clearTimeout(this.timer);
    this.warning = '';
    if (enabled) {
      try { this.checkDaily(); }
      catch (error) { this.warning = error.message; }
      this.schedule(30 * 60 * 1000);
    }
    return this.status();
  }

  exportFile(file) {
    writeAtomic(file, JSON.stringify(this.store.exportBackup(), null, 2));
    return { ok: true, filePath: file };
  }

  plan(source) {
    const state = this.index();
    const point = state.points.find(p => p.id === source.id);
    if (!point && !source.file) throw Error('该还原点已不可用，请重新选择');
    const raw = point ? this.verify(point) : read(source.file, limits.total);
    const incoming = parse(raw);
    const snapshot = this.snapshot();
    const changes = backupChanges(this.store, incoming, true);
    const { current, bundle, absent } = snapshot;
    const rows = [], skipped = [];
    if (point) {
      // Local points capture the complete settings and optional file presence.
      // External v1/v2 backups retain their existing merge semantics.
      changes.settings = { ...incoming.settings };
      changes.sources = incoming.sources;
    }
    const safe = JSON.parse(JSON.stringify(changes, withoutSecrets));
    if (changes.settings) {
      const settings = changes.settings;
      for (const key of new Set([...Object.keys(current.settings), ...Object.keys(settings)])) {
        if (digest([current.settings[key]]) === digest([bundle.settings[key]]) &&
            digest([settings[key]]) === digest([safe.settings[key]])) continue;
        if (Object.hasOwn(current.settings, key)) settings[key] = current.settings[key];
        else delete settings[key];
      }
    }
    for (const key of Object.keys(changes)) {
      if (key !== 'settings' && (digest(current[key]) !== digest(bundle[key]) || digest(changes[key]) !== digest(safe[key]))) {
        skipped.push(labels[key]);
        delete changes[key];
        continue;
      }
      const remove = point?.absent.includes(key) && !absent.includes(key);
      if (!remove && digest(current[key]) === digest(changes[key])) {
        delete changes[key];
        continue;
      }
      rows.push(compare(key, current[key], changes[key]));
      if (remove) changes[key] = removeOptionalList;
    }
    if (Buffer.byteLength(JSON.stringify({ ...bundle, ...changes }, withoutSecrets)) > limits.file) {
      throw Error('恢复后将超过 16 MiB，无法创建后续还原点，原数据已保留');
    }
    const { exportedAt, ...stable } = current;
    return { state, point, snapshot, changes, rows, skipped, signature: digest([hash(raw), stable, absent]) };
  }

  preview(source, owner) {
    for (const [id, plan] of this.previews) if (plan.expires < this.now()) this.previews.delete(id);
    this.previews.delete(owner);
    const { point, rows, skipped, signature } = this.plan(source);
    const token = randomUUID();
    if (rows.length) this.previews.set(owner, { token, source, signature, expires: this.now() + 600000 });
    return { ok: true, token, rows, skipped,
      fileName: point ? undefined : path.basename(source.file),
      createdAt: point?.createdAt, kind: point?.kind };
  }

  restore(token, owner, beforeCommit) {
    const pending = this.previews.get(owner);
    if (!pending || pending.token !== token || pending.expires < this.now()) throw Error('恢复预览已过期，请重新预览');
    this.previews.delete(owner);
    const plan = this.plan(pending.source);
    if (plan.signature !== pending.signature) throw Error('备份或本地数据已变化，请重新预览');
    if (!fs.existsSync(this.dir)) fs.mkdirSync(this.dir, { mode: 0o700 });
    const point = this.savePoint(plan.state, 'before', plan.snapshot, () => {
      beforeCommit?.(Object.keys(plan.changes));
      this.store.commitFiles(plan.changes);
    });
    return { ok: true, restorePoint: point.id, changed:Object.keys(plan.changes) };
  }
}

module.exports = { BackupService, limits, retained, writeAtomic };
