const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');

const fields = ['favorites', 'history', 'animePrefs'];
const pending = store => path.join(store.dataDir, 'progress-pending.json');
const backup = store => path.join(store.dataDir, 'progress-backup.json');
const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');

function validate(data) {
  for (const key of fields) {
    const value = data?.[key];
    const valid = key === 'animePrefs'
      ? value && typeof value === 'object' && !Array.isArray(value)
      : Array.isArray(value) && value.every(row => row && typeof row.key === 'string');
    if (!valid) throw new Error('进度数据异常，已停止写入 ' + key);
  }
  return data;
}

function snapshot(store) {
  return validate(Object.fromEntries(fields.map(key => [
    key, JSON.parse(fs.readFileSync(store.files[key], 'utf8')),
  ])));
}

function readJournal(file) {
  const { payload, checksum } = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (payload?.version !== 1 || digest(payload) !== checksum) throw new Error('迁移备份校验失败');
  validate(payload.before);
  return payload;
}

// File names are fixed. A journal cannot supply a write path.
function writeState(store, data) {
  for (const key of fields) store._writeJson(store.files[key], data[key]);
}

function recover(store) {
  const file = pending(store);
  if (!fs.existsSync(file)) return;
  const { before } = readJournal(file);
  writeState(store, before);
  fs.unlinkSync(file);
}

function commit(store, before, after, change) {
  if (!isDeepStrictEqual(snapshot(store), before)) throw new Error('记录已变化，请重新预览');
  validate(after);
  const payload = { version: 1, before, change };
  const file = pending(store);
  if (fs.existsSync(file)) throw new Error('上次迁移未完成，请重启后恢复');
  store._writeJson(file, { payload, checksum: digest(payload) });
  try {
    writeState(store, after);
    // One atomic rename is the commit point. A crash before it implies rollback.
    fs.renameSync(file, backup(store));
  } catch (error) {
    try { recover(store); }
    catch {
      store.progressLocked = true;
      throw new Error('写入失败，已暂停进度写入。请检查磁盘空间并重启恢复');
    }
    throw new Error('迁移写入失败，已恢复原记录', { cause: error });
  }
}

function lastChange(store) {
  return fs.existsSync(backup(store)) ? readJournal(backup(store)) : null;
}

module.exports = { recover, snapshot, commit, lastChange, digest };
