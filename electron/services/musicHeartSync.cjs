const fs = require('node:fs');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');
const {songId, mediaUrl} = require('./neteaseMedia.cjs');
const {neteaseId, requireAccountOwner, verifyMusicAccount, neteaseRequest} = require('./musicNetease.cjs');
const {normalizeTrack, readUserPlaylists, requestPlaylist, playlistIds} = require('./musicCatalog.cjs');
const {manageMusicCloud} = require('./musicPlaylists.cjs');

const reasons = {
  restore:'本机收藏已还原，请重新核对。此次合并只新增，不取消红心。',
  unknown:'本机收藏与上次同步不符，请重新核对。此次合并只新增，不取消红心。',
  conflict:'两端操作有冲突。确认后将保留任一端仍喜欢的歌曲。',
  many:'本次将取消较多红心，请先核对数量。',
  empty:'网易云红心列表为空，请确认是否要取消对应的本机红心。',
  pending:'上次写入尚未核实。请重新预览，只处理仍有差异的歌曲。',
};
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const stamp = item => digest([item.key, String(item.id), item.addedAt ?? null]);
const canonical = id => 'music::netease-web::' + id;
const foreign = (row, state, uid) =>
  [state.owners[stamp(row)], row.neteaseUserId, row.ownerId, row.userId]
    .some(owner => owner != null && String(owner) !== uid);
const equal = (a,b) => a.size === b.size && [...a].every(id => b.has(id));
const fresh = () => ({enabled:false, base:{}, local:{}, cloud:{}, hold:'', lastSync:0});
const changed = () => Error('红心或账号状态已变化，请重新预览');
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const fingerprint = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

// A numeric media ID by itself is not proof of its origin. Historical NetEase
// keys stay intact; neither a local file nor another provider can join by ID.
function favoriteId(row) {
  if (row?.mediaType !== 'music' || row.requiresSearch || !row.key) return '';
  const id = songId(row);
  if (!id) return '';
  const key = /^music::(netease-web|netease|gd-netease)::([1-9]\d*)$/.exec(row.key);
  if (key) return key[2] === id ? id : '';
  return !String(row.key).startsWith('music::') && (row.provider || row.sourceId) ? id : '';
}

function validState(data) {
  const entries = (map, valid) => object(map) && Object.entries(map).every(([id,v]) => neteaseId(id) && valid(v));
  return data?.version === 1 && object(data.owners) &&
    Object.entries(data.owners).every(([key,id]) => fingerprint(key) && neteaseId(id)) &&
    entries(data.accounts, a => object(a) && typeof a.enabled === 'boolean' && Number.isFinite(a.lastSync) &&
      (a.hold === '' || Object.hasOwn(reasons, a.hold)) && entries(a.base, fingerprint) &&
      entries(a.local, v => v === false || fingerprint(v)) && entries(a.cloud, v => typeof v === 'boolean'));
}

function localSnapshot(store, state, userId) {
  const rows = store.getFavorites();
  // A damaged file can be moved aside by AppStore's recovery path. Never
  // interpret the fallback [] as an intentional edit of the library.
  if (!Array.isArray(rows) || (store.files?.favorites && !fs.existsSync(store.files.favorites))) {
    throw Error('无法核实本机收藏，已停止同步');
  }
  const local = new Map(), protectedIds = new Set();
  for (const [other, a] of Object.entries(state.accounts)) {
    if (other === userId) continue;
    for (const id of Object.keys(a.base)) protectedIds.add(id);
  }
  for (const row of rows) {
    const id = favoriteId(row);
    if (!id) {
      const occupied = /^music::netease-web::([1-9]\d*)$/.exec(row?.key);
      if (occupied) protectedIds.add(occupied[1]);
      continue;
    }
    if (local.has(id) || foreign(row,state,userId)) protectedIds.add(id);
    local.set(id, row);
  }
  for (const id of protectedIds) local.delete(id);
  const marks = Object.fromEntries([...local].map(([id,item]) => [id, stamp(item)]));
  const hash = digest([marks, [...protectedIds].sort()]);
  return {rows, local, marks, protectedIds, hash};
}

// Unlike the display endpoint, reconciliation must reject partial or malformed
// replies instead of filtering bad IDs out of what would become a deletion set.
async function cloudSnapshot(auth, check) {
  check();
  await verifyMusicAccount(auth, check);
  check();
  const uid = String(auth.profile.userId);
  const data = await neteaseRequest('/weapi/song/like/get', {uid:Number(uid)}, auth.cookie);
  check();
  const ids = Array.isArray(data.ids) && data.ids.map(neteaseId);
  if (!ids || ids.some(id => !id) || new Set(ids).size !== ids.length ||
      data.more || data.hasMore || data.demote || data.algReturnDemote ||
      [data.total, data.count].some(n => n != null && Number(n) !== ids.length) ||
      [data.uid, data.userId].some(id => id != null && String(id) !== uid)) {
    throw Error('网易云红心列表不完整，已停止同步');
  }
  return new Set(ids);
}

// An absence from /like/get can only remove a local favorite if the owner's
// independent, complete "liked songs" playlist agrees with that snapshot.
async function verifyMissing(auth, cloud, check) {
  const uid = String(auth.profile.userId);
  const owned = list => Number(list.specialType) === 5 && !list.subscribed &&
    String(list.creator?.userId ?? list.userId) === uid &&
    (list.userId == null || String(list.userId) === uid);
  const lists = await readUserPlaylists(uid, auth.cookie, check);
  check();
  const liked = lists.filter(owned);
  if (liked.length !== 1) throw Error('无法核实“我喜欢的音乐”歌单，未取消本机红心');
  const full = await requestPlaylist(String(liked[0].id), auth.cookie, 1);
  check();
  const ids = playlistIds(full);
  if (!owned(full) || !Array.isArray(full.trackIds) || full.trackIds.length !== ids.length ||
      full.trackCount == null || Number(full.trackCount) !== ids.length || ids.length !== cloud.size ||
      !equal(new Set(ids), cloud)) throw Error('网易云红心与喜欢歌单不一致，未取消本机红心');
}

async function songsFor(ids, auth, check) {
  const songs = new Map();
  for (let start=0; start<ids.length; start+=200) {
    check();
    const batch = ids.slice(start, start+200);
    const c = JSON.stringify(batch.map(id => ({id:Number(id)})));
    const result = await neteaseRequest('/weapi/v3/song/detail', {c}, auth.cookie);
    check();
    for (const raw of Array.isArray(result.songs) ? result.songs : []) {
      const id = songId(raw);
      if (!id || !batch.includes(id) || !raw.name?.trim()) continue;
      const t = normalizeTrack(raw, 'netease-web', '网易云音乐', 'netease');
      const {title,artist,artists,album,albumId,durationSec,sourceId,sourceName,provider} = t;
      const image = mediaUrl(t.rawCover);
      const cover = /^https:\/\/p\d+[a-z]?\.music\.126\.net\/[\w\-=/]+\.(?:jpe?g|png|webp)$/i.test(image) ? image : '';
      const now = Date.now();
      songs.set(id, {key:canonical(id), id, mediaType:'music', category:'music', sourceId, sourceName, provider,
        title, artist, artists, album, albumId, durationSec, cover, addedAt:now, updatedAt:now});
    }
    if (batch.some(id => !songs.has(id))) throw Error('部分网易云歌曲资料暂缺，请稍后重新核对');
  }
  return ids.map(id => songs.get(id));
}

function reconcile(account, snapshot, cloud) {
  const {local, marks, protectedIds} = snapshot;
  const remote = new Set([...cloud].filter(id => !protectedIds.has(id)));
  const base = Object.keys(account.base).filter(id => !protectedIds.has(id));
  const union = new Set([...remote, ...local.keys(), ...base]);
  let review = ['restore','unknown','conflict'].includes(account.hold) ? account.hold : '';
  if (account.enabled) {
    for (const id of union) {
      const before = account.base[id] || false, here = marks[id] || false;
      const l = account.local[id], r = account.cloud[id];
      // A missing local record without a matching successful user operation
      // can be a restored backup. It must never send an unlike automatically.
      if (before !== here && l !== here) review ||= 'unknown';
      if ((l !== undefined && l !== here) || (r !== undefined && r !== remote.has(id)) ||
          (l !== undefined && r !== undefined && !!l !== r) ||
          (l && before && !remote.has(id)) || (r && before && !here)) review ||= 'conflict';
    }
  }
  const mergeOnly = !account.enabled || !!review;
  const addLocal = [], addCloud = [], removeLocal = [], removeCloud = [];
  for (const id of union) {
    const here = local.has(id), there = remote.has(id);
    if (here === there) continue;
    const removing = !mergeOnly && !!account.base[id];
    if (here) (removing ? removeLocal : addCloud).push(id);
    else (removing ? removeCloud : addLocal).push(id);
  }
  const removed = removeLocal.length + removeCloud.length;
  if (removed >= 10 || (removed >= 3 && removed * 4 >= base.length)) review ||= 'many';
  if (!cloud.size && removeLocal.some(id => account.cloud[id] !== false)) review ||= 'empty';
  return {addLocal, addCloud, removeLocal, removeCloud, mergeOnly, review,
    localCount:local.size, cloudCount:cloud.size, excluded:protectedIds.size > 0};
}

function summary(plan) {
  const {addLocal, addCloud, removeLocal, removeCloud, ...rest} = plan;
  return {...rest, addLocal:addLocal.length, addCloud:addCloud.length, removeLocal:removeLocal.length,
    removeCloud:removeCloud.length, warning:reasons[plan.review] || ''};
}

function createHeartSync(store, _proxy) {
  const file = store?.dataDir && path.join(store.dataDir, 'music-hearts.json');
  const previews = new Map(), errors = new Map();
  let state, running = null, generation = 0;
  function read() {
    if (!state) {
      if (!file || !fs.existsSync(file)) state = {version:1, owners:{}, accounts:{}};
      else {
        let candidate;
        try { candidate = JSON.parse(fs.readFileSync(file,'utf8')); } catch {}
        if (!validState(candidate)) throw Error('红心同步记录无法读取，已暂停同步');
        state = candidate;
      }
    }
    return state;
  }
  function persist(next) {
    if (!file || !store._writeJson) throw Error('无法保存红心同步设置');
    store._writeJson(file, next);
    state = next;
  }
  const accountFor = uid => read().accounts[uid] || fresh();
  const save = (uid, account, owners = read().owners) =>
    persist({...read(), owners, accounts:{...read().accounts, [uid]:account}});
  function claim(uid, marks) {
    const owners = {...read().owners};
    for (const mark of Object.values(marks)) owners[mark] = uid;
    return owners;
  }
  function settled(userId) {
    const uid = neteaseId(userId);
    const a = accountFor(uid);
    if (previews.get(uid)?.until <= Date.now()) previews.delete(uid);
    const pending = previews.has(uid);
    return {enabled:a.enabled, inProgress:false, enabling:false, needsConfirmation:!!a.hold, paused:!!a.hold || pending,
      lastSync:a.lastSync, paired:Object.keys(a.base).length, message:errors.get(uid) || reasons[a.hold] || ''};
  }
  function status(userId) {
    const result = settled(userId);
    // "pending" on disk is a crash guard, not a paused job while this process
    // is still handling the merge. Expose the live phase even before that write.
    if (running?.uid === neteaseId(userId) && running.version === generation && running.action !== 'preview') {
      return {...result, inProgress:true, enabling:running.action === 'enable',
        needsConfirmation:false, paused:false, message:''};
    }
    return result;
  }

  // Called after a successful user edit, never by the reconciliation writes.
  // Only the local key fingerprint and the owning UID survive, never a cookie.
  function note(event, auth) {
    const uid = neteaseId(auth?.profile?.userId);
    if (!file || !uid || !auth?.cookie || typeof event?.liked !== 'boolean') return false;
    const local = event.side === 'local';
    const id = local ? favoriteId(event.item) : event.side === 'cloud' && neteaseId(event.id);
    if (!id) return false;
    const a = accountFor(uid);
    const owners = {...read().owners};
    let mark = event.liked;
    if (local) {
      const row = event.liked ? store.getFavorites().find(t => t.key === event.item.key) : event.item;
      if (favoriteId(row) !== id || foreign(row,read(),uid)) return false;
      const key = stamp(row);
      if (event.liked) {
        owners[key] = uid;
        mark = key;
      } else if (a.base[id] !== key && a.local[id] !== key) return false;
    }
    generation++;
    previews.clear();
    if (!a.enabled) {
      if (local && event.liked) persist({...read(), owners});
      return false;
    }
    save(uid, {...a, [event.side]:{...a[event.side], [id]:mark}}, owners);
    return !a.hold;
  }

  function invalidate() {
    generation++;
    previews.clear();
    errors.clear();
    const accounts = {...read().accounts};
    for (const [uid,a] of Object.entries(accounts)) {
      if (a.enabled) accounts[uid] = {...a, hold:'restore', local:{}, cloud:{}};
    }
    if (Object.keys(accounts).length) {
      // Even when the disk is temporarily unwritable, a restore stops the
      // current process from attempting a sync based on the previous library.
      state = {...read(), accounts};
      persist(state);
    }
  }

  async function run(params, auth, checkCurrent) {
    const {action, userId, token} = params || {};
    const uid = requireAccountOwner(auth, userId);
    const version = generation;
    const check = () => {
      checkCurrent?.();
      if (version !== generation) throw changed();
    };
    check();
    const account = accountFor(uid);
    if (action === 'status') return status(uid);
    if (action === 'sync' && (!account.enabled || status(uid).paused)) return status(uid);
    if (action === 'cancel') {
      if (previews.get(uid)?.token === token) previews.delete(uid);
      return status(uid);
    }
    if (action === 'disable') {
      // An in-flight HTTP request cannot be retracted. Invalidate the worker
      // synchronously so it cannot send another request or publish an old base.
      generation++;
      previews.delete(uid);
      errors.delete(uid);
      const disabled = {...fresh(), base:account.base, lastSync:account.lastSync};
      state = {...read(), accounts:{...read().accounts, [uid]:disabled}};
      try { persist(state); }
      catch { throw Error('本次运行已停止同步，未能保存关闭设置，请检查磁盘后重试'); }
      return status(uid);
    }
    if (running) throw Error('红心同步正在进行，请稍候');
    if (auth.stale) throw Error('请重新登录网易云音乐');
    const confirmed = action === 'enable' || action === 'confirm';
    const ticket = previews.get(uid);
    if (confirmed) {
      if (!ticket || ticket.token !== token || ticket.until <= Date.now() || account.enabled !== (action === 'confirm')) {
        throw Error('预览已失效，请重新核对后确认');
      }
      previews.delete(uid);
      ticket.check();
    } else if (action !== 'preview' && action !== 'sync') throw Error('未知的红心操作');

    running = {uid, action, version};
    let localChanged = false, cloudChanged = false, started = false;
    try {
      const cloud = await cloudSnapshot(auth, check);
      check();
      const snapshot = localSnapshot(store, read(), uid);
      const plan = reconcile(account, snapshot, cloud);
      const signature = digest([uid, auth.cookie, account, snapshot.hash, [...cloud].sort()]);
      errors.delete(uid);
      if (action === 'preview') {
        // Retain the original session guard in memory, including its login
        // generation. Reusing the same account after logout needs a new preview.
        const ticket = {token:randomUUID(), signature, check, until:Date.now()+300000};
        previews.set(uid,ticket);
        const removals = [
          ...plan.removeLocal.map(id => ({id, side:'local', title:String(snapshot.local.get(id)?.title || '').slice(0,180)})),
          ...plan.removeCloud.map(id => ({id, side:'cloud'})),
        ];
        return {...settled(uid), token:ticket.token, preview:{...summary(plan), removals}};
      }
      if (confirmed && (signature !== ticket.signature || ticket.until <= Date.now())) throw changed();
      if (!confirmed && plan.review) {
        save(uid,{...account, hold:plan.review});
        return settled(uid);
      }
      const {addLocal, addCloud, removeLocal, removeCloud} = plan;
      const newRows = await songsFor(addLocal, auth, check);
      if (removeLocal.length) await verifyMissing(auth, cloud, check);
      if ((addLocal.length || removeLocal.length) && (addCloud.length || removeCloud.length) &&
          !equal(await cloudSnapshot(auth, check), cloud)) throw changed();
      const current = () => {
        check();
        const latest = localSnapshot(store, read(), uid);
        if (latest.hash !== snapshot.hash) throw changed();
        return latest;
      };
      current();
      if (addLocal.length || addCloud.length || removeLocal.length || removeCloud.length) {
        // A crash or an ambiguous write must leave automation paused. A fresh
        // preview computes only the remaining work from actual server state.
        // The user has now authorized this account. Preserve ownership even
        // if a logout interrupts the first merge before it can publish a base.
        save(uid,{...account,hold:'pending'},claim(uid,snapshot.marks));
        started = true;
      }
      const expected = new Set(cloud);
      for (const [ids,liked] of [[addCloud,true], [removeCloud,false]]) {
        for (const id of ids) {
          check();
          cloudChanged = true;
          const result = await manageMusicCloud({action:'like',userId:uid,id,liked}, auth, liked ? check : current);
          check();
          if (!result?.ok) throw Error('网易云未确认操作，请重新核对');
          if (liked) expected.add(id);
          else expected.delete(id);
        }
      }
      if (started && !equal(await cloudSnapshot(auth, check), expected)) {
        throw Error('网易云红心发生变化，请重新核对');
      }
      const latest = current();
      if (newRows.length || removeLocal.length) {
        const removals = new Set(removeLocal.map(id => latest.local.get(id)));
        store.saveFavorites([...newRows, ...latest.rows.filter(item => !removals.has(item))]);
        localChanged = true;
      }
      const {marks} = localSnapshot(store, read(), uid);
      save(uid,{...fresh(), enabled:true, base:marks, lastSync:Date.now()},claim(uid,marks));
      return {...settled(uid), ok:true, localChanged, cloudChanged, changes:summary(plan)};
    } catch (error) {
      if (version !== generation) {
        return {...settled(uid), ok:false, interrupted:true, localChanged, cloudChanged};
      }
      if (!started && action !== 'sync') throw error;
      const message = started ? reasons.pending : '本次未能核实两端红心，稍后将重新检查。';
      errors.set(uid,message);
      return {...settled(uid), ok:false, localChanged, cloudChanged};
    } finally { running = null; }
  }
  return {status, run, note, invalidate};
}

module.exports = {createHeartSync};
