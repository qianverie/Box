const { randomUUID } = require('node:crypto');
const { songId, presentMusic } = require('./neteaseMedia.cjs');
const { neteaseId, requireId, neteaseRequest, verifyMusicAccount } = require('./musicNetease.cjs');
const { normalizeTrack, requestPlaylist, playlistIds } = require('./musicCatalog.cjs');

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

function presentPlaylists(lists, proxy) {
  return lists.map(list => {
    if (!Array.isArray(list.tracks)) return list;
    const tracks = list.tracks.map(track => {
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

// Only persist track metadata. Never keep the player's temporary stream URL or login state.
function localTracks(tracks, previous = []) {
  if (!Array.isArray(tracks)) throw Error('请选择有效的本地歌曲列表');
  const seen = new Set();
  return tracks.map(track => {
    const id = songId(track);
    if (!id) {
      // Legacy entries can be retained or removed but cannot introduce a new provider.
      const old = previous.find(t => t && t.id === track?.id && t.sourceId === track?.sourceId &&
        t.provider === track?.provider && t.key === track?.key);
      if (old) return old;
      throw Error('本地歌单只接受带有效网易云编号的歌曲');
    }
    if (seen.has(id)) throw Error('本地歌单中已有这首歌');
    seen.add(id);
    return normalizeTrack(track, 'netease-web', '网易云音乐', 'netease');
  });
}

function editLocalPlaylist(store, change) {
  const {action, id, name, tracks} = change || {};
  const current = store.getJsonList('musicPlaylists', []);
  if (action === 'add') {
    const created = {id:randomUUID(), name:playlistName(name), tracks:localTracks(tracks ?? [])};
    return store.saveJsonList('musicPlaylists', [...current, created]);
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
    : {tracks:localTracks(tracks, previous)};
  return store.saveJsonList('musicPlaylists', current.map(item => item === list ? {...list, ...patch} : item));
}

function validateCloudChange(change, auth) {
  const {action, userId, liked} = change || {};
  if (!auth?.cookie || !neteaseId(auth.profile?.userId)) throw Error('请先登录网易云音乐');
  if (neteaseId(userId) !== String(auth.profile.userId)) throw Error('网易云账号已切换，请刷新后重新操作');
  if (!['likes','like','subscribe','create','rename','delete','add','remove','reorder'].includes(action)) {
    throw Error('不支持此网易云操作');
  }
  const id = ['likes','create'].includes(action) ? '' : requireId(change.id, action === 'like' ? '歌曲' : '歌单');
  if (['like','subscribe'].includes(action) && typeof liked !== 'boolean') throw Error('请明确选择收藏或取消收藏');
  const name = ['create','rename'].includes(action) ? playlistName(change.name) : '';
  let trackIds;
  if (['add','remove','reorder'].includes(action) || (action === 'create' && change.trackIds !== undefined)) {
    if (!Array.isArray(change.trackIds) || (!change.trackIds.length && action !== 'create')) throw Error('请先选择歌曲');
    trackIds = Array.from(change.trackIds, value => requireId(value, '歌曲'));
    if (new Set(trackIds).size !== trackIds.length) throw Error('歌曲编号不能重复');
  }
  return {action, id, liked, name, trackIds, userId:String(userId)};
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
  if (action === 'reorder' && (!Array.isArray(list.trackIds) || list.trackIds.length !== trackIds.length ||
      (list.trackCount != null && Number(list.trackCount) !== current.length) || trackIds.some(key => !ids.has(key)))) {
    throw Error('歌单已变更或歌曲未加载完整，不能排序，请刷新后重试');
  }
  if (action === 'add' && trackIds.some(key => ids.has(key))) throw Error('所选歌曲已在歌单中，请刷新后重试');
  if (action === 'remove' && Array.isArray(list.trackIds) && trackIds.some(key => !ids.has(key))) {
    throw Error('所选歌曲已不在歌单中，请刷新后重试');
  }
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
  if (!['like','create'].includes(action)) await verifyList(command, change);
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

module.exports = { manageMusicCloud, editLocalPlaylist, presentPlaylists };
