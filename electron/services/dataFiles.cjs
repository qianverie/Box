const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { validatePlatforms } = require('./platformSites.cjs');

const extraLists = ['comicSources','novelSources','musicSources','platforms','iptvSources','musicPlaylists'];
const backupFields = ['sources','favorites','history','settings','animePrefs',...extraLists];
// Internal restore points can put optional lists back to their original
// absent state. This sentinel cannot be supplied by an imported JSON file.
const removeOptionalList = Symbol('remove optional list');
const transactional = new Set([...backupFields,'sourceMaintenance','ruleBackup','novelRuleBackup','comicRuleBackup']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const named = row => object(row) && typeof row.key === 'string' && !!row.key.trim();

function valid(key, value) {
  if (key === 'favorites' || key === 'history') return Array.isArray(value) && value.every(named);
  if (key === 'settings') return object(value) &&
    (value.customBlockDomains === undefined || Array.isArray(value.customBlockDomains) && value.customBlockDomains.every(s=>typeof s==='string')) &&
    (value.downloadDir === undefined || typeof value.downloadDir === 'string');
  if (key === 'animePrefs') return object(value) && Object.values(value).every(object);
  if (key === 'downloads') return Array.isArray(value) && value.every(row => object(row) && typeof row.id === 'string' && typeof row.status === 'string');
  if (key === 'sources' || extraLists.includes(key)) return Array.isArray(value) && value.every(object);
  return true;
}

function backupChanges(store, data, fromFile) {
  // Older in-process callers can seed only their library. Picked files must identify the app.
  if (!object(data) || !backupFields.some(k => Object.hasOwn(data,k)) ||
      ((fromFile || Object.hasOwn(data,'app')) && data.app !== 'anime-box') ||
      ((fromFile || Object.hasOwn(data,'version')) && ![1,2].includes(data.version)) ||
      (fromFile && (!Array.isArray(data.favorites) || !Array.isArray(data.history)))) {
    throw Error('无法识别 Interlude 备份或备份版本不受支持，未更改数据');
  }
  const changes = {};
  for (const key of backupFields) {
    if (!Object.hasOwn(data,key)) continue;
    const value = data[key];
    if (!valid(key,value) || (key === 'sources' && !value.every(s => typeof s.id === 'string' && s.id))) {
      throw Error('备份中的 ' + key + ' 格式异常，未更改数据');
    }
    if (key === 'sources' && !value.length) continue;
    if (key === 'platforms') changes[key] = validatePlatforms(value);
    else if (key === 'settings') changes[key] = { ...store.getSettings(), ...value };
    else changes[key] = key === 'history' ? value.slice(0,150) : value;
  }
  return changes;
}

function readData(file, key, fallback) {
  let raw;
  try { raw = fs.readFileSync(file); }
  catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error; // Permission and I/O failures must never look like an empty library.
  }
  try {
    const value = JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, ''));
    if (valid(key,value)) return value;
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
  }
  // Preserve the original bytes before the next write, including truncated UTF-8.
  const saved = file + '.' + randomUUID() + '.damaged';
  fs.renameSync(file, saved);
  console.warn('数据格式异常，已单独保留原文件', path.basename(saved));
  return fallback;
}

// Imports and rule upgrades are synchronous in the main process. Copy original files
// first so rollback needs only same-volume renames, even if the disk fills up.
const marker = store => path.join(store.dataDir,'data-pending.json');
const original = (file,id) => file + '.' + id + '.restore';
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function recoverFiles(store) {
  const pending = marker(store);
  if (!fs.existsSync(pending)) return;
  const { id, before } = JSON.parse(fs.readFileSync(pending,'utf8'));
  if (!/^[a-f0-9-]{36}$/.test(id) || !object(before)) throw Error('数据恢复清单损坏');
  const entries = Object.entries(before);
  for (const [key,digest] of entries) {
    if (!transactional.has(key)) throw Error('未知的数据文件');
    if (digest === null) continue;
    const file = store.files[key], copy = original(file,id);
    if (hash(fs.existsSync(copy) ? copy : file) !== digest) throw Error('原文件校验失败，已暂停恢复');
  }
  for (const [key,digest] of entries) {
    const file = store.files[key], copy = original(file,id);
    if (digest === null) fs.rmSync(file,{force:true});
    else if (fs.existsSync(copy)) fs.renameSync(copy,file);
  }
  fs.unlinkSync(pending);
}

function commitFiles(store, changes) {
  const pending = marker(store);
  if (store.progressLocked || store.dataLocked || fs.existsSync(pending)) throw Error('上次写入未完成，请重启后再试');
  const before = {}, id = randomUUID(), copies = [];
  const network = store.networkSettings;
  try {
    for (const key of Object.keys(changes)) {
      if (!transactional.has(key)) throw Error('未知的数据文件');
      const file = store.files[key];
      // A write-only import may be the first operation to encounter a corrupt file.
      if (key !== 'ruleBackup') readData(file,key,null);
      if (!fs.existsSync(file)) { before[key] = null; continue; }
      const copy = original(file,id);
      fs.copyFileSync(file,copy,fs.constants.COPYFILE_EXCL);
      copies.push(copy);
      before[key] = hash(copy);
    }
    store._writeJson(pending,{id,before});
    for (const [key,value] of Object.entries(changes)) {
      if (value === removeOptionalList && extraLists.includes(key)) fs.rmSync(store.files[key], { force: true });
      else store._writeJson(store.files[key],value);
    }
    fs.unlinkSync(pending); // Commit point. A restart before this line restores the old set.
  } catch (error) {
    store.networkSettings = network;
    try { recoverFiles(store); }
    catch (failure) {
      store.dataLocked = true;
      throw Error('恢复未完成，已暂停写入。请检查磁盘后重启', {cause:failure});
    }
    throw error;
  } finally {
    if (!fs.existsSync(pending)) for (const copy of copies) {
      try { fs.rmSync(copy,{force:true}); } catch { /* stale copies are never replayed */ }
    }
  }
}
module.exports = {
  readData, backupChanges, recoverFiles, commitFiles,
  backupFields, extraLists, removeOptionalList, validDataFile: valid,
};
