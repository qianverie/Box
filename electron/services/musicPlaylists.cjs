const { randomUUID } = require('node:crypto');
const { songId, presentMusic } = require('./neteaseMedia.cjs');
const { neteaseId, requireId, requireAccountOwner, neteaseRequest, verifyMusicAccount } = require('./musicNetease.cjs');
const { normalizeTrack, requestPlaylist, playlistIds, readUserPlaylists } = require('./musicCatalog.cjs');

function playlistName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || [...name].length > 40 || /[\x00-\x1f\x7f]/.test(name)) {
    throw Error('歌单名需为 1 至 40 个字符，不能含换行或控制字符');
  }
  return name;
}

function checkBase({baseName, baseIds}, name, ids) {
  if ((baseName !== undefined && baseName !== name) ||
      (baseIds !== undefined && (!Array.isArray(baseIds) || baseIds.length !== ids.length ||
        ids.some((id, index) => String(baseIds[index]) !== String(id))))) {
    throw Error('歌单已更改，请刷新后重新操作');
  }
}

function localListId(id) {
  if ((typeof id === 'string' && id.trim()) || Number.isSafeInteger(id)) return String(id);
  throw Error('本地歌单编号无效');
}

function validateListOrder(change, cloud) {
  const {ids, baseIds} = change;
  if (!Array.isArray(ids) || !Array.isArray(baseIds) || ids.length < 2 || ids.length !== baseIds.length) {
    throw Error('请提供完整的歌单顺序');
  }
  const normalize = cloud ? id => requireId(id, '歌单') : localListId;
  const before = Array.from(baseIds, normalize), after = Array.from(ids, normalize);
  const members = new Set(before);
  if (members.size !== before.length || new Set(after).size !== after.length || after.some(id => !members.has(id))) {
    throw Error('歌单编号缺失或重复，请刷新后重试');
  }
  return {baseIds:before, ids:after};
}

function isLocalTrack(track) {
  return track?.provider === 'local' && track.sourceId === 'local' &&
    typeof track.id === 'string' && /^local-[a-f0-9]{64}$/.test(track.id);
}

// The library owns file access and transient artwork. Persist only stable fields.
function localMetadata({id, title, artist, album, durationSec}) {
  return {
    id, provider:'local', sourceId:'local', sourceName:'本地音乐',
    title:typeof title === 'string' ? title : '未命名歌曲',
    artist:typeof artist === 'string' ? artist : '',
    album:typeof album === 'string' ? album : '',
    durationSec:Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0,
  };
}

function lookupLocal(track, localMusic) {
  try {
    const match = localMusic?.lookup(track.id);
    return isLocalTrack(match) && match.id === track.id ? match : null;
  } catch { return null; }
}

function presentPlaylists(lists, proxy, localMusic) {
  return lists.map(list => {
    if (!Array.isArray(list.tracks)) return list;
    const tracks = list.tracks.map(track => {
      if (isLocalTrack(track)) {
        const found = lookupLocal(track, localMusic);
        return found ? {...localMetadata(found), cover:found.cover || ''} : {...localMetadata(track), unavailable:true};
      }
      const item = presentMusic(track || {}, proxy);
      if (item.requiresSearch) {
        // Historical providers can reuse NetEase's numeric IDs for unrelated music.
        delete item.artists;
        delete item.albumId;
        delete item.mvId;
      }
      return item;
    });
    return {...list, tracks};
  });
}

// These fields survive presentation even on backups with no provider or ID.
function legacyIdentity(track) {
  return JSON.stringify([
    track.id, track.key, track.provider, track.sourceId, track.title, track.name,
    track.artist, track.album, track.durationSec, track.duration, track.dt,
  ]);
}

// Only persist track metadata. Never keep the player's temporary stream URL or login state.
function localTracks(tracks, previous, localMusic) {
  if (!Array.isArray(tracks)) throw Error('请选择有效的本地歌曲列表');
  const seen = new Set();
  const existing = new Map(), legacy = new Map();
  for (const row of previous) {
    if (isLocalTrack(row)) existing.set(row.id, row);
    else if (row && !songId(row)) {
      const key = legacyIdentity(row);
      if (!legacy.has(key)) legacy.set(key, {rows:[], used:0});
      legacy.get(key).rows.push(row);
    }
  }
  const updated = Array.from(tracks, track => {
    const local = isLocalTrack(track);
    const id = local ? track.id : songId(track);
    if (!id) {
      // Keep original records in occurrence order. Never reuse one old row.
      const group = track && legacy.get(legacyIdentity(track));
      if (group && group.used < group.rows.length) return group.rows[group.used++];
      if (group) throw Error('旧歌曲记录重复，请刷新后重试');
      throw Error('请选择有效的网易云歌曲或已导入的本地音乐');
    }
    if (seen.has(id)) throw Error('本地歌单中已有这首歌');
    seen.add(id);
    if (local) {
      const source = lookupLocal(track, localMusic) || existing.get(id);
      if (!source) throw Error('本地歌曲未导入或已移除，请刷新后重试');
      return localMetadata(source);
    }
    return normalizeTrack(track, 'netease-web', '网易云音乐', 'netease');
  });
  for (const {rows, used} of legacy.values()) {
    if (used > 0 && used < rows.length) throw Error('无法区分重复的旧歌曲，未更改歌单。请一起保留或一起移除');
  }
  return updated;
}

function saveLocalPlaylists(store, lists, localMusic) {
  if (!Array.isArray(lists) || !lists.every(list => list && typeof list === 'object' &&
      !Array.isArray(list) && (list.tracks == null || Array.isArray(list.tracks)))) {
    throw Error('本地歌单列表无效');
  }
  const cleaned = lists.map(list => {
    if (!list.tracks?.some(t => t?.provider === 'local' || t?.sourceId === 'local')) return list;
    return {...list, tracks:localTracks(list.tracks, [], localMusic)};
  });
  return store.saveJsonList('musicPlaylists', cleaned);
}

function editLocalPlaylist(store, change, localMusic) {
  const {action, id, name, tracks} = change || {};
  const current = store.getJsonList('musicPlaylists', []);
  if (action === 'add') {
    const created = {id:randomUUID(), name:playlistName(name), tracks:localTracks(tracks ?? [], [], localMusic)};
    return store.saveJsonList('musicPlaylists', [...current, created]);
  }
  if (action === 'orderLists') {
    const order = validateListOrder(change, false);
    checkBase(order, '', current.map(item => localListId(item.id)));
    const byId = new Map(current.map(list => [String(list.id), list]));
    return store.saveJsonList('musicPlaylists', order.ids.map(key => byId.get(key)));
  }
  if (!['remove','rename','tracks'].includes(action) || !['string','number'].includes(typeof id) || !String(id).trim()) {
    throw Error('歌单操作无效');
  }
  const matches = current.filter(list => list.id != null && String(list.id) === String(id));
  if (!matches.length && action === 'remove') return current;
  if (matches.length !== 1) throw Error('本地歌单不存在或编号重复，请刷新后重试');
  const list = matches[0];
  const previous = Array.isArray(list.tracks) ? list.tracks : [];
  checkBase(change, list.name, previous.map(t => t?.id));
  if (action === 'remove') {
    return store.saveJsonList('musicPlaylists', current.filter(item => item !== list));
  }
  const patch = action === 'rename'
    ? {name:playlistName(name)}
    : {tracks:localTracks(tracks, previous, localMusic)};
  return store.saveJsonList('musicPlaylists', current.map(item => item === list ? {...list, ...patch} : item));
}

function validateCloudChange(change, auth) {
  const {action, userId, liked} = change || {};
  const owner = requireAccountOwner(auth, userId);
  if (action === 'orderLists') return {action, userId:owner, ...validateListOrder(change, true)};
  if (!['likes','like','subscribe','artist','album','create','rename','delete','add','remove','reorder'].includes(action)) {
    throw Error('不支持此网易云操作');
  }
  const type = {like:'歌曲', artist:'歌手', album:'专辑'}[action] || '歌单';
  const id = ['likes','create'].includes(action) ? '' : requireId(change.id, type);
  if (['like','subscribe','artist','album'].includes(action) && typeof liked !== 'boolean') {
    throw Error('请明确选择收藏、关注或取消');
  }
  const name = ['create','rename'].includes(action) ? playlistName(change.name) : '';
  let trackIds;
  if (['add','remove','reorder'].includes(action) || (action === 'create' && change.trackIds !== undefined)) {
    if (!Array.isArray(change.trackIds) || (!change.trackIds.length && action !== 'create')) throw Error('请先选择歌曲');
    trackIds = Array.from(change.trackIds, value => requireId(value, '歌曲'));
    if (new Set(trackIds).size !== trackIds.length) throw Error('歌曲编号不能重复');
  }
  return {action, id, liked, name, trackIds, userId:owner};
}

function verifyPlaylistChange(change, {id, userId, action, trackIds}, list) {
  const creators = [list.creator?.userId, list.userId].filter(value => value != null);
  if (String(list.id) !== id || !creators.length || creators.some(value => !neteaseId(value))) {
    throw Error('无法核实网易云歌单归属，请刷新后重试');
  }
  if (action === 'subscribe') {
    if (creators.some(value => String(value) === userId)) throw Error('无法收藏自己的歌单');
    return;
  }
  if (creators.some(value => String(value) !== userId) || list.subscribed === true) {
    throw Error('只能修改本人创建的网易云歌单');
  }
  if (Number(list.specialType || 0) !== 0) {
    throw Error('不能直接修改特殊歌单，请通过红心按钮管理喜欢的音乐');
  }
  const current = playlistIds(list);
  checkBase(change, list.name, current);
  const ids = new Set(current);
  const empty = list.trackCount === 0 && current.length === 0;
  if (['add','remove'].includes(action) && trackIds.length > 1 &&
      ((!empty && !Array.isArray(list.trackIds)) || current.some(id => !id) || ids.size !== current.length ||
       (list.trackCount != null && Number(list.trackCount) !== current.length))) {
    throw Error('无法核对完整歌单，未执行批量更改，请刷新后重试');
  }
  if (action === 'reorder' && (!Array.isArray(list.trackIds) || list.trackIds.length !== trackIds.length ||
      (list.trackCount != null && Number(list.trackCount) !== current.length) || trackIds.some(key => !ids.has(key)))) {
    throw Error('歌单已变更或歌曲未加载完整，不能排序，请刷新后重试');
  }
  if (action === 'add' && trackIds.some(key => ids.has(key))) throw Error('所选歌曲已在歌单中，请刷新后重试');
  if (action === 'remove' && (empty || Array.isArray(list.trackIds)) && trackIds.some(key => !ids.has(key))) {
    throw Error('所选歌曲已不在歌单中，请刷新后重试');
  }
}

function movablePlaylist(list, userId) {
  const owners = [list.creator?.userId, list.userId].filter(id => id != null);
  return owners.length > 0 && owners.every(id => neteaseId(id) === userId) &&
    !list.subscribed && [0,'0'].includes(list.specialType) &&
    ![list.playlistType, list.uiPlaylistType, list.type].includes('VIDEO');
}

async function orderCloudPlaylists(command, auth, checkCurrent, write) {
  const {ids, baseIds, userId} = command;
  const snapshot = includeVideo => readUserPlaylists(userId, auth.cookie, checkCurrent, {forOrdering:true, includeVideo});
  const full = await snapshot(true);
  const visible = await snapshot(false);
  const stale = () => Error('无法核对完整歌单顺序，请刷新后重试');
  if (visible.length !== baseIds.length || visible.some((row,i) => neteaseId(row.id) !== baseIds[i])) throw stale();

  // The renderer never receives video playlists. Project its verified order
  // onto the full sequence without moving hidden entries or trusting client flags.
  const visibleIds = new Set(baseIds);
  let index = 0;
  const ordered = full.map(list => {
    const id = neteaseId(list.id);
    if (!visibleIds.has(id)) return id;
    if (baseIds[index] !== id) throw stale();
    if (ids[index] !== id && (!movablePlaylist(list, userId) || !movablePlaylist(visible[index], userId))) {
      throw Error('只能调整本人创建的普通歌单，视频、特殊歌单和收藏歌单须保留原位');
    }
    return ids[index++];
  });
  if (index !== baseIds.length) throw stale();
  if (ids.every((id,i) => id === baseIds[i])) return {ok:true};
  try {
    await write('/weapi/playlist/order/update', {ids:JSON.stringify(ordered.map(Number))});
  } catch (error) {
    if ([403,404,405,501].includes(error.status)) throw Error('当前网易云账号暂不支持调整歌单顺序');
    throw error;
  }
  // Some accounts can read but cannot persist ordering. Verify without replaying.
  const updated = await snapshot(true).catch(() => null);
  checkCurrent?.();
  if (!updated || updated.length !== ordered.length || updated.some((list,i) => neteaseId(list.id) !== ordered[i])) {
    throw Error('网易云未确认新的歌单顺序，请先刷新核实');
  }
  return {ok:true};
}

async function manageMusicCloud(change, auth, checkCurrent) {
  const command = validateCloudChange(change, auth);
  const {action, userId, id, liked, name, trackIds} = command;
  await verifyMusicAccount(auth, checkCurrent);
  if (action === 'likes') {
    const data = await neteaseRequest('/weapi/song/like/get', {uid:Number(userId)}, auth.cookie);
    checkCurrent?.();
    if (!Array.isArray(data.ids)) throw Error('暂时无法读取网易云红心歌曲');
    return {ok:true, ids:[...new Set(data.ids.map(neteaseId).filter(Boolean))]};
  }
  const verifyList = async (target, base) => {
    // Ask NetEase for current ownership and ordering, never trust a renderer flag.
    checkCurrent?.();
    const playlist = await requestPlaylist(target.id, auth.cookie, 1);
    checkCurrent?.();
    verifyPlaylistChange(base, target, playlist);
    return playlist;
  };
  if (['subscribe','rename','delete','add','remove','reorder'].includes(action)) await verifyList(command, change);
  const write = async (path, body) => {
    checkCurrent?.();
    const result = await neteaseRequest(path, body, auth.cookie, {write:true});
    checkCurrent?.();
    return result;
  };
  const changeTracks = (playlistId, operation) => write('/weapi/playlist/manipulate/tracks', {
    pid:Number(playlistId), op:{add:'add', remove:'del', reorder:'update'}[operation],
    trackIds:JSON.stringify(trackIds.map(Number)), ...(operation !== 'reorder' && {imme:'true'}),
  });
  switch (action) {
    case 'orderLists':
      return orderCloudPlaylists(command, auth, checkCurrent, write);
    case 'album':
      await write(liked ? '/weapi/album/sub' : '/weapi/album/unsub', {id:Number(id)});
      break;
    case 'artist':
      await write(liked ? '/weapi/artist/sub' : '/weapi/artist/unsub', {
        artistId:Number(id), artistIds:JSON.stringify([Number(id)]),
      });
      break;
    case 'like':
      await write('/weapi/radio/like', {trackId:Number(id), like:liked, alg:'itembased', time:3});
      break;
    case 'subscribe':
      await write(liked ? '/weapi/playlist/subscribe' : '/weapi/playlist/unsubscribe', {id:Number(id)});
      break;
    case 'create': {
      const result = await write('/weapi/playlist/create', {name, privacy:10, type:'NORMAL'});
      const created = neteaseId(result.playlist?.id ?? result.id);
      if (!created) throw Error('网易云未返回新歌单编号，请先刷新核实');
      const success = {ok:true, id:created};
      const adding = !!trackIds?.length;
      const warning = {
        ...success, ...(adding ? {addFailed:true} : {privacyWarning:true}),
        reason:'无法确认歌单为私密，请在网易云核实。',
      };
      const privacy = result.playlist?.privacy ?? result.privacy;
      if (privacy != null && Number(privacy) !== 10) return warning;
      if (!adding && Number(privacy) === 10) return success;
      // Creation and addition are separate server operations. Confirm ownership
      // and current visibility again before adding any music. Never recreate.
      try {
        const list = await verifyList({...command, id:created, action:'add', trackIds:trackIds || []}, {});
        if (Number(list.privacy) !== 10) return warning;
        if (adding) await changeTracks(created, 'add');
      } catch (error) {
        checkCurrent?.();
        return adding ? {...success, addFailed:true, reason:error.message} : warning;
      }
      return success;
    }
    case 'rename':
      await write('/weapi/playlist/update/name', {id:Number(id), name});
      break;
    case 'delete':
      await write('/weapi/playlist/remove', {ids:JSON.stringify([Number(id)])});
      break;
    default:
      await changeTracks(id, action);
  }
  return {ok:true};
}

module.exports = { manageMusicCloud, editLocalPlaylist, presentPlaylists, saveLocalPlaylists };
