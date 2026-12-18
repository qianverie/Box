const fs = require('node:fs');
const path = require('node:path');
const BGM_USER_AGENT = 'qianverie/Interlude/' + require('../../package.json').version + ' (https://github.com/qianverie/Box)';
const CACHE_TTL_MS = 60 * 60 * 1000;
const calendars = new WeakMap();

function getCalendarAdapter(store) {
  if (calendars.has(store)) return calendars.get(store);
  let enabled = true, generation = 0;
  const file = store.dataDir && path.join(store.dataDir, 'calendar-cache.json');
  function inspect() {
    if (!file) return;
    const directory = fs.lstatSync(store.dataDir);
    const info = fs.lstatSync(file, {throwIfNoEntry:false});
    if (!directory.isDirectory() || directory.isSymbolicLink() || file !== store.files?.calendar ||
        (info && (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1))) {
      throw Error('新番日历缓存路径不可用');
    }
    return info;
  }
  const cache = {
    get enabled() { return enabled; },
    read() {
      try { inspect(); return store.getCalendarCache(); }
      catch { return null; }
    },
    writer() {
      const ticket = generation;
      return value => {
        if (!enabled || generation !== ticket) return;
        try {
          inspect();
          if (file && fs.lstatSync(file + '.tmp', {throwIfNoEntry:false})) return;
          store.saveCalendarCache(value);
        } catch { /* Always deliver the live result if the cache is unavailable. */ }
      };
    },
    setEnabled(value) {
      if (enabled !== value) generation++;
      enabled = value;
    },
    stats() { return {diskBytes:inspect()?.size || 0}; },
    clear() {
      generation++;
      const info = inspect();
      if (!info) return;
      if (info.size > 4 * 1024 * 1024) throw Error('新番日历缓存格式异常');
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!Number.isFinite(data?.fetchedAt) || !Array.isArray(data?.days)) throw Error('新番日历缓存格式异常');
      fs.unlinkSync(file);
    },
  };
  calendars.set(store,cache);
  return cache;
}

async function fetchWeeklyCalendar(store, forceRefresh = false) {
  const cache = getCalendarAdapter(store);
  const cached = cache.read();
  if (!forceRefresh && cached && cached.fetchedAt && Date.now() - cached.fetchedAt < CACHE_TTL_MS && Array.isArray(cached.days)) {
    return cached;
  }

  const save = cache.writer();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const resp = await fetch('https://api.bgm.tv/calendar', {
      headers: {
        'User-Agent': BGM_USER_AGENT,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    if (!resp.ok) {
      throw new Error(`Bangumi API HTTP ${resp.status}`);
    }

    const raw = await resp.json();
    const days = (Array.isArray(raw) ? raw : []).map((day) => ({
      weekday: {
        id: day.weekday?.id ?? 0,
        cn: day.weekday?.cn || '',
        en: day.weekday?.en || '',
        ja: day.weekday?.ja || '',
      },
      items: (day.items || []).map((item) => ({
        id: item.id,
        name: item.name || '',
        nameCn: item.name_cn || item.name || '',
        cover:
          item.images?.large ||
          item.images?.common ||
          item.images?.medium ||
          item.images?.small ||
          '',
        score: item.rating?.score || null,
        ratingCount: item.rating?.total || 0,
        rank: item.rank || null,
        airDate: item.air_date || '',
        url: item.url || `https://bgm.tv/subject/${item.id}`,
      })),
    }));

    const payload = { fetchedAt: Date.now(), days, stale: false };
    save(payload);
    return cache.enabled ? payload : {...payload,cacheState:'disabled'};
  } catch (err) {
    if (cached && Array.isArray(cached.days)) {
      return { ...cached, stale: true, error: err.message };
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { fetchWeeklyCalendar, getCalendarAdapter };
