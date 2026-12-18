const {randomUUID} = require('node:crypto');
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
  let revision = 0, profileRevision = 0, qrKey, expiry, stopping = false;
  let committing, checkingQr, cancelWeb;
  const active = id => !stopping && id === revision && (!modules || modules.enabled('music'));
  function endQr() {
    clearTimeout(expiry);
    if (qrKey) cancelNeteaseQr(qrKey);
    qrKey = checkingQr = undefined;
  }
  function nextSession() {
    revision++;
    committing = undefined;
    cancelWeb?.();
    endQr();
    resetMusicDiscover?.();
    return revision;
  }
  function safeProfile(profile) {
    if (!profile) return null;
    const info = {avatarUrl:mediaUrl(profile.avatarUrl)};
    for (const key of ['userId','nickname','signature','vipType']) {
      if (['string','number'].includes(typeof profile[key])) info[key] = profile[key];
    }
    return info;
  }
  function credentialInfo() {
    const info = store.getNeteaseAuthStatus?.();
    return info?.warning ? {credentialMode:info.mode, credentialWarning:info.warning} : {};
  }
  function status(auth = store.getNeteaseAuth()) {
    return {loggedIn:!!(auth?.cookie && auth.profile), profile:safeProfile(auth?.profile), ...credentialInfo()};
  }
  // A login may wait for OS key access. Reject stale responses both before
  // encryption and immediately before the credential service replaces the file.
  async function login(id, cookie, profile, valid = () => true) {
    const current = () => active(id) && valid();
    if (!current()) return false;
    if (!cookie || !profile?.userId) throw Error('未能核实网易云账号，原登录未改动。请重新登录。');
    const operation = committing = {};
    profileRevision++;
    try {
      const saved = await store.saveNeteaseAuth({cookie, profile:safeProfile(profile), updatedAt:Date.now()}, current);
      return saved !== false && current();
    } finally {
      if (committing === operation) committing = undefined;
    }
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
    return data?.account?.loggedIn ? {...data,account:{...safeProfile(data.account),loggedIn:true}} : data;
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
  if(musicTasks) Object.assign(musicTasks,tasks,{stop(){stopping=true;nextSession();tasks.stop();}});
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
  handle('music:neteaseStatus', async ({ forceRefresh = false } = {}) => {
    const auth = store.getNeteaseAuth();
    if (!auth?.cookie || committing ||
        (!forceRefresh && auth.profile && auth.updatedAt && Date.now() - auth.updatedAt < 10 * 60 * 1000)) {
      return status(auth);
    }
    const sessionId = revision, request = ++profileRevision;
    const current = () => active(sessionId) && request === profileRevision && !committing &&
      store.getNeteaseAuth()?.cookie === auth.cookie;
    const profile = await getNeteaseAccountProfile(auth.cookie);
    if (!current()) return status();
    if (!profile || (auth.profile?.userId && String(auth.profile.userId) !== String(profile.userId))) {
      return {...status(auth), stale:true};
    }
    await store.saveNeteaseAuth({cookie:auth.cookie,profile:safeProfile(profile),updatedAt:Date.now()},current);
    return status();
  });
  handle('music:neteaseQrCreate', async () => {
    const sessionId = nextSession();
    const qr = await createNeteaseQrLogin();
    if (!active(sessionId)) {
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
    if (!qrKey || qrKey !== unikey || !active(sessionId)) return expired;
    if (checkingQr) return {status:'waiting', message:'正在核对扫码结果…'};
    const attempt = checkingQr = {};
    const current = () => active(sessionId) && qrKey === unikey && attempt === checkingQr;
    try {
      const res = await checkNeteaseQrLogin(unikey);
      if (!current()) return expired;
      if (res.status === 'authorized') {
        try {
          if (!res.cookie || !await login(sessionId,res.cookie,res.profile,current)) return expired;
        } catch (error) {
          // The renderer treats a thrown poll as a retryable network failure.
          return {...expired,message:error.message, ...credentialInfo()};
        } finally {
          if (current()) endQr();
        }
      } else if (['expired','risk_blocked'].includes(res.status)) endQr();
      return {
        code: res.code, status: res.status, message: res.message,
        nickname: res.nickname || res.profile?.nickname || '',
        avatarUrl: mediaUrl(res.avatarUrl || res.profile?.avatarUrl),
        profile: safeProfile(res.profile),
        ...credentialInfo(),
      };
    } finally {
      if (attempt === checkingQr) checkingQr = undefined;
    }
  });
  handle('music:neteaseLoginCookie', async (rawCookie) => {
    const sessionId = nextSession();
    const res = await loginNeteaseWithCookie(rawCookie);
    if (!await login(sessionId,res.cookie,res.profile)) throw Error('登录操作已取消');
    return {ok:true, profile:safeProfile(res.profile), ...credentialInfo()};
  });
  handle('music:neteaseOpenWebLogin', async (_, sender) => {
    const sessionId = nextSession();
    // No persist: prefix. Each attempt owns its own in-memory cookie jar.
    const partition = 'netease-login-' + randomUUID();
    const loginSession = session.fromPartition(partition, {cache:false});
    return new Promise((resolve, reject) => {
      let finished = false, checking = false, pollTimer;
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
          partition, contextIsolation: true, nodeIntegration: false, sandbox: true,
        },
      });
      loginWin.setMenuBarVisibility(false);
      loginWin.webContents.setUserAgent(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
      );
      const finish = (result, error) => {
        if (finished) return;
        finished = true;
        clearInterval(pollTimer);
        if (cancelWeb === cancel) cancelWeb = undefined;
        if (error) reject(error);
        else resolve(result);
        // Teardown can race Electron shutdown. Always settle the caller and
        // ask the isolated session to discard the jar even if the window died.
        try { if (!loginWin.isDestroyed()) loginWin.destroy(); } catch {}
        try { loginSession.clearStorageData().catch(() => {}); } catch {}
      };
      const cancel = cancelWeb = () => finish({ok:false,cancelled:true});
      const current = () => !finished && !loginWin.isDestroyed() && active(sessionId);
      const checkCookies = async () => {
        if (!current()) return cancel();
        if (checking) return;
        checking = true;
        try {
          const cookies = await loginSession.cookies.get({domain:'music.163.com'});
          if (!current()) return cancel();
          if (!cookies.some(c => c.name === 'MUSIC_U' && c.value?.length > 10)) return;
          const header = cookies.map(c => c.name + '=' + c.value).join('; ');
          const profile = await getNeteaseAccountProfile(header);
          if (!current()) return cancel();
          if (!profile) return;
          try {
            if (!await login(sessionId,header,profile,current)) return cancel();
            finish({ok:true,profile:safeProfile(profile), ...credentialInfo()});
          } catch (error) { finish(null,error); }
        } catch {
          // The cookie jar or the profile request can be transiently unavailable.
        } finally { checking = false; }
      };
      pollTimer = setInterval(checkCookies, 900);
      loginWin.on('closed', cancel);
      const failed = () => finish(null,Error('无法打开网易云登录页面，请稍后重试'));
      try { loginWin.loadURL('https://music.163.com/#/login').catch(failed); }
      catch { failed(); }
    });
  });
  handle('music:neteaseLogout', async () => {
    nextSession();
    let info = {};
    try { await store.clearNeteaseAuth(); }
    catch (error) {
      // The in-memory session ended. Let IPC notify all windows and reset
      // audio access while still giving the user a way to retry the unlink.
      info = credentialInfo();
      if (info.credentialMode !== 'locked' || store.getNeteaseAuth()) throw error;
    }
    finally {
      // Older versions used only this dedicated login partition. Never clear
      // the default session, browser tabs, or the shared platforms partition.
      try { await session?.fromPartition('persist:netease-login')?.clearStorageData(); }
      catch {
        info.credentialWarning = (info.credentialWarning || '已退出网易云登录。') + '旧登录窗口的数据未能清除。';
      }
    }
    return {ok:true,...info};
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
