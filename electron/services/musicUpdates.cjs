const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {writeAtomic} = require('./backups.cjs');
const {mediaUrl, songId} = require('./neteaseMedia.cjs');
const {neteaseRequest, neteaseId, requireAccountOwner, verifyMusicAccount, wrapImg} = require('./musicNetease.cjs');
const {fetchMusicCatalog, fetchNeteaseArtistAlbums, normalizeTrack, requestPlaylist} = require('./musicCatalog.cjs');

const JOB_LIMIT = 12;
const HISTORY_LIMIT = 200;
const SONG_PREVIEW = 8;
const hash = value => createHash('sha256').update(value).digest('hex');
const plain = value => typeof value === 'string' ? value.trim() : '';
const normalized = value => plain(value).normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, '');
const number = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : 0;

// Zero is an explicit empty playlist. Treat omitted or malformed counters
// separately so an incomplete response cannot reset the last good baseline.
function trackCount(value) {
  if (typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value)) value = Number(value);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function keywordOf(input) {
  const keyword = plain(input);
  if (!normalized(keyword) || [...keyword].length > 100 || /[\x00-\x1f\x7f]/.test(keyword)) {
    throw Error('请输入 1 至 100 个字符的动画名称');
  }
  return keyword;
}

function isSoundtrack(keyword, item) {
  const fields = [item.name, item.title, item.album].filter(Boolean);
  const title = fields.join(' ').normalize('NFKC');
  const marker = /(?:^|[^a-z])(?:o\.?s\.?t|op|ed|bgm)(?:\d+)?(?:$|[^a-z])|sound\s*track|原[声聲]|主[题題][曲歌]|片[头頭尾]曲|插曲|サウンドトラック|オープニング|エンディング/i;
  const needle = normalized(keyword);
  // Keep Latin word boundaries: "One" must not match "Someone OST".
  const words = s => ' ' + plain(s).normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim() + ' ';
  const matches = /^[a-z0-9]+$/.test(needle)
    ? fields.some(s => words(s).includes(words(keyword)))
    : fields.some(s => normalized(s).includes(needle));
  return marker.test(title) && matches &&
    !/(?:翻唱|同人|二创|混剪|非官方|\bcover\b)/i.test(title);
}

function load(file, owner) {
  try {
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (state?.version !== 1 || state.owner !== owner || !Number.isSafeInteger(state.round) ||
        !state.sources || Array.isArray(state.sources) || typeof state.sources !== 'object' ||
        !state.offsets || !['artist','playlist'].every(k => state.offsets[k] === null ||
          Number.isSafeInteger(state.offsets[k]) && state.offsets[k] >= 0) ||
        !Array.isArray(state.items) || !Array.isArray(state.recent)) throw Error();
    for (const [key, source] of Object.entries(state.sources)) {
      if (source?.key !== key || !['artist','playlist','ost'].includes(source.kind) ||
          typeof source.name !== 'string' ||
          (source.kind === 'ost' ? key !== 'ost:' + hash(normalized(source.name)) : !neteaseId(source.id))) {
        throw Error();
      }
    }
    return state;
  } catch (error) {
    if (error.code !== 'ENOENT') throw Error('新作追踪记录无法读取，原文件已保留');
    return {
      version:1, owner, sources:{}, items:[], recent:[],
      round:0, offsets:{artist:null, playlist:null}, checked:0, partial:false, lastCheck:0,
    };
  }
}

function waiting(state) {
  return Object.values(state.sources).filter(s =>
    (s.kind === 'ost' || s.seen === state.round) && s.done !== state.round);
}

function pending(state) {
  // Each directory with another page counts as one until its contents are known.
  return waiting(state).length + Object.values(state.offsets).filter(n => n != null).length;
}

function present(state, proxy) {
  const items = state.items.map(record => {
    const item = {...record, cover:wrapImg(record.cover, proxy)};
    if (item.track) item.track = {...item.track, cover:item.cover};
    return item;
  });
  return {
    items, keywords:Object.values(state.sources).filter(s => s.kind === 'ost').map(s => s.name),
    unread:items.filter(item => item.new).length, lastCheck:state.lastCheck,
    checked:state.checked, partial:state.partial, pending:pending(state),
  };
}

// Read at most one page per directory per call. Prune old subscriptions only
// after reaching the end of a complete pass, never on a failed or stale page.
async function directory(state, kind, auth, read) {
  const offset = state.offsets[kind];
  if (offset == null) return;
  const artist = kind === 'artist';
  const limit = artist ? 100 : 60;
  const result = await read(() => artist
    ? neteaseRequest('/weapi/artist/sublist', {offset, limit, total:true}, auth.cookie)
    : neteaseRequest('/weapi/user/playlist', {uid:Number(auth.profile.userId), offset, limit, includeVideo:false}, auth.cookie));
  const page = artist ? result.data : result.playlist;
  if (!Array.isArray(page) || page.some(row => !neteaseId(row?.id)) ||
      new Set(page.map(row => String(row.id))).size !== page.length) throw Error('追踪列表无效');
  const end = offset + page.length;
  const more = result.hasMore ?? result.more ?? (result.count == null ? page.length === limit : end < result.count);
  if (!page.length && more) throw Error('追踪列表未完整返回');
  const signature = hash(page.map(row => row.id).join(','));
  if (offset && state.pages?.[kind] === signature) throw Error('网易云重复返回同一页');
  state.pages[kind] = signature;
  const selected = artist ? page : page.filter(p => p.subscribed === true &&
    String(p.creator?.userId || p.userId) !== String(auth.profile.userId));
  const rows = selected.map(row => {
    const id = String(row.id), key = kind + ':' + id;
    const source = {...state.sources[key], kind, key, id, seen:state.round, name:plain(row.name)};
    if (!artist) {
      const updated = number(row.trackUpdateTime) || number(row.trackNumberUpdateTime);
      source.expectedCount = trackCount(row.trackCount);
      source.stamp = updated && source.expectedCount !== null ? updated + ':' + source.expectedCount : '';
      if (source.stamp && source.stamp === source.synced) source.done = state.round;
    }
    return source;
  });
  if (artist && more && rows.every(s => state.sources[s.key]?.seen === state.round)) throw Error('关注列表重复');
  for (const source of rows) state.sources[source.key] = source;
  state.offsets[kind] = more ? end : null;
  if (!more) {
    for (const source of Object.values(state.sources)) {
      if (source.kind === kind && source.seen !== state.round) delete state.sources[source.key];
    }
  }
}

function card(kind, item, source, reason, time) {
  const url=mediaUrl(item.rawCover || item.cover);
  const cover=/^https:\/\/p\d+[a-z]?\.music\.126\.net\/[\w\-=/]+\.(?:jpg|jpeg|png|webp)$/i.test(url)?url:'';
  const {id,title,artist,artists,album,albumId,durationSec,sourceId,provider}=item;
  return {
    key:kind + ':' + item.id, kind, id:String(item.id), source:source.kind,
    name:plain(item.title || item.name), artist:plain(item.artist), reason, time, new:true,
    cover, publishTime:number(item.publishTime),
    ...(kind === 'song' && {track:{id,title,artist,artists,album,albumId,durationSec,sourceId,provider}}),
  };
}

async function releases(source, auth, read, now) {
  let found;
  if (source.kind === 'artist') {
    const page = await read(() => fetchNeteaseArtistAlbums({id:source.id, limit:20}, null, auth));
    found = page.items.map(album => card('album', album, source,
      source.name + (album.trackCount === 1 ? ' 发布了新单曲' : ' 发布了新专辑'), now));
  } else {
    found = [];
    for (const kind of ['album','song']) {
      // Explicit keywords only. Do not send a viewing history or a login to search.
      const page = await read(() => fetchMusicCatalog({kind, query:source.name, limit:30}, null, null));
      for (const row of page.items) {
        if (isSoundtrack(source.name, row)) {
          found.push(card(kind, row, source, '《' + source.name + '》原声与主题曲', now));
        }
      }
    }
  }
  found = found.filter(item => item.publishTime <= now);
  const known = new Set(source.ids || []);
  const latest = source.dates || {album:source.latest||0, song:0};
  const additions = found.filter(item => source.ids && !known.has(item.key) &&
    (!item.publishTime || item.publishTime >= (latest[item.kind]||0)));
  for (const item of additions) {
    if (!item.publishTime) item.reason = source.kind==='ost' ? '《'+source.name+'》新匹配' : source.name+' · 新收录';
  }
  // Retain a larger window than a single result page so re-ranking is not a release.
  source.ids = [...new Set([...found.map(item => item.key), ...known])].slice(0, 240);
  for (const item of found) latest[item.kind] = Math.max(latest[item.kind]||0,item.publishTime);
  source.dates = latest;
  return additions;
}

async function playlistChanges(source, auth, read, now) {
  const expected = trackCount(source.expectedCount ?? source.stamp?.split(':')[1]);
  if (expected === null) throw Error('歌单曲目数量无效');
  const raw = await read(() => requestPlaylist(source.id, auth.cookie, 1));
  if (!Array.isArray(raw.trackIds) || trackCount(raw.trackCount) !== expected || raw.trackIds.length !== expected) {
    throw Error('歌单曲目未完整载入');
  }
  const ids = Array.from(raw.trackIds,row => neteaseId(row?.id ?? row));
  if (ids.some(id => !id) || new Set(ids).size !== ids.length) throw Error('歌单曲目编号无效');
  const before = new Set(source.ids?.split(','));
  const added = source.ids === undefined ? [] : ids.filter(id => !before.has(id));
  const items = [];
  if (added.length) {
    const sample = added.slice(0, SONG_PREVIEW);
    const c = JSON.stringify(sample.map(id => ({id:Number(id)})));
    const details = await read(() => neteaseRequest('/weapi/v3/song/detail', {c}, auth.cookie));
    if (!Array.isArray(details.songs)) throw Error('暂时无法读取新增曲目');
    const byId = new Map(details.songs.filter(s => songId(s) && plain(s.name)).map(s => [String(s.id), s]));
    for (const id of sample) {
      const row = byId.get(id);
      if (!row) continue;
      const track = normalizeTrack(row, 'netease-web', source.name, 'netease');
      items.push({...card('song', track, source, '收藏歌单「' + source.name + '」新增', now),
        playlistId:source.id, playlistName:source.name});
    }
    if (items.length < added.length) {
      const summary = card('playlist', {id:source.id, name:source.name, cover:raw.coverImgUrl,
        artist:raw.creator?.nickname}, source, '收藏歌单新增 ' + added.length + ' 首歌曲', now);
      summary.key += ':' + hash(added.join(',')).slice(0, 16);
      items.push(summary);
    }
  }
  source.ids = ids.join(',');
  source.synced = source.stamp;
  return items;
}

// Interleave sources so a large subscription list cannot starve another category.
function jobs(state) {
  const available = waiting(state);
  const groups = ['ost','playlist','artist'].map(kind => available.filter(s => s.kind === kind));
  const selected = [];
  for (let i = 0; i < available.length && selected.length < JOB_LIMIT && selected.length < available.length; i++) {
    for (const group of groups) {
      if (group[i] && selected.length < JOB_LIMIT) selected.push(group[i]);
    }
  }
  return selected;
}

async function refresh(state, auth, checkCurrent) {
  let fatal, failures = 0, halted = false;
  const guard = () => {
    if (fatal) throw fatal;
    try { checkCurrent?.(); }
    catch (error) { fatal = error; throw error; }
  };
  const now = Date.now();
  const stopped = () => halted || failures >= 3 || Date.now() - now > 25000;
  const read = async task => {
    guard();
    if (stopped()) throw Error('本次检查已暂停');
    const result = await task();
    guard();
    return result;
  };
  await read(() => verifyMusicAccount(auth, guard));
  if (!state.round || pending(state) === 0) {
    state.round++;
    state.offsets = {artist:0, playlist:0};
    state.pages = {};
    state.partial = false;
  }
  state.pages ??= {};
  state.checked = 0;
  function failed(error) {
    guard();
    if ([301,401].includes(error.status)) {
      fatal = error;
      throw error;
    }
    if (error.status === 429) halted = true;
    state.partial = true;
    failures++;
  }
  await Promise.all(['artist','playlist'].map(async kind => {
    try { await directory(state, kind, auth, read); }
    catch (error) {
      failed(error);
      state.offsets[kind] = null;
    }
  }));

  const queue = jobs(state), additions = [];
  let index = 0;
  async function worker() {
    while (!stopped() && index < queue.length) {
      const position = index++, source = queue[position];
      try {
        const scan = source.kind === 'playlist' ? playlistChanges : releases;
        additions[position] = await scan(source, auth, read, now);
        state.checked++;
      } catch (error) {
        failed(error);
      }
      source.done = state.round;
    }
  }
  await Promise.all([worker(), worker()]);
  guard();
  if (stopped() && pending(state)) state.partial = true;
  const seen = new Set(state.recent);
  const fresh = additions.flat().filter(item => {
    if (seen.has(item.key)) return false;
    seen.add(item.key);
    return true;
  });
  state.items = [...fresh, ...state.items].slice(0, HISTORY_LIMIT);
  state.recent = [...fresh.map(item => item.key), ...state.recent].slice(0, HISTORY_LIMIT * 5);
  state.lastCheck = Date.now();
}

function changeLocal(state, {action, keyword, id}) {
  if (action === 'read') {
    if (id !== undefined && (!plain(id) || !state.items.some(row => row.key === id))) {
      throw Error('这条更新已不存在，请刷新');
    }
    for (const row of state.items) {
      if (id === undefined || row.key === id) row.new = false;
    }
    return;
  }
  const name = keywordOf(keyword);
  const key = 'ost:' + hash(normalized(name));
  if (action === 'follow') {
    state.sources[key] ??= {key, kind:'ost', name};
  } else {
    delete state.sources[key];
  }
}

function createMusicUpdates(store, proxy) {
  const queues = new Map();
  async function run(params, auth, checkCurrent) {
    const action = params?.action;
    if (!['list','refresh','read','follow','unfollow'].includes(action)) throw Error('不支持此追踪操作');
    const owner = hash('music-updates:' + requireAccountOwner(auth, params.userId));
    checkCurrent?.();
    const file = path.join(store.dataDir, 'music-updates-' + owner + '.json');
    // A listing is always local and need not wait for a pending scan.
    if (action === 'list') return present(load(file, owner), proxy);
    const previous = queues.get(owner);
    if (action === 'refresh' && previous?.action === 'refresh') {
      const result = await previous.task;
      checkCurrent?.();
      return result;
    }
    const task = Promise.resolve(previous?.task).catch(() => {}).then(async () => {
      checkCurrent?.();
      const state = load(file, owner);
      if (action === 'refresh') await refresh(state, auth, checkCurrent);
      else changeLocal(state, params);
      checkCurrent?.();
      if (store.dataLocked) throw Error('数据写入已暂停，请重启后再试');
      try { writeAtomic(file, JSON.stringify(state)); }
      catch { throw Error('新作追踪未保存，请检查磁盘空间'); }
      return present(state, proxy);
    });
    queues.set(owner, {action, task});
    try { return await task; }
    finally { if (queues.get(owner)?.task === task) queues.delete(owner); }
  }
  return {run};
}

module.exports = {createMusicUpdates};
