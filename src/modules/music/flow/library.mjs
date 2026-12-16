// The art fallback is never a different record's cover.
export const placeholder =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="#202124"/><g fill="none" stroke="#aaa"><circle cx="256" cy="256" r="194"/><circle cx="256" cy="256" r="75"/><circle cx="256" cy="256" r="7"/></g></svg>',
  );
export function artwork(src) {
  if (!src || typeof src !== 'string') return '';
  try {
    const u = new URL(src);
    if (u.username || u.password) return '';
    if (
      u.protocol === 'https:' &&
      !u.port &&
      (u.hostname === 'music.163.com' || u.hostname.endsWith('.music.126.net'))
    )
      return src;
    if (u.hostname === '127.0.0.1' && u.protocol === 'http:' && u.pathname === '/proxy-image')
      return src;
  } catch {}
  return '';
}
export const trackKey = (t) =>
  t.raw?.key || t.key || 'music::' + (t.sourceId || 'netease-web') + '::' + t.id;
export function asTrack(raw) {
  return {
    raw,
    id: raw.id,
    sourceId: raw.sourceId,
    title: raw.title || '未命名歌曲',
    artist: raw.artist || '',
    album: raw.album || '',
    art: artwork(raw.cover) || artwork(raw.rawCover),
    dur: Math.max(0, Number(raw.durationSec) || 0),
  };
}
// Only count songs actually returned by the music module. No fan-out over the user's collection.
export function indexLibrary(lists, likes, queue) {
  const songs = new Map(),
    albums = new Map();
  for (const t of [...lists.flatMap((p) => p.tracks), ...likes, ...queue]) {
    const key = trackKey(t);
    if (!songs.has(key) || (!songs.get(key).art && t.art)) songs.set(key, t);
  }
  for (const t of songs.values()) {
    if (!t.album) continue;
    const id = 'album:' + (t.raw.albumId || [t.album, t.art || t.artist].join('|'));
    if (!albums.has(id)) albums.set(id, { id, name: t.album, art: t.art, tracks: [] });
    albums.get(id).tracks.push(t);
  }
  return { songs, albums: [...albums.values()] };
}
