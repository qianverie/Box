// Compare full navigation targets. A creator's channel and a site's home are
// separate bookmarks even if they use the same origin.
export function siteAddress(value) {
  let url = String(value || '').trim();
  if (!url || /[\r\n\t\\]/.test(url)) return null;
  if (url.startsWith('//')) url = 'https:' + url;
  if (!/^[a-z][\w+.-]*:/i.test(url) || /^[\w.-]+:\d+(?:[/?#]|$)/.test(url)) url = 'https://' + url;
  if (!/^https?:\/\/[^/?#]/i.test(url)) return null;
  try {
    const target = new URL(url);
    if (target.username || target.password || !target.hostname) return null;
    return target;
  } catch {
    return null;
  }
}

export function sameBookmark(sites, url) {
  const target = siteAddress(url);
  return target && sites.find(p => siteAddress(p.url)?.href === target.href);
}

export function moveBookmark(sites, from, to) {
  const i = sites.findIndex(p => p.id === from);
  const j = sites.findIndex(p => p.id === to);
  if (i < 0 || j < 0 || i === j) return sites;
  const ordered = [...sites];
  ordered.splice(j, 0, ...ordered.splice(i, 1));
  return ordered;
}

export function mergeDefaults(sites, defaults) {
  const merged = [...sites];
  for (const item of defaults) {
    if (sameBookmark(merged, item.url)) continue;
    // The original id might now point to a channel chosen by the user.
    merged.push(merged.some(p => p.id === item.id) ? {...item, id:crypto.randomUUID()} : item);
  }
  return merged;
}
