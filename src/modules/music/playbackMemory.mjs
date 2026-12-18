// Adapted from Nemu Music's slimSong / saveResume / restoreResume and playNext.
// The main window alone owns playback. Never persist a resolved stream, cookie or local proxy URL.
import { EQ_FREQUENCIES, EQ_PRESETS, validGain, localMusicUrl } from './equalizer.mjs';

export const SESSION_KEY = 'interlude.music.session.v1';
const PREFS_KEY = 'interlude.music.controls.v1';
const AUDIO_KEY = 'interlude.music.audio.v1';
const RECENT_KEY = 'interlude.music.recent.v1';
const MAX_TRACKS = 200;
const LIFETIME = 7 * 24 * 60 * 60 * 1000;
const text = (value, max = 180) => typeof value === 'string' ? value.slice(0, max) : '';
const identifier = value => {
  const s = Number.isSafeInteger(value) ? String(value) : text(value, 256);
  return s && s.length === String(value).length && !/[\s/?#&:]/.test(s) ? s : '';
};
const position = value => Number.isFinite(value) && value > 0 && value < 86400 ? Math.floor(value) : 0;

export const isLocalTrack = track => track?.provider === 'local' && track.sourceId === 'local' &&
  typeof track.id === 'string' && /^local-[0-9a-f]{64}$/.test(track.id);
export const localCandidate = track => track?.provider === 'local' || track?.sourceId === 'local' ||
  (typeof track?.id === 'string' && track.id.startsWith('local-'));

// Keep even old or malformed imports from putting filesystem paths in the
// session, listening history or window messages. The ID alone selects a file.
function localText(value) {
  const label = text(value).trim();
  return /(?:\\|[a-z]:\/|^(?:\/|~\/)|(?:https?|file):\/\/|(?:^|\/)\.\.\/)/i.test(label) ? '' : label;
}

const localArt = url => typeof url === 'string' && /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/local-art\/[a-f0-9]{48}$/.test(url) ? url : '';

export function localTrack(track, runtime = true) {
  if (!isLocalTrack(track)) return null;
  return {
    id:track.id, sourceId:'local', provider:'local', sourceName:'本地音乐',
    title:localText(track.title) || '本地音乐', artist:localText(track.artist), album:localText(track.album),
    ...(runtime && track.cover !== undefined && {cover:localArt(track.cover)}),
    ...(runtime && track.unavailable && {unavailable:true}),
    durationSec:position(track.durationSec), queuedNext:track.queuedNext === true,
  };
}

export async function resolveLocalTrack(track) {
  if (!isLocalTrack(track)) return {ok:false,reason:'本地歌曲编号无效，请重新导入'};
  try {
    const result = await window.animeBox.localMusic.resolve(track.id);
    if (result?.ok && localMusicUrl(result.playUrl)) {
      const {playUrl,cover,lyric,tlyric,format,br,level} = result;
      return {ok:true,playUrl,cover:localArt(cover),lyric,tlyric,format,br,level,resolvedVia:'local'};
    }
    if (result?.ok === false && localText(result.reason)) return {ok:false,reason:localText(result.reason)};
  } catch { /* Filesystem exceptions can contain the original path. */ }
  return {ok:false,reason:'本地歌曲无法播放，请检查文件后重试'};
}

// Persist only the public CDN image name. The loopback port, query strings,
// playback URLs and login data must never become part of a saved cover.
function coverReference(song) {
  const allowed = /^p\d+[a-z]?\.music\.126\.net\/(?:[\w-]+={0,2}\/)*[\w-]+\.(?:jpg|jpeg|png|webp)$/i;
  for (const value of [song.rawCover, song.cover, song.coverRef]) {
    if (!value || typeof value!=='string') continue;
    if (value.length<=512 && allowed.test(value)) return value;
    try {
      let url = new URL(value);
      if (url.protocol==='http:' && url.hostname==='127.0.0.1' && url.pathname==='/proxy-image')
        url = new URL(url.searchParams.get('url'));
      if (!['https:', 'http:'].includes(url.protocol) || url.port || url.username || url.password) continue;
      const ref = url.hostname + url.pathname;
      if (ref.length<=512 && allowed.test(ref)) return ref;
    } catch { /* Missing metadata is repaired by song ID. */ }
  }
  return '';
}

// Share in-flight reads only. A failed response is retryable on the next visit.
const batches = new Map();
let pendingIndex;
export function readLocalIndex(refresh = false) {
  const local = window.animeBox?.localMusic;
  if (!local?.list) return null;
  if (pendingIndex && !refresh) return pendingIndex;
  const job = Promise.resolve().then(() => local.list())
    .then(data => new Map(data.tracks.filter(isLocalTrack).map(row => [row.id,localTrack(row)])))
    .catch(() => null).finally(() => { if (pendingIndex === job) pendingIndex = null; });
  pendingIndex = job;
  return job;
}

function localRow(song, entry) {
  const next = entry ? {...entry,cover:entry.cover || '',queuedNext:song.queuedNext === true}
    : {...song,cover:'',unavailable:true};
  return ['title','artist','album','durationSec','cover','unavailable'].some(key => song[key] !== next[key]) ? next : song;
}

export function refreshLocalRows(songs, index, requested) {
  let changed = false;
  const next = songs.map(song => {
    if (!isLocalTrack(song) || !requested.has(song.id)) return song;
    const row = localRow(song,index.get(song.id));
    if (row !== song) changed = true;
    return row;
  });
  return changed ? next : songs;
}

export function requestCovers(songs, onKnown) {
  const remote = requestOnlineCovers(songs,onKnown);
  if (!songs.some(song => isLocalTrack(song) && song.cover === undefined)) return remote;
  // Only restored songs lack an explicit cover field. Never send file IDs
  // to a cloud endpoint or resolve an audio stream just to restore artwork.
  const pending = readLocalIndex();
  if (!pending) return remote;
  const known = pending.then(rows => rows ? new Map(songs
    .filter(isLocalTrack).map(song => [song.id,rows.get(song.id)])) : new Map());
  if (!remote) return known;
  return Promise.all([known.then(rows => { onKnown?.(rows); return rows; }),remote])
    .then(([a,b]) => new Map([...a,...b]));
}

function requestOnlineCovers(songs, onKnown) {
  const api = window.animeBox?.music;
  if (!api?.trackCovers) return null;
  const missing = new Map();
  for (const song of songs) {
    if (song?.cover || song?.requiresSearch || localCandidate(song) || !/^[1-9]\d*$/.test(String(song?.id))) continue;
    const item = slimSong(song);
    if (!item || !Number.isSafeInteger(Number(item.id))) continue;
    const {id,coverRef} = item;
    missing.set(id,{id,coverRef});
    if (missing.size===MAX_TRACKS) break;
  }
  if (!missing.size) return null;
  const entries=[...missing.values()];
  const known=entries.filter(entry=>entry.coverRef);
  if (known.length && known.length!==entries.length) {
    // A restored image reference only needs the current loopback port. Never
    // put it behind a remote lookup for another song with incomplete metadata.
    const local=coverBatch(api, known).then(covers=>{onKnown?.(covers);return covers;});
    const remote=coverBatch(api, entries.filter(entry=>!entry.coverRef));
    return Promise.all([local,remote]).then(([a,b])=>new Map([...a,...b]));
  }
  return coverBatch(api,entries);
}

function coverBatch(api, entries) {
  const key=JSON.stringify(entries);
  if (!batches.has(key)) {
    const requested=new Set(entries.map(entry=>entry.id));
    const pending=Promise.resolve().then(()=>api.trackCovers(entries))
      .then(rows=>new Map(rows.filter(row=>row?.cover && requested.has(row.id)).map(row=>[row.id,row])))
      .catch(()=>new Map()).finally(()=>batches.delete(key));
    batches.set(key,pending);
  }
  return batches.get(key);
}

export function applyCovers(songs,covers) {
  if (!covers.size) return songs;
  let changed=false;
  const updated=songs.map(song=>{
    if (isLocalTrack(song)) {
      if (song.cover !== undefined || !covers.has(song.id)) return song;
      const row = localRow(song,covers.get(song.id));
      if (row !== song) changed = true;
      return row;
    }
    if (song.cover || song.requiresSearch) return song;
    const art=covers.get(String(song.id));
    if (!art || !slimSong(song)) return song;
    changed=true;
    return {...song,cover:art.cover,rawCover:art.rawCover};
  });
  return changed ? updated : songs;
}

function slimSong(song) {
  if (localCandidate(song)) return localTrack(song,false);
  const id = identifier(song?.id);
  if (!id || !text(song.title)) return null;
  if (song.provider && !['netease','netease-direct'].includes(song.provider)) return null;
  if (song.sourceId && !['netease-web','netease','gd-netease'].includes(song.sourceId)) return null;
  const artists = Array.isArray(song.artists)
    ? song.artists.slice(0, 64).map(a => ({id:identifier(a?.id), name:text(a?.name)})).filter(a => a.name)
    : [];
  const coverRef=coverReference(song);
  return {
    id, title:text(song.title), artist:text(song.artist), album:text(song.album),
    ...(coverRef && {coverRef}),
    artists, albumId:identifier(song.albumId), mvId:identifier(song.mvId),
    sourceId:'netease-web', sourceName:'网易云音乐', provider:'netease',
    durationSec:position(song.durationSec), queuedNext:song.queuedNext === true,
  };
}

// Legacy entries may gain their first artist and album identifiers from the
// metadata lookup. Only copy the public credits from a resolved stream.
export function fillCredits(track, resolved) {
  if (isLocalTrack(track)) {
    const cover = localArt(resolved.cover);
    if (!track.unavailable && cover === track.cover) return track;
    const {unavailable,...available} = track;
    return {...available,cover};
  }
  const updates = {};
  if (!track.cover && resolved.cover && coverReference(resolved)) updates.cover=resolved.cover;
  if (!track.artists?.length && resolved.artists?.length) {
    const song = slimSong({...track,artists:resolved.artists});
    if (song?.artists.length) updates.artists = song.artists;
  }
  for (const key of ['albumId','mvId']) {
    if (!track[key] && identifier(resolved[key])) updates[key] = identifier(resolved[key]);
  }
  return Object.keys(updates).length ? {...track,...updates} : track;
}

export function makeSession(queue, index, seconds, now = Date.now()) {
  if (!Array.isArray(queue) || !Number.isInteger(index) || !slimSong(queue[index])) return null;
  // Keep the active song even if it lies beyond the first 200 tracks of a large playlist.
  const start = Math.max(0, Math.min(index - 30, queue.length - MAX_TRACKS));
  const songs = queue.slice(start, start + MAX_TRACKS).map(slimSong);
  const i = songs.slice(0, index-start).filter(Boolean).length;
  return {at:now, index:i, seconds:position(seconds), songs:songs.filter(Boolean)};
}

export function parseSession(raw, now = Date.now()) {
  try {
    const data = JSON.parse(raw);
    if (!Number.isFinite(data?.at) || data.at > now || now-data.at > LIFETIME ||
        !Array.isArray(data.songs) || !data.songs.length || data.songs.length > MAX_TRACKS ||
        !Number.isInteger(data.index) || !data.songs[data.index]) return null;
    // If the old queue was positioned on an unsupported provider, retain the
    // other songs without applying that provider's playhead to another track.
    const active = data.songs[data.index];
    if (active?.id && active.title && !slimSong(active)) {
      const next = data.songs.findIndex((song,i) => i > data.index && slimSong(song));
      const index = next >= 0 ? next : data.songs.findIndex(song => slimSong(song));
      return index < 0 ? null : makeSession(data.songs,index,0,data.at);
    }
    return makeSession(data.songs, data.index, data.seconds, data.at);
  } catch { return null; }
}

export function restoreSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    const session = parseSession(raw);
    if (raw && !session) localStorage.removeItem(SESSION_KEY);
    return session;
  } catch { return null; }
}

export function saveSession(queue, index, seconds) {
  try {
    const data = makeSession(queue, index, seconds);
    if (data) localStorage.setItem(SESSION_KEY, JSON.stringify(data));
  } catch { /* Playback also works when local storage is unavailable. */ }
}

export function clearSession() {
  try { localStorage.removeItem(SESSION_KEY); } catch {}
}

export function loadRecent() {
  try {
    const songs = JSON.parse(localStorage.getItem(RECENT_KEY));
    if (!Array.isArray(songs)) return [];
    const result = [];
    for (const item of songs.slice(0, MAX_TRACKS)) {
      const song = slimSong(item);
      if (!song || !Number.isSafeInteger(item.playedAt) || item.playedAt < 0) continue;
      result.push({...song, queuedNext:false, playedAt:item.playedAt});
    }
    return result;
  } catch { return []; }
}

export function recordRecent(track, playedAt = Date.now()) {
  const song = slimSong(track);
  if (!song) return;
  const recent = loadRecent().filter(item => item.id !== song.id);
  recent.unshift({...song, queuedNext:false, playedAt});
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(recent.slice(0, MAX_TRACKS))); } catch {}
}

export function clearRecent() {
  try { localStorage.removeItem(RECENT_KEY); } catch {}
}

export function restoreControls() {
  let data;
  try { data = JSON.parse(localStorage.getItem(PREFS_KEY)); } catch {}
  return {
    mode:['one','shuffle','list'].includes(data?.mode) ? data.mode : 'list',
    volume:Number.isFinite(data?.volume) ? Math.min(1,Math.max(0,data.volume)) : 0.85,
    muted:data?.muted === true,
  };
}
export function saveControls(mode,volume,muted) {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify({mode,volume,muted})); } catch {}
}

const validQuality = value => ['auto', 'standard', 'higher', 'exhigh', 'lossless'].includes(value);
const validOffset = n => Number.isInteger(n) && Math.abs(n) <= 10000;

function audioPreferences(data) {
  const preset = EQ_PRESETS.find(p => p.id === data?.eqPreset) || EQ_PRESETS[0];
  const custom = data?.eqPreset === 'custom' && Array.isArray(data.eqBands) &&
    data.eqBands.length === EQ_FREQUENCIES.length && data.eqBands.every(validGain);
  return {
    quality:validQuality(data?.quality) ? data.quality : 'auto',
    lyricOffset:validOffset(data?.lyricOffset) ? data.lyricOffset : 0,
    eqPreset:custom ? 'custom' : preset.id,
    eqBands:custom ? data.eqBands.slice() : preset.bands.slice(),
  };
}

export function restoreAudioPreferences() {
  let data;
  try { data = JSON.parse(localStorage.getItem(AUDIO_KEY)); } catch {}
  return audioPreferences(data);
}

export function saveAudioPreferences(data) {
  try { localStorage.setItem(AUDIO_KEY, JSON.stringify(audioPreferences(data))); } catch {}
}

export function updateAudioPreferences(current, action, value) {
  if (action === 'quality' && validQuality(value) && value !== current.quality) {
    return {...current,quality:value};
  }
  if (action === 'lyricOffset' && validOffset(value) && value !== current.lyricOffset) {
    return {...current,lyricOffset:value};
  }
  if (action === 'eqPreset' && current.eqPreset !== value) {
    const preset = EQ_PRESETS.find(p => p.id === value);
    if (preset) return {...current,eqPreset:preset.id,eqBands:preset.bands.slice()};
  }
  if (action === 'eqBand' && Number.isInteger(value?.index) && value.index >= 0 &&
      value.index < EQ_FREQUENCIES.length && validGain(value.gain)) {
    const eqBands = current.eqBands.slice();
    eqBands[value.index] = value.gain;
    return {...current,eqPreset:'custom',eqBands};
  }
  return current;
}

export function resumeSecond(seconds, duration) {
  return seconds >= 1 && Number.isFinite(duration) && seconds < duration - 1 ? seconds : 0;
}

const same = (a,b) => String(a?.id) === String(b?.id) &&
  (a?.sourceId || a?.provider || 'netease') === (b?.sourceId || b?.provider || 'netease');

// The detached player sends a structured clone, even when selecting within the same queue.
export function sameSongOrder(a, b) {
  return a === b || (a.length === b.length && a.every((song, i) => same(song, b[i])));
}

// Remember successful starts only. Look up by song instead of slot because "play next" moves rows.
export function createPlayHistory() {
  const heard = [];
  return {
    clear() { heard.length = 0; },
    record(song) {
      if (!song || same(heard.at(-1), song)) return;
      const {id, sourceId, provider} = song;
      heard.push({id, sourceId, provider});
      if (heard.length > MAX_TRACKS) heard.shift();
    },
    previous(songs, index) {
      while (heard.length) {
        const last = heard.pop();
        if (same(last, songs[index])) continue;
        const at = songs.findIndex(song => same(song, last) && queuePlayable(song));
        if (at >= 0) return at;
      }
      return null;
    },
  };
}

export function insertNext({songs,index},song) {
  if (!songs.length) return {songs:[song],index:0};
  if (same(songs[index],song)) return {songs,index};
  const before = songs.slice(0,index).filter(s => !same(s,song));
  const after = songs.slice(index+1).filter(s => !same(s,song));
  return {index:before.length,songs:[...before,songs[index],{...song,queuedNext:true},...after]};
}

// Edits retain the active row by position, even for two copies of the same track.
export function editQueue(queue, action, value) {
  const {songs, index} = queue;
  const valid = n => Number.isInteger(n) && n >= 0 && n < songs.length;
  if (action === 'queueClear') return {songs:[], index:0};
  if (action === 'queueAppend') {
    const incoming = Array.isArray(value) ? value : [value];
    if (incoming.length > 10000) return queue;
    const items = [];
    for (const item of incoming) {
      const song = slimSong(item);
      if (!song) continue;
      const row = isLocalTrack(song) ? localTrack(item)
        : {...song,cover:text(item.cover, 2048),rawCover:text(item.rawCover, 2048)};
      items.push({...row, queuedNext:false});
    }
    if (items.length) return {songs:songs.concat(items), index};
  }
  if (action === 'queueRemove' || action === 'queueRemoveMany') {
    const indices = action === 'queueRemove' ? [value] : value;
    if (!Array.isArray(indices) || !indices.length || indices.length > 10000 || !Array.from(indices).every(valid)) return queue;
    const removed = new Set(indices);
    const next = songs.filter((_,i) => !removed.has(i));
    const before = [...removed].filter(i => i < index).length;
    return {songs:next, index:Math.max(0, Math.min(index - before, next.length - 1))};
  }
  if (action === 'queueMove' && valid(value?.from) && valid(value.to) && value.from !== value.to) {
    const {from, to} = value;
    const next = songs.slice();
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved.queuedNext && from !== index ? {...moved,queuedNext:false} : moved);
    const afterRemoval = index - Number(from < index);
    return {songs:next, index:index === from ? to : afterRemoval + Number(to <= afterRemoval)};
  }
  return queue;
}

// An FM feed only grows at its forward edge. Evict old rows, never the
// current or upcoming rows, and remember a longer bounded window of IDs.
export function extendRadio(queue, rows, seen) {
  const capacity = MAX_TRACKS - (queue.songs.length - queue.index);
  if (!Array.isArray(rows) || capacity <= 0) return null;
  const blocked = new Set([...seen,...queue.songs.map(song => String(song.id))]);
  const accepted = [];
  for (const row of rows) {
    const id = String(row?.id);
    if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)) || blocked.has(id) ||
        row.requiresSearch || localCandidate(row) || !slimSong(row)) continue;
    accepted.push(row);
    blocked.add(id);
    if (accepted.length >= capacity) break;
  }
  if (!accepted.length) return null;
  const next = editQueue(queue,'queueAppend',accepted);
  const discard = Math.max(0,next.songs.length - MAX_TRACKS);
  for (const row of accepted) seen.add(String(row.id));
  while (seen.size > MAX_TRACKS * 4) seen.delete(seen.values().next().value);
  return {songs:next.songs.slice(discard),index:next.index - discard};
}

export const queuePlayable = song => !!song && !(isLocalTrack(song) && song.unavailable);

export function stepIndex(songs,index,delta,mode,random = Math.random) {
  if (delta === 1 && songs[index+1]?.queuedNext && queuePlayable(songs[index+1])) return index+1;
  if (mode === 'shuffle' && delta === 1 && songs.length > 1) {
    const eligible = [];
    songs.forEach((song,i) => { if (i !== index && queuePlayable(song)) eligible.push(i); });
    if (eligible.length) return eligible[Math.floor(random() * eligible.length)];
  }
  for (let offset=1;offset<=songs.length;offset++) {
    const at = (index+delta*offset+songs.length) % songs.length;
    if (queuePlayable(songs[at])) return at;
  }
  return -1;
}
