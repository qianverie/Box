const { songId, mediaUrl, coverUrl } = require('./neteaseMedia.cjs');
const {
  NETEASE_BASE, fetchJson, buildCookieHeader, neteaseRequest, neteaseError,
  wrapImg, neteaseId, requireId, requireAccountOwner, verifyMusicAccount,
} = require('./musicNetease.cjs');

const text = value => typeof value === 'string' ? value.trim() : '';
const rows = value => Array.isArray(value) ? value : [];
const count = value => Number.isSafeInteger(Number(value)) && value > 0 ? Number(value) : 0;
const named = item => neteaseId(item?.id) && text(item?.name);

function credits(raw) {
  const list = rows(raw.ar).length ? raw.ar : rows(raw.artists).length ? raw.artists : [raw.artist];
  return list.map(person => ({
    id:neteaseId(person?.id), name:text(person?.name ?? person),
  })).filter(person => person.name);
}

function normalizeTrack(raw, sourceId, sourceName, provider, streamProxy = null) {
  const artists = credits(raw);
  const album = raw.al || raw.album;
  const albumId = neteaseId(album?.id || raw.albumId);
  const mvId = neteaseId(raw.mv || raw.mvid || raw.mvId);
  const cover = mediaUrl(album?.picUrl) || coverUrl(raw.rawCover || raw.cover);
  const picId = raw.pic_id || album?.pic_str || album?.pic || raw.picId;
  const duration = count(raw.dt || raw.duration);
  const fee = count(raw.fee ?? raw.privilege?.fee);
  const id = neteaseId(raw.id);
  return {
    id, title:text(raw.name) || text(raw.title) || '未知曲目',
    artist:artists.map(person => person.name).join(' / ') || '未知歌手', artists,
    album:text(album?.name ?? album), albumId, ...(mvId && {mvId}),
    ...(count(raw.publishTime || album?.publishTime) && {publishTime:count(raw.publishTime || album?.publishTime)}),
    picId:picId ? String(picId) : '',
    cover:wrapImg(cover, streamProxy), rawCover:cover,
    urlId:id, lyricId:id, durationSec:duration ? Math.round(duration / 1000) : count(raw.durationSec),
    fee, vipOnly:fee === 1 || raw.vipOnly === true,
    reason:text(raw.reason) || text(raw.recommendReason),
    sourceId, sourceName, provider,
  };
}

function tracksFor(songs, title, proxy) {
  return rows(songs).filter(s => named(s) && songId(s))
    .map(s => normalizeTrack(s, 'netease-web', title, 'netease', proxy));
}

// Restored queues contain no live proxy URLs. Rebind known public artwork
// locally and use one anonymous metadata request for older saved songs.
async function fetchTrackCovers(entries, proxy) {
  if (!Array.isArray(entries) || entries.length > 200) throw Error('封面请求无效');
  const byId = new Map();
  for (const entry of entries) {
    const id = songId(entry);
    if (!id || entry.requiresSearch || byId.get(id)) continue;
    const ref = entry.coverRef;
    const known = typeof ref === 'string' && ref.length <= 512 &&
      /^p\d+[a-z]?\.music\.126\.net\/(?:[\w-]+={0,2}\/)*[\w-]+\.(?:jpg|jpeg|png|webp)$/i.test(ref);
    byId.set(id, known ? 'https://' + ref : '');
  }
  const missing = [...byId].filter(([,url])=>!url).map(([id])=>({id:Number(id)}));
  if (missing.length) {
    try {
      const data = await neteaseRequest('/weapi/v3/song/detail', {c:JSON.stringify(missing)}, '', {retryTimeout:true});
      for (const song of rows(data.songs)) {
        const id = songId(song);
        if (byId.get(id) !== '') continue;
        byId.set(id,mediaUrl(song.al?.picUrl || song.album?.picUrl));
      }
    } catch { /* Existing covers are still usable offline. */ }
  }
  return [...byId].filter(([,url])=>url).map(([id,rawCover])=>({
    id, rawCover, cover:wrapImg(rawCover,proxy),
  }));
}

function artistItem(raw, proxy) {
  return {
    id:String(raw.id), name:raw.name, artist:raw.name,
    cover:wrapImg(raw.picUrl || raw.img1v1Url || raw.cover, proxy),
    description:text(raw.briefDesc) || text(raw.description),
    albumSize:count(raw.albumSize), musicSize:count(raw.musicSize),
    ...(typeof raw.followed === 'boolean' && {saved:raw.followed}),
  };
}

function albumItem(raw, proxy) {
  const artists = credits(raw);
  return {
    id:String(raw.id), name:raw.name,
    artist:artists.map(person => person.name).join(' / '), artists,
    cover:wrapImg(raw.picUrl || raw.blurPicUrl, proxy),
    publishTime:count(raw.publishTime), description:text(raw.description) || text(raw.briefDesc),
    trackCount:count(raw.size),
    ...(typeof raw.isSub === 'boolean' && {saved:raw.isSub}),
  };
}

function playlistItem(raw, proxy) {
  const creator = text(raw.creator?.nickname) || '网易云音乐';
  return {
    id:String(raw.id), name:text(raw.name) || '网易云歌单',
    cover:wrapImg(raw.coverImgUrl || raw.picUrl, proxy), description:text(raw.description),
    trackCount:count(raw.trackCount), playCount:count(raw.playCount),
    creator, artist:creator, creatorId:neteaseId(raw.creator?.userId || raw.userId),
    creatorAvatar:wrapImg(raw.creator?.avatarUrl, proxy),
    subscribed:raw.subscribed === true, specialType:count(raw.specialType), privacy:count(raw.privacy),
  };
}

const catalogTypes = {
  song: { type:1, key:'songs' },
  album: { type:10, key:'albums', map:albumItem },
  artist: { type:100, key:'artists', map:artistItem },
  playlist: { type:1000, key:'playlists', map:playlistItem },
};

function checkPage(offset, limit) {
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw Error('搜索分页参数无效');
  }
}

async function fetchMusicCatalog(params, proxy, auth) {
  const {kind = 'song', query, offset = 0, limit = 20} = params || {};
  if (typeof kind !== 'string' || !Object.hasOwn(catalogTypes, kind)) throw Error('暂不支持这种搜索类型');
  checkPage(offset, limit);
  const keyword = text(query);
  if (!keyword) return {items:[], total:0, more:false};
  const {type, key, map} = catalogTypes[kind];
  const search = new URLSearchParams({s:keyword, type, limit, offset});
  const headers = { Referer:NETEASE_BASE + '/' };
  if (auth?.cookie) headers.Cookie = buildCookieHeader(auth.cookie);
  let data;
  try {
    data = await fetchJson(NETEASE_BASE + '/api/cloudsearch/pc?' + search, headers);
  } catch (error) {
    throw neteaseError(error?.status, '无法连接网易云搜索，请检查网络后重试');
  }
  if (Number(data?.code) !== 200) throw neteaseError(Number(data?.code), '网易云搜索暂不可用，请稍后重试');
  const page = rows(data.result?.[key]);
  const items = map
    ? page.filter(named).map(raw => map(raw, proxy))
    : tracksFor(page, '网易云音乐', proxy);
  const available = data.result?.[kind + 'Count'];
  const total = available == null ? offset + page.length : count(available);
  const more = available == null ? page.length === limit : page.length > 0 && offset + page.length < total;
  return {items, total, more};
}

// A single-item status request must distinguish "unknown" from "not saved".
async function fetchSavedMusic(params, proxy, auth, checkCurrent) {
  const {kind, userId, id, offset = 0, limit = 20} = params || {};
  requireAccountOwner(auth, userId);
  if (!['artist','album'].includes(kind)) throw Error('请选择收藏专辑或关注歌手');
  const isAlbum = kind === 'album';
  const target = id === undefined ? '' : requireId(id, isAlbum ? '专辑' : '歌手');
  if (!target) checkPage(offset, limit);
  await verifyMusicAccount(auth, checkCurrent);
  if (target) {
    const path = isAlbum ? '/weapi/album/detail/dynamic' : '/weapi/artist/detail/dynamic';
    const data = await neteaseRequest(path, {id:Number(target)}, auth.cookie);
    checkCurrent?.();
    const saved = isAlbum ? data.isSub : data.followed;
    if (typeof saved !== 'boolean') throw Error('网易云未返回收藏或关注状态，请刷新重试');
    return {saved};
  }
  const path = isAlbum ? '/weapi/album/sublist' : '/weapi/artist/sublist';
  const result = await neteaseRequest(path, {offset, limit, total:true}, auth.cookie);
  checkCurrent?.();
  if (!Array.isArray(result.data)) throw Error('未能读取网易云收藏列表，请稍后重试');
  const map = isAlbum ? albumItem : artistItem;
  const items = result.data.filter(named).map(raw => ({...map(raw, proxy), saved:true}));
  const end = offset + result.data.length;
  const total = result.count == null ? end : count(result.count);
  const more = result.hasMore ?? result.more ?? (result.count == null ? result.data.length === limit : end < total);
  return {items, total, more:more === true && result.data.length > 0};
}

async function fetchNeteaseArtistAlbums(params, proxy, auth) {
  const {offset = 0, limit = 100} = params || {};
  const id = requireId(params?.id, '歌手');
  checkPage(offset, limit);
  const data = await neteaseRequest('/weapi/artist/albums/' + id, {limit, offset, total:true}, auth?.cookie);
  if (!Array.isArray(data.hotAlbums) || (data.artist?.id && String(data.artist.id) !== id)) {
    throw Error('无法核对网易云歌手专辑');
  }
  const items = data.hotAlbums.filter(named).map(album => albumItem(album, proxy));
  const more = data.more == null ? data.hotAlbums.length === limit : data.more === true;
  return {items, more:more && items.length > 0};
}

async function fetchNeteaseArtistDetail(input, proxy, auth) {
  const id = requireId(input, '歌手');
  const [detail, releases] = await Promise.all([
    neteaseRequest('/weapi/v1/artist/' + id, {}, auth?.cookie),
    fetchNeteaseArtistAlbums({id}, proxy, auth).catch(() => null),
  ]);
  if (!named(detail.artist) || String(detail.artist.id) !== id) throw Error('无法核对网易云歌手信息');
  const artist = artistItem(detail.artist, proxy);
  return {
    artist, tracks:tracksFor(detail.hotSongs, artist.name, proxy),
    albums:releases?.items || [], albumsMore:releases?.more ?? true,
    ...(!releases && {albumsError:'歌手专辑暂时无法读取，请重试'}),
  };
}

async function fetchNeteaseAlbumDetail(input, proxy, auth) {
  const id = requireId(input, '专辑');
  const data = await neteaseRequest('/weapi/v1/album/' + id, {}, auth?.cookie);
  if (!named(data.album) || String(data.album.id) !== id) throw Error('无法核对网易云专辑信息');
  const album = albumItem(data.album, proxy);
  const songs = rows(data.songs || data.album.songs);
  const tracks = tracksFor(songs, album.name, proxy);
  album.trackCount = Math.max(album.trackCount, songs.length);
  album.loadedCount = tracks.length;
  album.missingCount = album.trackCount - tracks.length;
  for (const track of tracks) {
    if (!track.albumId) track.albumId = album.id;
    if (!track.album) track.album = album.name;
    if (!track.cover) {
      track.cover = album.cover;
      track.rawCover = mediaUrl(data.album.picUrl);
    }
  }
  return {album, tracks};
}

async function readUserPlaylists(uid, cookie, checkCurrent, {forOrdering = false, includeVideo = forOrdering} = {}) {
  if (!uid) return [];
  const userId = requireId(uid, '用户');
  const limit = 60;
  const lists = new Map();
  for (let offset = 0; ; ) {
    checkCurrent?.();
    const result = await neteaseRequest('/weapi/user/playlist', {
      uid:Number(userId), limit, offset, includeVideo,
    }, cookie);
    checkCurrent?.();
    if (!Array.isArray(result.playlist)) throw Error('无法读取网易云歌单列表');
    const before = lists.size;
    for (const raw of result.playlist) {
      const id = neteaseId(raw?.id);
      if (!id || (forOrdering && lists.has(id))) throw Error('网易云歌单编号缺失或重复，请刷新后重试');
      if (!lists.has(id)) lists.set(id, raw);
    }
    const size = result.playlist.length;
    if (result.more === false || (!result.more && size < limit)) break;
    if (!size || lists.size === before) throw Error('网易云歌单未完整载入，请刷新后重试');
    offset += size;
  }
  return [...lists.values()];
}

async function fetchNeteaseUserPlaylists(uid, cookie, proxy, checkCurrent) {
  const lists = await readUserPlaylists(uid, cookie, checkCurrent);
  return lists.map(raw => playlistItem(raw, proxy));
}

function parseNeteasePlaylistId(idOrUrl) {
  if (!['string', 'number'].includes(typeof idOrUrl)) return '';
  const raw = String(idOrUrl).trim();
  if (neteaseId(raw)) return raw;
  const match = raw.match(/https?:\/\/(?:y\.)?music\.163\.com\/(?:#\/)?(?:m\/|my\/m\/music\/)?playlist(?:\/(\d+)|\?([^\s#]+))/i);
  return match ? neteaseId(match[1] || new URLSearchParams(match[2]).get('id')) : '';
}

async function requestPlaylist(id, cookie, n = 200) {
  const result = await neteaseRequest('/weapi/v6/playlist/detail', {id, n, s:0}, cookie);
  if (String(result?.playlist?.id) !== id) throw Error('无法核对网易云歌单，可能为私密歌单或已删除');
  if (result.demote || result.algReturnDemote || result.playlist.demote || result.playlist.algReturnDemote) {
    throw Error('网易云暂未提供原歌单，请稍后重试');
  }
  return result.playlist;
}

function playlistIds(list) {
  const entries = rows(list.trackIds).length ? list.trackIds : rows(list.tracks);
  return entries.map(t => neteaseId(t?.id ?? t));
}

async function fetchNeteasePlaylistDetail(idOrUrl, cookie = '', proxy = null, checkCurrent) {
  const id = parseNeteasePlaylistId(idOrUrl);
  if (!id) throw Error('请输入有效的网易云歌单 ID 或链接');
  const raw = await requestPlaylist(id, cookie);
  checkCurrent?.();
  const playlist = playlistItem(raw, proxy);
  const all = playlistIds(raw);
  const valid = all.filter(Boolean);
  const ids = [...new Set(valid)];
  const songs = new Map();
  for (const track of rows(raw.tracks)) {
    if (named(track) && songId(track)) songs.set(String(track.id), track);
  }

  // The inline tracks are often only a preview. Join by ID, never by batch order.
  const missing = ids.filter(key => !songs.has(key));
  const batchSize = 200;
  let next = 0;
  async function loadBatch() {
    while (next < missing.length) {
      checkCurrent?.();
      const batch = missing.slice(next, next + batchSize);
      next += batchSize;
      const c = JSON.stringify(batch.map(key => ({id:Number(key)})));
      let details;
      try {
        details = await neteaseRequest('/weapi/v3/song/detail', {c}, cookie, {retryTimeout:true});
      } catch (error) {
        if ([301,401,429].includes(error.status)) {
          next = missing.length; // Stop the other worker from requesting further batches.
          if (error.status !== 429) throw error;
        }
        continue; // Keep playable metadata from other batches and expose the shortfall.
      }
      const requested = new Set(batch);
      for (const track of rows(details.songs)) {
        const key = songId(track);
        if (requested.has(key) && named(track)) songs.set(key, track);
      }
    }
  }
  await Promise.all(Array.from({length:Math.min(2, Math.ceil(missing.length / batchSize))}, loadBatch));
  checkCurrent?.();
  const tracks = tracksFor(ids.map(key => songs.get(key)), playlist.name, proxy);
  const duplicates = valid.length - ids.length;
  playlist.trackCount = Math.max(playlist.trackCount, all.length);
  playlist.loadedCount = tracks.length;
  playlist.missingCount = Math.max(0, playlist.trackCount - duplicates - tracks.length);
  return {ok:true, playlist, tracks};
}

const RADAR_PLAYLIST = '3136952023'; // 网易云私人雷达

async function fetchMusicRelated(params, proxy, auth, checkCurrent) {
  const {kind, id, playlistId} = params || {};
  let result;
  if (kind === 'similar' || kind === 'playlists') {
    const songid = Number(requireId(id, '歌曲'));
    const path = kind === 'similar' ? '/weapi/v1/discovery/simiSong' : '/weapi/discovery/simiPlaylist';
    result = await neteaseRequest(path, {songid, limit:20, offset:0}, auth?.cookie);
    if (kind === 'playlists') {
      return {tracks:[], playlists:rows(result.playlists).filter(named).map(p => playlistItem(p, proxy))};
    }
    return {tracks:tracksFor(result.songs, '相似歌曲', proxy), playlists:[]};
  }
  if (!['fm','heartbeat','radar'].includes(kind)) throw Error('暂不支持此推荐类型');
  const seed = kind === 'heartbeat' ? {
    songId:Number(requireId(id, '歌曲')), startMusicId:Number(id),
    playlistId:Number(requireId(playlistId, '歌单')), type:'fromPlayOne', count:20,
  } : null;
  await verifyMusicAccount(auth, checkCurrent);
  if (kind === 'radar') {
    const {playlist, tracks} = await fetchNeteasePlaylistDetail(RADAR_PLAYLIST, auth.cookie, proxy, checkCurrent);
    return {tracks, playlists:[playlist]};
  }
  result = seed
    ? await neteaseRequest('/weapi/playmode/intelligence/list', seed, auth.cookie)
    : await neteaseRequest('/weapi/v1/radio/get', {}, auth.cookie);
  if (!Array.isArray(result.data) || result.demote || result.algReturnDemote) throw Error('网易云暂未提供个人推荐');
  const songs = result.data.map(item => item?.songInfo || item?.song || item);
  return {tracks:tracksFor(songs, seed ? '心动模式' : '私人漫游', proxy), playlists:[]};
}

module.exports = {
  fetchTrackCovers, fetchSavedMusic, readUserPlaylists,
  normalizeTrack, playlistItem, requestPlaylist, playlistIds,
  fetchMusicCatalog, fetchNeteaseArtistDetail, fetchNeteaseArtistAlbums, fetchNeteaseAlbumDetail, fetchMusicRelated,
  fetchNeteaseUserPlaylists, fetchNeteasePlaylistDetail, parseNeteasePlaylistId,
};
