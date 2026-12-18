const { songId,mediaUrl } = require('../services/neteaseMedia.cjs');
const { fetchTrackCovers, fetchSavedMusic } = require('../services/musicCatalog.cjs');
const { editLocalPlaylist, presentPlaylists, saveLocalPlaylists } = require('../services/musicPlaylists.cjs');
const {
  DEFAULT_MUSIC_SOURCES,
  searchMusicAll,
  fetchMusicCatalog, fetchNeteaseArtistDetail, fetchNeteaseArtistAlbums, fetchNeteaseAlbumDetail,
  fetchMusicRelated, manageMusicCloud, verifyMusicAccount,
  resolveMusicTrack, fetchTrackInfo,
  fetchMusicDiscover, resetMusicDiscover,
  createNeteaseQrLogin, cancelNeteaseQr,
  checkNeteaseQrLogin,
  loginNeteaseWithCookie,
  getNeteaseAccountProfile,
  fetchNeteaseUserPlaylists,
  fetchNeteasePlaylistDetail,
} = require('../services/musicEngine.cjs');

function register(handle, {
  store, streamProxy, shell, session, modules, localMusic, dialog, windows, musicTasks,
  BrowserWindow, getWindow, getAppIconPath,
}) {
  require('./localMusic.cjs').register(handle, {localMusic, getWindow, dialog});
  // The latest login attempt or logout supersedes all outstanding account requests.
  let revision = 0, qrKey, expiry, stopping = false;
  function endQr() {
    clearTimeout(expiry);
    if (qrKey) cancelNeteaseQr(qrKey);
    qrKey = undefined;
  }
  function nextSession() {
    endQr();
    resetMusicDiscover?.();
    return ++revision;
  }
  // Check both the login generation and the stored credentials. Recheck before
  // every write so a logout during an ownership lookup cannot commit a change.
  async function withAccount(task) {
    if (stopping) throw Error('客户端正在关闭');
    const auth = store.getNeteaseAuth();
    const generation = revision, cookie = auth?.cookie, uid = auth?.profile?.userId;
    const checkCurrent = () => {
      if (stopping) throw Error('客户端正在关闭');
      const current = store.getNeteaseAuth();
      if (generation !== revision || cookie !== current?.cookie || uid !== current?.profile?.userId) {
        throw Error('网易云账号已切换，请刷新后重新操作');
      }
      if (modules && !modules.enabled('music')) throw Error('音乐模块已停用');
    };
    const result = await task(auth, checkCurrent);
    checkCurrent();
    return result;
  }
  handle('music:sourcesList', () => DEFAULT_MUSIC_SOURCES);
  handle('music:openOfficial', track => {
    const id = songId(track);
    if (!id) throw Error('这首歌需要在网易云重新搜索');
    return shell.openExternal('https://music.163.com/#/song?id=' + id);
  });
  handle('music:discover', async ({force = false} = {}) => {
    const auth = store.getNeteaseAuth();
    const data = await fetchMusicDiscover(streamProxy,auth,force);
    const current = store.getNeteaseAuth();
    if (current?.cookie !== auth?.cookie || current?.profile?.userId !== auth?.profile?.userId) {
      return {dailyStatus:'changed', account:{loggedIn:false}, sections:[], charts:[], playlists:[]};
    }
    return data;
  });
  handle('music:searchAll', keyword => withAccount(auth =>
    searchMusicAll(DEFAULT_MUSIC_SOURCES, keyword, streamProxy, auth)));
  handle('music:catalog', params => withAccount(auth => fetchMusicCatalog(params, streamProxy, auth)));
  handle('music:saved', params => withAccount((auth, check) => fetchSavedMusic(params, streamProxy, auth, check)));
  handle('music:trackCovers', entries => fetchTrackCovers(entries,streamProxy));
  handle('music:artistDetail', id => withAccount(auth => fetchNeteaseArtistDetail(id, streamProxy, auth)));
  handle('music:artistAlbums', params => withAccount(auth => fetchNeteaseArtistAlbums(params, streamProxy, auth)));
  handle('music:albumDetail', id => withAccount(auth => fetchNeteaseAlbumDetail(id, streamProxy, auth)));
  handle('music:related', params => withAccount((auth, check) =>
    fetchMusicRelated(params, streamProxy, auth, check)));
  let writing = false;
  const exclusive = async work => {
    if (writing) throw Error('上一项网易云更改尚未完成，请稍候');
    writing = true;
    try {
      return await work();
    } finally {
      writing = false;
    }
  };
  const tasks = require('./musicActivity.cjs').register(handle,{
    store,streamProxy,modules,getWindow,windows,withAccount,exclusive,isWriting:()=>writing,
  });
  if(musicTasks) Object.assign(musicTasks,tasks,{stop(){stopping=true;tasks.stop();}});
  handle('music:cloud', async change => {
    const apply = (auth, check) => manageMusicCloud(change, auth, check);
    if (change?.action === 'likes') return withAccount(apply);
    return exclusive(async()=>{
      const result=await withAccount(apply);
      if(change?.action==='like' && result?.ok) tasks.note({side:'cloud',id:change.id,liked:change.liked});
      return result;
    });
  });
  handle('music:trackInfo', (track) => {
    const id = songId(track);
    return id ? fetchTrackInfo({id},streamProxy) : null;
  });
  handle('music:resolveTrack', async payload => {
    // Continue to accept the previous unwrapped track from older windows.
    const {track, quality} = payload && Object.hasOwn(payload, 'track') ? payload : {track:payload};
    const auth = store.getNeteaseAuth();
    const result = await resolveMusicTrack(track,streamProxy,auth,quality);
    const current = store.getNeteaseAuth();
    if (current?.cookie !== auth?.cookie || current?.profile?.userId !== auth?.profile?.userId) {
      return {ok:false, code:'changed', reason:'网易云账号已切换，请重新播放'};
    }
    return result;
  });
  const present = lists => presentPlaylists(lists, streamProxy, localMusic);
  handle('music:playlistsList', () => present(store.getJsonList('musicPlaylists', [])));
  handle('music:playlistsSave', lists => present(saveLocalPlaylists(store, lists, localMusic)));
  handle('music:editPlaylist', change => present(editLocalPlaylist(store, change, localMusic)));
  const safeProfile = profile => profile ? {...profile,avatarUrl:mediaUrl(profile.avatarUrl)} : null;
  handle('music:neteaseStatus', async ({ forceRefresh = false } = {}) => {
    const auth = store.getNeteaseAuth();
    if (!auth?.cookie) return { loggedIn: false, profile: null };
    if (!forceRefresh && auth.profile && auth.updatedAt && Date.now() - auth.updatedAt < 10 * 60 * 1000) {
      return { loggedIn: true, profile: safeProfile(auth.profile) };
    }
    const sessionId = revision;
    const profile = await getNeteaseAccountProfile(auth.cookie);
    if (sessionId !== revision || store.getNeteaseAuth()?.cookie !== auth.cookie) {
      const current = store.getNeteaseAuth();
      return { loggedIn:!!current?.profile, profile:safeProfile(current?.profile) };
    }
    if (!profile || (auth.profile?.userId && String(auth.profile.userId) !== String(profile.userId))) {
      return { loggedIn: Boolean(auth.profile), profile: safeProfile(auth.profile), stale: true };
    }
    const nextAuth = { cookie: auth.cookie, profile, updatedAt: Date.now() };
    store.saveNeteaseAuth(nextAuth);
    return { loggedIn: true, profile };
  });
  handle('music:neteaseQrCreate', async () => {
    const sessionId = nextSession();
    const qr = await createNeteaseQrLogin();
    if (sessionId !== revision) {
      cancelNeteaseQr(qr.unikey);
      throw Error('本次扫码已取消');
    }
    qrKey = qr.unikey;
    expiry = setTimeout(endQr, 5*60*1000);
    expiry.unref?.();
    return qr;
  });
  handle('music:neteaseQrCancel', key => {
    if (key && key === qrKey) endQr();
  });
  handle('music:neteaseQrCheck', async (unikey) => {
    const sessionId = revision;
    const expired = {status:'expired', message:'本次扫码已失效，请刷新'};
    if (!qrKey || qrKey !== unikey) return expired;
    const res = await checkNeteaseQrLogin(unikey);
    if (sessionId !== revision || unikey !== qrKey) return expired;
    if (['authorized','expired','risk_blocked'].includes(res.status)) endQr();
    if (res?.status === 'authorized' && res.cookie) {
      store.saveNeteaseAuth({ cookie: res.cookie, profile: res.profile, updatedAt: Date.now() });
    }
    return {
      code: res.code,
      status: res.status,
      message: res.message,
      nickname: res.nickname || res.profile?.nickname || '',
      avatarUrl: res.avatarUrl || res.profile?.avatarUrl || '',
      profile: res.profile || null,
    };
  });
  handle('music:neteaseLoginCookie', async (rawCookie) => {
    const sessionId = nextSession();
    const res = await loginNeteaseWithCookie(rawCookie);
    if (sessionId !== revision) throw Error('登录操作已取消');
    store.saveNeteaseAuth({ cookie: res.cookie, profile: res.profile, updatedAt: Date.now() });
    return { ok: true, profile: res.profile };
  });
  handle('music:neteaseOpenWebLogin', async (_, sender) => {
    const sessionId = nextSession();
    const loginSession = session.fromPartition('persist:netease-login');
    await loginSession.clearStorageData({ storages: ['cookies'] }).catch(() => {});

    return new Promise((resolve) => {
      let finished = false;
      let pollTimer = null;
      const parent = getWindow(sender);
      const loginWin = new BrowserWindow({
        width: 980,
        height: 680,
        parent: parent && !parent.isDestroyed() ? parent : undefined,
        modal: false,
        icon: getAppIconPath(),
        title: '网易云音乐官方登录（登录成功后将自动同步并关闭）',
        backgroundColor: '#ffffff',
        webPreferences: {
          partition: 'persist:netease-login',
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      loginWin.setMenuBarVisibility(false);
      loginWin.webContents.setUserAgent(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
      );

      const cleanup = () => {
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
      };

      const checkCookies = async () => {
        if (finished || loginWin.isDestroyed()) return;
        try {
          const allCookies = await loginSession.cookies.get({ domain: 'music.163.com' });
          const musicU = allCookies.find((c) => c.name === 'MUSIC_U' && c.value && c.value.length > 10);
          if (!musicU) return;
          const cookieHeader = allCookies.map((c) => `${c.name}=${c.value}`).join('; ');
          const profile = await getNeteaseAccountProfile(cookieHeader);
          if (!profile || finished || loginWin.isDestroyed()) return;
          if (revision !== sessionId) { loginWin.close(); return; }
          finished = true;
          cleanup();
          store.saveNeteaseAuth({ cookie: cookieHeader, profile, updatedAt: Date.now() });
          if (!loginWin.isDestroyed()) loginWin.close();
          resolve({ ok: true, profile });
        } catch {
          // wait for login completion
        }
      };

      pollTimer = setInterval(checkCookies, 900);
      loginWin.on('closed', () => {
        cleanup();
        if (!finished) {
          finished = true;
          resolve({ ok: false, cancelled: true });
        }
      });

      loginWin.loadURL('https://music.163.com/#/login');
    });
  });
  handle('music:neteaseLogout', () => {
    nextSession();
    store.clearNeteaseAuth();
    return { ok: true };
  });
  handle('music:neteaseUserPlaylists', () => withAccount(async (auth, check) => {
    if (!auth?.cookie || !auth?.profile?.userId) return [];
    await verifyMusicAccount(auth, check);
    return fetchNeteaseUserPlaylists(auth.profile.userId, auth.cookie, streamProxy, check);
  }));
  handle('music:neteasePlaylistDetail', idOrUrl => withAccount((auth, check) =>
    fetchNeteasePlaylistDetail(idOrUrl, auth?.cookie || '', streamProxy, check)));
}

module.exports = { id: 'music', register };
