// Adapted from Nemu Music's slimSong / saveResume / restoreResume and playNext.
// The main window alone owns playback. Never persist a resolved stream, cookie or local proxy URL.
export const SESSION_KEY = 'interlude.music.session.v1';
const PREFS_KEY = 'interlude.music.controls.v1';
const MAX_TRACKS = 200;
const LIFETIME = 7 * 24 * 60 * 60 * 1000;
const text = (value, max = 180) => typeof value === 'string' ? value.slice(0, max) : '';
const identifier = value => {
  const s = Number.isSafeInteger(value) ? String(value) : text(value, 256);
  return s && s.length === String(value).length && !/[\s/?#&:]/.test(s) ? s : '';
};
const position = value => Number.isFinite(value) && value > 0 && value < 86400 ? Math.floor(value) : 0;

function slimSong(song) {
  const id = identifier(song?.id);
  if (!id || !text(song.title)) return null;
  if (song.provider && !['netease','netease-direct'].includes(song.provider)) return null;
  if (song.sourceId && !['netease-web','netease','gd-netease'].includes(song.sourceId)) return null;
  return {
    id, title:text(song.title), artist:text(song.artist), album:text(song.album),
    sourceId:'netease-web', sourceName:'网易云音乐', provider:'netease',
    durationSec:position(song.durationSec), queuedNext:song.queuedNext === true,
  };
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
        const at = songs.findIndex(song => same(song, last));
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

export function stepIndex(songs,index,delta,mode,random = Math.random) {
  if (delta === 1 && songs[index+1]?.queuedNext) return index+1;
  if (mode === 'shuffle' && delta === 1 && songs.length > 1) {
    const n = Math.floor(random() * (songs.length-1));
    return n >= index ? n+1 : n;
  }
  return (index+delta+songs.length) % songs.length;
}
