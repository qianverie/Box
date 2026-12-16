// Preserve playlist order while keeping rows aligned, including the final partial row.
export function shelfGrid(width, height, count) {
  const columns = width >= 1390 && count > 20 ? 5 : width >= 966 ? 4 : width >= 663 ? 3 : 2;
  const rows = Math.max(1, Math.min(7, Math.floor(height / 46)));
  const capacity = Math.min(rows, Math.max(4, Math.ceil(Math.min(count, 20) / columns)));
  return { columns, capacity };
}

export function dialRadius(width, count) {
  if (width >= 1340 && count >= 9) return 4;
  if (width >= 980 && count >= 7) return 3;
  return 2;
}

const fold = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, '');

// Return original positions so repeated titles and repeated recordings stay distinct.
export function findPositions(tracks, query) {
  const text = query.normalize('NFKC').trim();
  const jump = /^#(\d+)$/.exec(text);
  if (jump) {
    const i = Number(jump[1]) - 1;
    return i >= 0 && i < tracks.length ? [i] : [];
  }
  const words = text.split(/\s+/).map(fold).filter(Boolean);
  const result = [];
  for (const [i, track] of tracks.entries()) {
    if (!words.length) result.push(i);
    else {
      const key = fold([track.title, track.artist, track.album].join(' '));
      if (words.every(word => key.includes(word))) result.push(i);
    }
  }
  return result;
}

// A compact path into the current library. Album IDs can contain artwork URLs,
// so re-identify an album by its selected song and at most one source playlist.
export function savePosition(view, lists) {
  if (!view) return null;
  const {mode, tab, collection, aim, mark, queueMode} = view;
  if (mode !== 'tracks') return {kind:'shelf', tab, top:Math.round(aim), mark};
  const items = collection.tracks;
  const row = items.length ? ((Math.round(aim) % items.length) + items.length) % items.length : 0;
  const song = items[row];
  const kind = queueMode ? 'queue' : collection.id === 'likes' ? 'likes'
    : collection.id.startsWith('album:') ? 'album' : 'list';
  const source = kind === 'album' ? lists.find(p => p.tracks.includes(song)) : collection;
  return {
    kind, tab, row, song:String(song?.id ?? ''),
    list:kind === 'list' || kind === 'album' ? source?.id : undefined,
  };
}

export function findPosition(place, {lists, albums, liked, queue}) {
  if (!place) return null;
  const {kind, tab, row, song} = place;
  if (kind === 'shelf') return {
    mode:'shelf', tab, collection:queue, queueMode:false, aim:place.top, mark:place.mark,
  };
  const matches = t => String(t?.id) === song;
  const collection = kind === 'queue' ? queue
    : kind === 'album' ? albums.find(p => p.tracks.some(matches))
    : kind === 'likes' ? {id:'likes', name:'喜欢', tracks:liked}
    : lists.find(p => p.id === place.list);
  if (!collection?.tracks.length) return null;
  const tracks = collection.tracks;
  const found = matches(tracks[row]) ? row : tracks.findIndex(matches);
  const mark = found < 0 ? Math.min(row, tracks.length - 1) : found;
  return {mode:'tracks', tab, collection, queueMode:kind === 'queue', aim:mark, mark};
}
