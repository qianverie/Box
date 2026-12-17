const fs = require('node:fs');
const path = require('node:path');
const { writeAtomic } = require('./backups.cjs');

const day = 86400000;
const ids = ['video', 'comic', 'novel', 'music', 'platforms', 'shared'];
const periods = new Set([-1, 0, 1, 7, 30]); // every start, manual only, or days
const partitions = {video:'persist:anime-browser', music:'persist:netease-login', platforms:'persist:media-platforms'};

function initialState(file) {
  let saved;
  try {
    const fileInfo = fs.lstatSync(file);
    if (fileInfo.isFile() && fileInfo.size < 32768) saved = JSON.parse(fs.readFileSync(file,'utf8'));
  } catch { /* No settings or a damaged file must never trigger an automatic clear. */ }
  const data = {};
  for (const id of ids) {
    const row = saved?.version === 1 && saved.items?.[id];
    const time = key => Number.isSafeInteger(row?.[key]) && row[key] > 0 && row[key] < 8640000000000000 - 30*day ? row[key] : 0;
    const since = time('since');
    data[id] = {
      enabled: id === 'platforms' || row?.enabled !== false,
      period: since && periods.has(row.period) ? row.period : 0,
      since, lastClear:time('lastClear'), failed:row?.failed === true,
    };
  }
  return data;
}

function httpCache(session, id) {
  if (id === 'shared') return session?.defaultSession;
  return partitions[id] ? session?.fromPartition(partitions[id]) : null;
}

// Browser partitions are only touched via the HTTP cache API. Cookies, storage,
// download files, media queues and library records are deliberately not inputs.
class CacheManager {
  constructor({dataDir, adapters, session, notify = () => {}, now = Date.now}) {
    this.file = path.join(dataDir,'cache-policy-v1.json');
    this.items = initialState(this.file);
    this.now = now;
    this.session = session;
    this.adapters = adapters;
    this.notify = notify;
    this.tail = Promise.resolve();
    for (const id of ids) adapters[id]?.setEnabled(this.items[id].enabled);
  }

  queue(action) {
    const task = this.tail.then(action);
    this.tail = task.catch(() => {});
    return task;
  }

  save(next) {
    writeAtomic(this.file,JSON.stringify({version:1,items:next}));
    this.items = next;
  }

  async measure() {
    return Promise.all(ids.map(async id => {
      const local = this.adapters[id];
      const [files, browser] = await Promise.allSettled([
        Promise.resolve().then(()=>local?.stats()),
        Promise.resolve().then(()=>httpCache(this.session,id)?.getCacheSize()),
      ]);
      const diskBytes = files.value?.diskBytes || 0;
      const memoryBytes = files.value?.memoryBytes || 0;
      const httpBytes = Math.max(0,browser.value || 0);
      const partial = files.status === 'rejected' || browser.status === 'rejected' || browser.value < 0;
      return {id, ...this.items[id], controllable:!!local, diskBytes, memoryBytes, httpBytes, partial};
    }));
  }

  status() { return this.queue(()=>this.measure()); }
  enabled(id) { return ids.includes(id) && this.items[id].enabled; }

  update({id, enabled, period} = {}) {
    return this.queue(async () => {
      if (!ids.includes(id) || (period === undefined && enabled === undefined) ||
          (period !== undefined && !periods.has(period)) ||
          (enabled !== undefined && (typeof enabled !== 'boolean' || !this.adapters[id]))) {
        throw Error('缓存设置无效');
      }
      const row = {...this.items[id]};
      if (period !== undefined && row.period !== period) {
        row.period = period;
        row.since = this.now();
      }
      if (enabled !== undefined) row.enabled = enabled;
      this.save({...this.items, [id]:row});
      this.adapters[id]?.setEnabled(row.enabled);
      this.notify({updated:id, enabled:row.enabled});
      return this.measure();
    });
  }

  async clearSelected(selected) {
    const changes = {};
    const failed = [];
    for (const id of selected) {
      const parts = await Promise.allSettled([
        Promise.resolve().then(()=>this.adapters[id]?.clear()),
        Promise.resolve().then(()=>httpCache(this.session,id)?.clearCache()),
      ]);
      const row = {...this.items[id], failed:parts.some(p=>p.status==='rejected')};
      if (row.failed) failed.push(id);
      else row.lastClear = row.since = this.now();
      changes[id] = row;
    }
    if (selected.length) {
      try { this.save({...this.items,...changes}); }
      finally { this.notify({cleared:selected}); }
    }
    return failed;
  }

  clear(id) {
    return this.queue(async () => {
      if (id !== 'all' && !ids.includes(id)) throw Error('未知缓存模块');
      const failed = await this.clearSelected(id === 'all' ? ids : [id]);
      return {failed, items:await this.measure()};
    });
  }

  sweep(startup = false) {
    return this.queue(() => {
      const now = this.now();
      const due = ids.filter(id => {
        const {period,since} = this.items[id];
        return (startup && period === -1) || (period > 0 && now - since >= period * day);
      });
      return this.clearSelected(due);
    });
  }

  start() {
    if (this.timer) return;
    this.sweep(true).catch(()=>{});
    this.timer = setInterval(()=>this.sweep().catch(()=>{}), 30*60_000);
    this.timer.unref?.();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }
}
module.exports = { CacheManager };
