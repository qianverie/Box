// Shared by the renderer and the main-process source probe. Only plain episode
// numbers are interchangeable. Keep season, preview, special and part labels.
export function episodeKey(name) {
  const label = String(name ?? '').normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
  if (!label) return '';
  const number = label.match(/^(?:第|ep)?0*(\d+)(?:集|话|話)?$/u);
  return number ? 'number:' + number[1] : 'label:' + label;
}

export function findEpisode(episodes, name) {
  const key = episodeKey(name);
  if (!key) return -1;
  let match = -1;
  for (const [index, episode] of (episodes || []).entries()) {
    if (episodeKey(episode?.name) !== key) continue;
    if (match !== -1) return -1;
    match = index;
  }
  return match;
}
