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
    if (u.hostname === '127.0.0.1' && u.protocol === 'http:' &&
        (u.pathname === '/proxy-image' || /^\/local-art\/[0-9a-f]{48}$/.test(u.pathname)))
      return src;
  } catch {}
  return '';
}
export const trackKey = (t) =>
  t.raw?.key || t.key || 'music::' + (t.sourceId || 'netease-web') + '::' + t.id;
export function isLocalSong(track) {
  return track?.provider==='local' && track.sourceId==='local' && /^local-[a-f0-9]{64}$/.test(track.id);
}
export function isCloudSong(track) {
  return !!track && !track.requiresSearch &&
    (!track.provider || ['netease','netease-direct'].includes(track.provider)) &&
    (!track.sourceId || ['netease-web','netease','gd-netease'].includes(track.sourceId)) &&
    ['string','number'].includes(typeof track.id) && /^[1-9]\d*$/.test(String(track.id)) &&
    Number.isSafeInteger(Number(track.id));
}
// Old history and local playlists only contain display names. Leave their
// IDs empty so the caller offers a choice instead of guessing a namesake.
export function credits(track) {
  const artists = Array.isArray(track?.artists) && track.artists.filter(a => a?.name);
  if (artists?.length) return artists;
  return String(track?.artist || '').split(/\s+\/\s+/).map(name => name.trim())
    .filter(name => name && name !== '未知歌手').map(name => ({name, id:''}));
}
export function asTrack(raw) {
  if (!isLocalSong(raw) && (raw.requiresSearch || (raw.provider && !['netease','netease-direct'].includes(raw.provider)) ||
      (raw.sourceId && !['netease-web','netease','gd-netease'].includes(raw.sourceId)))) {
    raw={...raw,requiresSearch:true,artists:[],albumId:'',mvId:''};
  }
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
    if (!albums.has(id)) albums.set(id, { id, albumId:t.raw.albumId, name: t.album, art: t.art, tracks: [] });
    albums.get(id).tracks.push(t);
  }
  return { songs, albums: [...albums.values()] };
}
