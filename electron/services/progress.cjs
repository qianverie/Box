const { randomUUID } = require('node:crypto');
const { snapshot, commit, lastChange, digest } = require('./progressJournal.cjs');
const { media, workId, sourceKey } = require('./workIdentity.cjs');

const normalize = value => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
const routes = {
  video: ['sources:list', 'anime:searchAll', 'anime:details', 'animeItem'],
  comic: ['comic:sourcesList', 'comic:searchAll', 'comic:details', 'comicItem'],
  novel: ['novel:sourcesList', 'novel:searchAll', 'novel:details', 'novelItem'],
};

function chapterMatch(name, chapters) {
  const key = normalize(name);
  if (!key) return -1;
  const hits = chapters.map((c,i) => normalize(c.name) === key ? i : -1).filter(i => i >= 0);
  if (hits.length) return hits.length === 1 ? hits[0] : -1;
  // Only compare numbers for plain labels. Never strip volume/season/special suffixes.
  const number = s => normalize(s).match(/^(?:第|ep)?0*(\d+)(?:集|话|章|回)?$/)?.[1];
  const n = number(key);
  if (n == null) return -1;
  const matches = chapters.map((c,i) => number(c.name) === n ? i : -1).filter(i => i >= 0);
  return matches.length === 1 ? matches[0] : -1;
}

function records(state, key) {
  const pick = list => {
    const rows = list.filter(r => r.key === key);
    if (rows.length > 1) throw new Error('存在重复记录，已停止迁移');
    return rows[0] || null;
  };
  return { favorite: pick(state.favorites), history: pick(state.history), prefs: state.animePrefs[key] ?? null };
}

function validatePair(state, key, nextKey) {
  const from = records(state, key);
  const item = from.history || from.favorite;
  if (!item || !Object.hasOwn(routes, media(item)) || item.category === 'nsfw' ||
      (from.favorite && media(from.favorite) !== media(item))) throw new Error('原记录不存在或类型不一致');
  if (nextKey && Object.values(records(state, nextKey)).some(v => v !== null))
    throw new Error('目标已有记录或播放偏好，已保留两边的数据');
  return { ...from, item, type: media(item) };
}

function replace(state, key, nextKey, rows) {
  const next = structuredClone(state);
  for (const [list, field] of [['favorites','favorite'], ['history','history']]) {
    next[list] = next[list].map(r => r.key === key ? rows[field] : r);
  }
  if (rows.prefs !== null) {
    delete next.animePrefs[key];
    next.animePrefs[nextKey] = rows.prefs;
  }
  return next;
}

function undo(store, key) {
  const journal = lastChange(store);
  const change = journal?.change;
  if (!change || key !== change.to) throw new Error('没有可撤销的换源记录');
  const current = snapshot(store);
  validatePair(current, key, change.from);
  if (digest(records(current, key)) !== change.expected)
    throw new Error('换源后进度或收藏已变化，为避免覆盖已停止撤销');
  const old = records(journal.before, change.from);
  commit(store, current, replace(current, key, change.from, old), null);
}

async function timed(promise, ms) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('站点响应超时，原记录已保留')), ms);
    })]);
  } finally { clearTimeout(timer); }
}

function createProgress(store, invoke, timeout = 18000) {
  let session;
  function checked(token) {
    if (!session || token !== session.token || Date.now() > session.expires)
      throw new Error('预览已失效，请重新搜索');
    return session;
  }
  function current(s, key) {
    const state = snapshot(store);
    const pair = validatePair(state, s.key, key);
    if (digest(pair) !== s.signature) throw new Error('原记录已变化，请重新搜索');
    return { state, pair };
  }
  function source(type, id) {
    const list = invoke(routes[type][0]);
    const found = list.find(s => s.id === id && s.enabled !== false && s.category !== 'nsfw');
    if (!found) throw new Error('目标站已移除或停用');
    return found;
  }
  return {
    canUndo: key => {
      const change = lastChange(store)?.change;
      return !!change && change.to === key && change.expected === digest(records(snapshot(store), key));
    },
    undo: key => { undo(store, key); session = null; },
    async search({ key, query }) {
      const pair = validatePair(snapshot(store), key);
      const { item, type } = pair;
      const s = session = { key, type, token: randomUUID(), signature: digest(pair), expires: Date.now() + 600000 };
      const groups = await timed(invoke(routes[type][1], { keyword: String(query || item.title).trim(), scope: 'all' }), timeout);
      checked(s.token);
      const unique = new Map();
      for (const g of groups || []) for (const candidate of g.items || []) {
        const target = { ...candidate, sourceId: g.sourceId || candidate.sourceId, sourceName: g.sourceName || candidate.sourceName };
        const nextKey = sourceKey(type, target);
        if (key === nextKey || !target.title || !target.detailUrl || !target.sourceId || target.category === 'nsfw') continue;
        if (type === 'video' && item.category && target.category && item.category !== target.category) continue;
        unique.set(nextKey, target);
      }
      s.targets = [...unique.values()].sort((a,b) => Number(normalize(b.title) === normalize(item.title)) - Number(normalize(a.title) === normalize(item.title)));
      return {
        token: s.token, previous: pair.history?.episodeName || '', hasHistory: !!pair.history,
        candidates: s.targets.map(({ title, sourceName, sourceId, author, remarks }) => ({title, sourceName: sourceName || sourceId, author, remarks})),
      };
    },
    async preview({ token, index }) {
      const s = checked(token);
      const target = s.targets?.[index];
      if (!Number.isInteger(index) || !target) throw new Error('请选择新站点');
      const nextKey = sourceKey(s.type, target);
      const { pair } = current(s, nextKey);
      const src = source(s.type, target.sourceId);
      const sourceHash = digest(src);
      s.plan = null;
      const [, , channel, param] = routes[s.type];
      const detail = await timed(invoke(channel, {sourceId: src.id, [param]: target}), timeout);
      checked(token);
      if (!detail || detail.blocked || (detail.resolvedSourceId && detail.resolvedSourceId !== src.id))
        throw new Error('无法核实目标目录，请选择其他来源');
      const roads = s.type === 'video' ? detail.roads : [{ name: '', episodes: detail.chapters }];
      const lists = (roads || []).filter(r => r.episodes?.length);
      if (!lists.length) throw new Error('没有可用目录，请选择其他来源');
      const options = lists.map(r => ({ name: r.name || '', labels: r.episodes.map(c => c.name || '未命名'), match: chapterMatch(pair.history?.episodeName, r.episodes) }));
      const previewId = randomUUID();
      s.plan = { previewId, target, nextKey, lists, sourceHash };
      return { previewId, options, title: detail.title || target.title, author: detail.author || target.author,
        sameTitle: [target.title, detail.title || target.title].every(t => normalize(t) === normalize(pair.item.title)) };
    },
    async apply({ token, previewId, road, index }) {
      const s = checked(token);
      const plan = s.plan;
      if (!plan || previewId !== plan.previewId) throw new Error('请先核对目标目录');
      const { target, nextKey, lists } = plan;
      const list = lists[road], chapter = list?.episodes?.[index];
      if (!Number.isInteger(road) || !Number.isInteger(index) || !chapter) throw new Error('请选择对应章节');
      const { pair } = current(s, nextKey);
      const { item, type, history, favorite, prefs } = pair;
      const id = favorite?.workId || workId(item);
      const base = { key: nextKey, workId: id, mediaType: type, sourceId: target.sourceId,
        sourceName: target.sourceName || target.sourceId, detailUrl: target.detailUrl,
        title: target.title, cover: target.cover || item.cover, updatedAt: Date.now() };
      const rows = { prefs, history: null, favorite: favorite && { ...favorite, ...base } };
      if (rows.favorite && type === 'video') Object.assign(rows.favorite, {
        checkError: '', updateVia: '', totalEpisodes: list.episodes.length, latestEpisode: list.episodes.at(-1).name,
      });
      if (history) {
        const h = rows.history = { ...history, ...base, episodeName: chapter.name };
        if (type === 'video') {
          const stream = await timed(invoke('anime:resolveStream', {
            sourceId: target.sourceId, episode: chapter,
          }), timeout);
          if (!stream?.ok || !stream.playUrl) throw new Error('目标剧集无法解析，已保留原进度');
          Object.assign(h, { roadName: list.name, episodeIndex: index, episodeUrl: chapter.url });
        } else {
          h.chapterIndex = index;
          const result = await timed(invoke(type === 'comic' ? 'comic:pages' : 'novel:chapterContent',
            {sourceId: target.sourceId, chapter}), timeout);
          if (type === 'comic') {
            if (!result?.ok || !result.pages?.length) throw new Error('目标章节图片不可用');
            h.pageIndex = Math.min(Math.max(0, history.pageIndex || 0), result.pages.length - 1);
            h.currentTime = h.pageIndex + 1;
            h.duration = result.pages.length;
          } else {
            if (!result?.ok || !result.text?.trim()) throw new Error('目标章节正文为空');
            h.currentTime = index + 1;
            h.duration = list.episodes.length;
          }
        }
      }
      if (type !== 'video') {
        for (const row of [rows.favorite, rows.history]) if (row) {
          delete row.readingAlternates;
          delete row.readingVersion;
          row.author = target.author || '';
        }
      }
      if (checked(token).plan !== plan || digest(source(type, target.sourceId)) !== plan.sourceHash)
        throw new Error('目标配置已变化，请重新预览');
      const { state } = current(s, nextKey);
      const after = replace(state, s.key, nextKey, rows);
      commit(store, state, after, { from: s.key, to: nextKey, expected: digest(records(after, nextKey)) });
      session = null;
      return nextKey;
    },
  };
}

module.exports = { createProgress, chapterMatch };
