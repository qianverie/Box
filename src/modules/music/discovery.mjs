// Login and daily-song responses can complete in either order, including across windows.
export function dailyForAccount(discovery, status) {
  const owner = discovery?.account?.userId;
  if (!owner || !status?.loggedIn || discovery.dailyStatus !== 'ready' ||
      String(owner) !== String(status.profile?.userId)) return null;
  return discovery.sections?.find(s => s.key === 'daily' && s.items?.length) || null;
}

export function quickPlayList(discovery, status) {
  if (status?.loggedIn || discovery?.dailyStatus !== 'guest') {
    return dailyForAccount(discovery,status)?.items || [];
  }
  return discovery.sections?.find(s => ['acg','hot'].includes(s.key))?.items || [];
}

export function dailyNotice(discovery, status) {
  if (!discovery?.dailyStatus || dailyForAccount(discovery,status)) return '';
  switch (discovery.dailyStatus) {
    case 'guest': return status?.loggedIn ? '登录状态已变化，请刷新每日推荐。' : '';
    case 'empty': return '网易云今天还没有返回日推歌曲。';
    case 'expired': return '网易云登录已过期，请重新登录后获取每日推荐。';
    case 'unverified': return '暂时无法核实当前网易云账号，请刷新或重新登录。';
    case 'ready':
    case 'changed': return '当前账号与推荐列表不一致，请刷新后重试。';
    default: return '暂时无法获取网易云每日推荐，请稍后重试。';
  }
}

// Use small artwork for the list and retry the original through the same image proxy.
export function coverThumbnail(src, size) {
  if (!src) return '';
  try {
    const url = new URL(src);
    const proxied = url.hostname === '127.0.0.1' && url.pathname === '/proxy-image';
    const target = proxied ? new URL(url.searchParams.get('url')) : url;
    if (!target.hostname.endsWith('.music.126.net') || target.search || target.protocol !== 'https:') return src;
    target.searchParams.set('param',size + 'y' + size);
    if (proxied) url.searchParams.set('url',target.href);
    return url.href;
  } catch { return src; }
}
