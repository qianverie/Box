const { songId,mediaUrl } = require('../services/neteaseMedia.cjs');
const {
  DEFAULT_MUSIC_SOURCES,
  searchMusicAll,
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
  store, streamProxy, shell, session,
  BrowserWindow, getWindow, getAppIconPath,
}) {
  // The latest login attempt or logout supersedes all outstanding account requests.
  let revision = 0, qrKey, expiry;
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
  handle('music:searchAll', (keyword) =>
    searchMusicAll(DEFAULT_MUSIC_SOURCES, keyword, streamProxy, store.getNeteaseAuth())
  );
  handle('music:trackInfo', (track) => {
    const id = songId(track);
    return id ? fetchTrackInfo({id},streamProxy) : null;
  });
  handle('music:resolveTrack', async track => {
    const auth = store.getNeteaseAuth();
    const result = await resolveMusicTrack(track,streamProxy,auth);
    const current = store.getNeteaseAuth();
    if (current?.cookie !== auth?.cookie || current?.profile?.userId !== auth?.profile?.userId) {
      return {ok:false, code:'changed', reason:'网易云账号已切换，请重新播放'};
    }
    return result;
  });
  handle('music:playlistsList', () => store.getJsonList('musicPlaylists', []));
  handle('music:playlistsSave', (lists) => store.saveJsonList('musicPlaylists', lists || []));

  handle('music:editPlaylist', ({ action, id, name }) => {
    const current = store.getJsonList('musicPlaylists', []);
    if (action === 'add' && name?.trim()) {
      current.push({id:require('node:crypto').randomUUID(), name:name.trim(), tracks:[]});
      return store.saveJsonList('musicPlaylists', current);
    }
    if (action === 'remove' && id != null) {
      return store.saveJsonList('musicPlaylists', current.filter(item => item.id !== id));
    }
    throw Error('歌单操作无效');
  });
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
  handle('music:neteaseUserPlaylists', async () => {
    const auth = store.getNeteaseAuth();
    if (!auth?.cookie || !auth?.profile?.userId) return [];
    return fetchNeteaseUserPlaylists(auth.profile.userId, auth.cookie, streamProxy);
  });
  handle('music:neteasePlaylistDetail', (idOrUrl) => {
    const auth = store.getNeteaseAuth();
    return fetchNeteasePlaylistDetail(idOrUrl, auth?.cookie || '', streamProxy);
  });
}

module.exports = { id: 'music', register };
