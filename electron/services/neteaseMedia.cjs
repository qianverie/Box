// Only accept a NetEase song ID. Historical NetEase favorites keep their storage
// key, but never supply a playback URL, alternative track ID, or lyric ID.
function songId(track) {
  if (!track || (track.provider && !['netease','netease-direct'].includes(track.provider))) return '';
  if (track.sourceId && !['netease-web','netease','gd-netease'].includes(track.sourceId)) return '';
  const id = track.id;
  if (typeof id !== 'number' && typeof id !== 'string') return '';
  return /^[1-9]\d*$/.test(String(id)) && Number.isSafeInteger(Number(id)) ? String(id) : '';
}

function mediaUrl(raw) {
  if (typeof raw !== 'string' || !raw) return '';
  try {
    const url = new URL(raw);
    if (!['http:','https:'].includes(url.protocol) || url.username || url.password || url.port) return '';
    if (url.hostname !== 'music.163.com' && !url.hostname.endsWith('.music.126.net')) return '';
    url.protocol = 'https:';
    return url.href;
  } catch { return ''; }
}

function coverUrl(raw) {
  if (!raw) return '';
  try {
    const url = new URL(raw);
    // Old records may contain a loopback image URL from a different run.
    if (url.hostname === '127.0.0.1' && url.pathname === '/proxy-image') {
      return mediaUrl(url.searchParams.get('url'));
    }
    return mediaUrl(raw);
  } catch { return ''; }
}

// Check every hop, including redirects issued by a CDN. Never forward account cookies to media hosts.
async function fetchMedia(raw, {method,headers,signal}) {
  let target = mediaUrl(raw);
  const clean = { Referer:'https://music.163.com/' };
  for (const key of ['Accept','User-Agent','Range']) if (headers?.[key]) clean[key] = headers[key];
  for (let hop=0; target && hop<=3; hop++) {
    const response = await fetch(target,{method,headers:clean,signal,redirect:'manual'});
    if (![301,302,303,307,308].includes(response.status)) return response;
    await response.body?.cancel();
    const next = response.headers.get('location');
    target = next ? mediaUrl(new URL(next,target).href) : '';
  }
  throw Error('网易云媒体地址无效，请稍后重试');
}

function presentMusic(item, streamProxy) {
  const {playUrl,rawUrl,rawCover,cover,lyricId,urlId,...record} = item;
  const id = songId(item);
  const image = id && coverUrl(rawCover || cover);
  return {
    ...record, requiresSearch:!id,
    sourceName:id ? '网易云音乐' : '旧收藏 · 需重新搜歌',
    cover:image && streamProxy?.buildImageProxyUrl ? streamProxy.buildImageProxyUrl(image,'https://music.163.com/') : image,
  };
}
module.exports = {songId,mediaUrl,coverUrl,fetchMedia,presentMusic};
