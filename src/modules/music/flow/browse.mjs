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
