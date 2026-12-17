// One navigation, one renderer, one hand-off. Nothing is written to the
// workspace snapshot or retained for the next visit.
let pending;
const routes = new Set(['flow', 'library', 'discover']);

function read(start) {
  const result = {};
  result.promise = (async () => {
    try {
      result.value = await start();
      return result.value;
    } finally {
      result.done = true;
    }
  })();
  // A navigation can be abandoned before the view attaches its error handlers.
  result.promise.catch(() => {});
  return result;
}

export function canReadCloud(status) {
  return status?.loggedIn && !status.stale && !!status.profile?.userId;
}

function start(music, page) {
  const data = {
    local: read(() => music.playlistsList()),
    status: read(() => music.neteaseStatus()),
  };
  data.online = read(async () => {
    const status = await data.status.promise;
    if (data.cancelled || !canReadCloud(status)) return [];
    return music.neteaseUserPlaylists();
  });
  if (page === 'discover') data.discovery = read(() => music.discover({force:false}));
  return data;
}

export function prepareMusicPage({page = 'flow'} = {}) {
  const api = globalThis.window?.animeBox;
  if (!api?.music || !routes.has(page)) return;
  if (pending?.api === api && pending.page === page) return;
  pending?.drop();
  const job = {api, page};
  pending = job;
  const drop = (cancel = true) => {
    if (pending !== job) return;
    pending = undefined;
    if (cancel && job.data) job.data.cancelled = true;
    clearTimeout(timer);
    offWindow?.();
    offCache?.();
  };
  job.drop = drop;
  const timer = setTimeout(drop, 3000);
  timer.unref?.();
  const offWindow = api.windows?.onEvent?.(({type}) => {
    if (['refresh-audio-access', 'netease-changed', 'playlists-changed'].includes(type)) drop();
  });
  const offCache = api.cache?.onChanged?.(({updated, enabled, cleared}) => {
    if ((updated === 'music' && !enabled) || cleared?.includes('music')) drop();
  });
  const begin = allowed => {
    if (pending !== job) return;
    if (allowed === false) drop();
    else job.data = start(api.music, page);
  };
  if (api.cache?.enabled) Promise.resolve(api.cache.enabled('music')).then(begin, () => drop());
  else begin(true);
}

// Rendering can be interrupted or repeated. Only a committed view claims the
// requests. If the policy lookup is still pending, start the normal reads now.
export function peekMusicPage(page) {
  if (pending && pending.api === globalThis.window?.animeBox && pending.page === page) return pending.data;
}

export function takeMusicPage(page) {
  const data = peekMusicPage(page);
  pending?.drop(!data);
  return data || start(window.animeBox.music, page);
}
