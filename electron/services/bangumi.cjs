const BGM_USER_AGENT = 'AnimeBox/1.0';
const CACHE_TTL_MS = 60 * 60 * 1000;

async function fetchWeeklyCalendar(store, forceRefresh = false) {
  const cached = store.getCalendarCache();
  if (!forceRefresh && cached && cached.fetchedAt && Date.now() - cached.fetchedAt < CACHE_TTL_MS && Array.isArray(cached.days)) {
    return cached;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const resp = await fetch('https://api.bgm.tv/calendar', {
      headers: {
        'User-Agent': BGM_USER_AGENT,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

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
    store.saveCalendarCache(payload);
    return payload;
  } catch (err) {
    if (cached && Array.isArray(cached.days)) {
      return { ...cached, stale: true, error: err.message };
    }
    throw err;
  }
}

module.exports = { fetchWeeklyCalendar };
