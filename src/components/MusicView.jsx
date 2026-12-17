import FlowPlayer from '../modules/music/flow/FlowPlayer.jsx';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { usePageState } from '../core/ViewFrame.jsx';
import MusicCover from '../modules/music/MusicCover.jsx';
import { dailyForAccount, dailyNotice } from '../modules/music/discovery.mjs';
import { canReadCloud, peekMusicPage, takeMusicPage } from '../modules/music/firstScreen.mjs';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  CheckCircle2,
  Crown,
  Disc3,
  ExternalLink,
  Globe,
  Heart,
  KeyRound,
  Link2,
  ListMusic,
  ListPlus,
  Loader2,
  LogOut,
  Music2,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { parseLrc, lyricIndex } from '../modules/music/lyrics.mjs';
import CrossMediaBar from './CrossMediaBar.jsx';

function formatCount(n) {
  const num = Number(n || 0);
  if (num >= 100000000) return `${(num / 100000000).toFixed(1)}亿`;
  if (num >= 10000) return `${Math.round(num / 10000)}万`;
  return String(num);
}

export default function MusicView({
  active = true, transport, audioQueue, audioIndex, onChangePage, startFocused,
  subPage, // 'discover' | 'search' | 'library' | 'sources' | 'stage'
  searchQuery,
  searchLoading,
  searchResults,
  favorites,
  activeTrack, playing,
  resolvedTrack,
  audioCurrentTime,
  onPlayTrack,
  onQueueNext,
  onToggleFavorite,
  onBackFromStage,
  onJumpCrossMedia,
}) {
  const seed = peekMusicPage(subPage);
  const opening = useRef(null);
  const localRevision = useRef(0);
  const [discover, setDiscover] = useState(() => seed?.discovery?.value || { account: { loggedIn: false }, charts: [], playlists: [], sections: [] });
  const [loadingDiscover, setLoadingDiscover] = useState(subPage === 'discover' && !seed?.discovery?.done);
  const [playlists, setPlaylists] = useState(() => seed?.local.value || []);
  // Flow can draw the seeded shelf immediately. Request the first playlist's
  // metadata only after the view claims the navigation.
  const [localReady, setLocalReady] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [editingList, setEditingList] = useState(false);
  const [editFailure, setEditFailure] = useState(false);
  const [removeId, setRemoveId] = useState(null);
  const [showCloud, setShowCloud] = usePageState('showCloud', false);
  const [actionStatus, setActionStatus] = useState('');
  const [queuedKey, setQueuedKey] = useState('');
  const queuedTimer = useRef(null);
  useEffect(() => () => clearTimeout(queuedTimer.current), []);

  // NetEase account state
  const [neteaseStatus, setNeteaseStatus] = useState(() => seed?.status.value || { loggedIn: false, profile: null });
  const [userNeteasePlaylists, setUserNeteasePlaylists] = useState(() => seed?.online.value || []);
  const [accountPending, setAccountPending] = useState(!seed?.online.done);
  const [accountError, setAccountError] = useState('');
  const [loadingUserPlaylists, setLoadingUserPlaylists] = useState(false);

  // Playlist / Chart detail drawer state
  const [openedPlaylist, setOpenedPlaylist] = useState(null); // { playlist, tracks }
  const [playlistPlace, setPlaylistPlace] = usePageState('playlist', null);
  const [flowPlace, setFlowPlace] = usePageState('player', {});
  const playlistRequest = useRef(0);
  const playlistRoot = useRef(null);
  const pendingScroll = useRef(null);
  const [loadingPlaylist, setLoadingPlaylist] = useState(false);
  const [openingId, setOpeningId] = useState(null);
  const [playlistFilter, setPlaylistFilter] = usePageState('playlistFilter', '');
  const [importPlInput, setImportPlInput] = useState('');
  const [importError, setImportError] = useState('');

  // Login modal state
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [loginTab, setLoginTab] = useState('web'); // 'web' | 'qr' | 'cookie'
  const [webLoginPending, setWebLoginPending] = useState(false);
  const [webLoginError, setWebLoginError] = useState('');
  const [qrState, setQrState] = useState({ loading: false, unikey: '', qrDataUrl: '', status: '', message: '', nickname: '' });
  const [cookieInput, setCookieInput] = useState('');
  const [cookieError, setCookieError] = useState('');
  const [cookieSubmitting, setCookieSubmitting] = useState(false);
  const qrTimerRef = useRef(null);
  const qrKey = useRef(null);
  const qrRevision = useRef(0);
  const accountRevision = useRef(0);
  const discoverRevision = useRef(0);

  const stopQrPolling = () => {
    qrRevision.current++;
    if (qrKey.current) {
      window.animeBox.music.neteaseQrCancel(qrKey.current).catch(() => {});
      qrKey.current = null;
    }
    if (qrTimerRef.current) {
      clearInterval(qrTimerRef.current);
      qrTimerRef.current = null;
    }
  };

  const loadAccountAndUserPlaylists = async (first = null) => {
    const ticket = ++accountRevision.current;
    if (!first && opening.current) opening.current.cancelled = true;
    setAccountPending(!first?.online.done);
    setAccountError('');
    try {
      const st = await (first?.status.promise ?? window.animeBox.music.neteaseStatus());
      if (ticket !== accountRevision.current) return;
      const next = st || { loggedIn: false, profile: null };
      setNeteaseStatus(next);
      if (canReadCloud(next)) {
        setLoadingUserPlaylists(!first?.online.done);
        try {
          const pls = await (first?.online.promise ?? window.animeBox.music.neteaseUserPlaylists());
          if (ticket === accountRevision.current) setUserNeteasePlaylists(pls || []);
        } finally {
          if (ticket === accountRevision.current) setLoadingUserPlaylists(false);
        }
      } else {
        setUserNeteasePlaylists([]);
      }
    } catch {
      if (ticket === accountRevision.current) setAccountError('网易云歌单读取失败');
    } finally {
      if (ticket === accountRevision.current) {
        setAccountPending(false);
        setLoadingUserPlaylists(false);
      }
    }
  };

  const loadDiscover = async (force = false, initial = null) => {
    const ticket = ++discoverRevision.current;
    setLoadingDiscover(!initial?.done);
    try {
      const res = await (initial?.promise ?? window.animeBox.music.discover({ force }));
      if (ticket === discoverRevision.current && res) setDiscover(res);
    } catch {
      if (ticket === discoverRevision.current) setDiscover({dailyStatus:'unavailable',sections:[]});
    } finally {
      if (ticket === discoverRevision.current) setLoadingDiscover(false);
    }
  };

  React.useLayoutEffect(() => {
    // StrictMode replays effects in the same commit. Both passes share the
    // hand-off, including when the page was opened without a preload.
    const initial = opening.current ??= takeMusicPage(subPage);
    initial.cancelled = false;
    if (seed && seed !== initial) {
      // A session event or cache clear arrived between render and commit.
      setNeteaseStatus({loggedIn:false,profile:null});
      setUserNeteasePlaylists([]);
      setPlaylists([]);
      setDiscover({sections:[]});
    }
    if (initial.local.done) setLocalReady(true);
    const reload = async (rows = window.animeBox.music.playlistsList()) => {
      const ticket = ++localRevision.current;
      try {
        const items = await rows;
        if (ticket === localRevision.current) setPlaylists(items || []);
      } catch {
        // Keep the current list if a background refresh fails.
      } finally {
        if (ticket === localRevision.current) setLocalReady(true);
      }
    };
    let remoteChange = false;
    const off = window.animeBox.windows.onEvent(e => {
      if (e.type === 'playlists-changed') reload();
      if (e.type === 'refresh-audio-access' || e.type === 'netease-changed') {
        // Other windows receive both events. The initiating window handles
        // its own successful login after the access reset.
        if (remoteChange && e.type === 'refresh-audio-access') {
          remoteChange = false;
          return;
        }
        remoteChange = e.type === 'netease-changed';
        if (opening.current) opening.current.cancelled = true;
        accountRevision.current++;
        discoverRevision.current++;
        setAccountError('');
        setAccountPending(false);
        setLoadingUserPlaylists(false);
        setLoadingDiscover(false);
        setShowCloud(false);
        setImportError('');
        setImportPlInput('');
        playlistRequest.current++;
        pendingScroll.current = null;
        setLoadingPlaylist(false);
        setOpenedPlaylist(null);
        setPlaylistPlace(null);
        setPlaylistFilter('');
        setFlowPlace({});
        setNeteaseStatus({loggedIn:false,profile:null});
        setDiscover({sections:[]});
        setUserNeteasePlaylists([]);
        if (remoteChange) {
          loadAccountAndUserPlaylists();
          if (subPage === 'discover') loadDiscover(false);
        }
      }
    });
    Promise.all([
      reload(initial.local.promise),
      loadAccountAndUserPlaylists(initial),
      initial.discovery && loadDiscover(false, initial.discovery),
    ]).then(() => {
      if (opening.current === initial) opening.current = null;
    });
    return () => {
      off();
      if (opening.current) opening.current.cancelled = true;
      stopQrPolling();
      localRevision.current++;
      accountRevision.current++;
      discoverRevision.current++;
      playlistRequest.current++;
    };
  }, []);

  useEffect(() => {
    // Re-read the one selected playlist. Never keep a pasted link, account or track list in the page record.
    if (playlistPlace?.id) openNeteasePlaylist(playlistPlace.id, true);
  }, [subPage]);

  const startQrFlow = async () => {
    stopQrPolling();
    const ticket = qrRevision.current;
    setQrState({ loading: true, unikey: '', qrDataUrl: '', status: 'waiting', message: '正在生成网易云二维码...', nickname: '' });
    try {
      const created = await window.animeBox.music.neteaseQrCreate();
      if (ticket !== qrRevision.current) {
        await window.animeBox.music.neteaseQrCancel(created.unikey);
        return;
      }
      qrKey.current = created.unikey;
      setQrState({
        loading: false,
        unikey: created.unikey,
        qrDataUrl: created.qrDataUrl,
        status: 'waiting',
        message: '请打开手机网易云音乐 App 扫码',
        nickname: '',
      });

      let checking = false;
      qrTimerRef.current = setInterval(async () => {
        if (checking || ticket !== qrRevision.current) return;
        checking = true;
        try {
          const chk = await window.animeBox.music.neteaseQrCheck(created.unikey);
          if (!chk || ticket !== qrRevision.current) return;
          if (chk.status === 'authorized') {
            stopQrPolling();
            setQrState((prev) => ({
              ...prev,
              status: 'authorized',
              message: `欢迎回来，${chk.profile?.nickname || '网易云用户'}`,
              nickname: chk.profile?.nickname || '',
            }));
            setNeteaseStatus({ loggedIn: true, profile: chk.profile });
            qrTimerRef.current = setTimeout(() => {
              setLoginModalOpen(false);
              loadAccountAndUserPlaylists();
              loadDiscover(true);
            }, 600);
          } else if (chk.status === 'expired' || chk.status === 'risk_blocked') {
            stopQrPolling();
            setQrState((prev) => ({
              ...prev,
              status: chk.status,
              message: chk.message || (chk.status === 'expired' ? '二维码已过期，请点击刷新' : '风控拦截，请改用官方窗口登录'),
            }));
          } else {
            setQrState((prev) => ({
              ...prev,
              status: chk.status,
              message: chk.message || prev.message,
              nickname: chk.nickname || prev.nickname,
            }));
          }
        } catch {
          // A transient check failure can be retried by the next tick.
        } finally { checking = false; }
      }, 2000);
    } catch (err) {
      if (ticket !== qrRevision.current) return;
      setQrState({ loading: false, unikey: '', qrDataUrl: '', status: 'expired', message: err.message || '二维码获取失败', nickname: '' });
    }
  };

  useEffect(() => {
    if (!active || !loginModalOpen) {
      if (loginModalOpen) setLoginModalOpen(false);
      setCookieInput('');
      setCookieError('');
    }
    if (active && loginModalOpen && loginTab === 'qr') {
      startQrFlow();
    } else {
      stopQrPolling();
    }
    return () => stopQrPolling();
  }, [active, loginModalOpen, loginTab]);

  const handleOpenWebLogin = async () => {
    setWebLoginPending(true);
    setWebLoginError('');
    try {
      const res = await window.animeBox.music.neteaseOpenWebLogin();
      if (res?.ok && res?.profile) {
        setNeteaseStatus({ loggedIn: true, profile: res.profile });
        setLoginModalOpen(false);
        await loadAccountAndUserPlaylists();
        await loadDiscover(true);
      } else if (!res?.cancelled) {
        setWebLoginError('未检测到有效登录 Cookie，请重试或尝试 Cookie 粘贴');
      }
    } catch (err) {
      setWebLoginError(err.message || '打开网易云登录窗失败');
    } finally {
      setWebLoginPending(false);
    }
  };

  const handleCookieLogin = async (e) => {
    e.preventDefault();
    if (!cookieInput.trim()) return;
    setCookieSubmitting(true);
    setCookieError('');
    try {
      const res = await window.animeBox.music.neteaseLoginCookie(cookieInput.trim());
      setNeteaseStatus({ loggedIn: true, profile: res.profile });
      setLoginModalOpen(false);
      setCookieInput('');
      await loadAccountAndUserPlaylists();
      await loadDiscover(true);
    } catch (err) {
      setCookieError(err.message || 'Cookie 登录失败');
    } finally {
      setCookieSubmitting(false);
    }
  };

  const handleLogoutNetease = async () => {
    if (opening.current) opening.current.cancelled = true;
    accountRevision.current++;
    discoverRevision.current++;
    stopQrPolling();
    await window.animeBox?.music.neteaseLogout();
    setNeteaseStatus({ loggedIn: false, profile: null });
    setDiscover({sections:[]});
    setUserNeteasePlaylists([]);
    if (subPage === 'discover') {
      loadDiscover(true);
    }
  };

  const closePlaylist = () => {
    playlistRequest.current++;
    pendingScroll.current = playlistPlace;
    setOpenedPlaylist(null);
    setLoadingPlaylist(false);
    setPlaylistPlace(null);
    setPlaylistFilter('');
  };

  React.useLayoutEffect(() => {
    const place = pendingScroll.current;
    const main = playlistRoot.current?.closest('main');
    if (!place || !main || (!openedPlaylist && (loadingDiscover || accountPending))) return;
    pendingScroll.current = null;
    main.scrollTop = place.top;
    if (place.id) {
      const cards = playlistRoot.current.querySelectorAll('[data-playlist]');
      Array.from(cards).find(card => card.dataset.playlist === place.id)?.focus({preventScroll:true});
    }
  }, [openedPlaylist, loadingDiscover, accountPending, playlistPlace]);

  const openNeteasePlaylist = async (idOrUrl, restoring = false) => {
    const ticket = ++playlistRequest.current;
    const top = playlistRoot.current?.closest('main')?.scrollTop || 0;
    setOpeningId(idOrUrl);
    setLoadingPlaylist(true);
    setImportError('');
    if (!restoring) setPlaylistFilter('');
    try {
      const res = await window.animeBox.music.neteasePlaylistDetail(idOrUrl);
      if (ticket !== playlistRequest.current) return;
      if (!res?.ok || !res.playlist?.id || !Array.isArray(res.tracks)) throw Error('歌单读取失败');
      if (!restoring) {
        setPlaylistPlace({id:String(res.playlist.id),top});
        pendingScroll.current = {top:0};
      }
      setOpenedPlaylist(res);
    } catch (err) {
      if (ticket !== playlistRequest.current) return;
      if (restoring) closePlaylist();
      setImportError(err.message || '歌单读取失败');
      setActionStatus(err.message || '歌单读取失败');
      setTimeout(() => setActionStatus(''), 3000);
    } finally {
      if (ticket === playlistRequest.current) setLoadingPlaylist(false);
    }
  };

  useEffect(() => {
    if (!active || (subPage !== 'library' && !playlistPlace)) return;
    const back = event => {
      if (event.defaultPrevented || event.isComposing || event.repeat ||
        (event.key !== 'Escape' && event.key !== 'BrowserBack' && !(event.altKey && event.key === 'ArrowLeft')) ||
        document.querySelector('dialog[open], [popover]:popover-open')) return;
      event.preventDefault();
      if (loginModalOpen) setLoginModalOpen(false);
      else if (removeId !== null) setRemoveId(null);
      else if (playlistPlace || loadingPlaylist) closePlaylist();
      else onChangePage?.('flow');
    };
    window.addEventListener('keydown', back);
    return () => window.removeEventListener('keydown', back);
  }, [active, subPage, loginModalOpen, playlistPlace, loadingPlaylist, onChangePage, removeId]);

  const editList = async (action, id) => {
    if (editingList) return;
    setEditingList(true);
    setEditFailure(false);
    try {
      const rows = await window.animeBox.music.editPlaylist(action === 'add'
        ? {action, name:newPlaylistName.trim()} : {action, id});
      if (!Array.isArray(rows)) throw Error();
      localRevision.current++;
      setLocalReady(true);
      setPlaylists(rows);
      if (action === 'add') setNewPlaylistName('');
      setRemoveId(null);
    } catch {
      setEditFailure(true);
    } finally { setEditingList(false); }
  };
  const lyrics = useMemo(() => parseLrc(resolvedTrack?.lyric,resolvedTrack?.tlyric),
    [resolvedTrack?.lyric,resolvedTrack?.tlyric]);
  const activeLyricIdx = lyricIndex(lyrics,audioCurrentTime);
  const lyricPanel = useRef(null);
  const manualUntil = useRef(0);
  const pauseFollow = () => { manualUntil.current = Date.now() + 4000; };
  useEffect(() => {
    const panel = lyricPanel.current;
    const line = panel?.children[activeLyricIdx];
    if (!line || Date.now() < manualUntil.current) return;
    panel.scrollTo({
      top:line.offsetTop - (panel.clientHeight-line.offsetHeight)/2,
      behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }, [subPage,lyrics,activeLyricIdx]);

  const openOfficial = async track => {
    try { await window.animeBox.music.openOfficial({id:track.id, provider:track.provider, sourceId:track.sourceId}); }
    catch { setActionStatus('无法打开网易云歌曲页，请检查默认浏览器'); }
  };

  const renderAccountPill = () => {
    if (neteaseStatus.loggedIn && neteaseStatus.profile) {
      const p = neteaseStatus.profile;
      return (
        <div className="flex items-center gap-2 rounded-full border border-white/[0.1] bg-white/[0.04] pl-1.5 pr-3 py-1 backdrop-blur-md">
          {p.avatarUrl ? (
            <img src={p.avatarUrl} alt={p.nickname} className="w-6 h-6 rounded-full object-cover border border-white/15" />
          ) : (
            <div className="w-6 h-6 rounded-full bg-white/10 flex items-center justify-center">
              <User className="w-3.5 h-3.5 text-zinc-300" />
            </div>
          )}
          <span className="text-xs font-medium text-white max-w-[120px] truncate">{p.nickname}</span>
          {subPage === 'discover' && ['expired','unverified'].includes(discover.dailyStatus) ? (
            <span className="text-amber-400 text-[11px]">{discover.dailyStatus === 'expired' ? '登录已过期' : '待核实'}</span>
          ) : p.vipType > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/30 text-[10px] text-amber-200 inline-flex items-center gap-0.5">
              <Crown className="w-2.5 h-2.5" />
              VIP
            </span>
          )}
          <button
            onClick={() => setLoginModalOpen(true)}
            className="text-[11px] text-zinc-400 hover:text-white cursor-pointer ml-1"
            title="切换网易云账号"
          >
            切换
          </button>
          <button
            onClick={handleLogoutNetease}
            className="text-zinc-500 hover:text-rose-400 cursor-pointer"
            title="退出网易云账号"
          >
            <LogOut className="w-3.5 h-3.5" />
          </button>
        </div>
      );
    }
    return (
      <button
        onClick={() => setLoginModalOpen(true)}
        className="px-3.5 py-1.5 rounded-full border border-white/[0.12] bg-white/[0.05] hover:bg-white/[0.12] text-xs text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
      >
        <QrCode className="w-3.5 h-3.5 text-zinc-300" />
        绑定网易云账号
      </button>
    );
  };

  const renderLoginModal = () => {
    if (!active || !loginModalOpen) return null;
    // Keep the login dialog above the player and the workspace chrome.
    return createPortal(
      <div
        className="anim-backdrop fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        onClick={() => setLoginModalOpen(false)}
      >
        <div
          className="anim-modal w-full max-w-md max-h-full overflow-y-auto rounded-3xl border border-white/[0.12] bg-[#0e1017]/95 p-6 shadow-2xl space-y-5"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-white">连接你的网易云账号</h2>
            </div>
            <button
              onClick={() => setLoginModalOpen(false)}
              className="p-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.12] text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-white/[0.04] border border-white/[0.06]">
            <button
              onClick={() => setLoginTab('web')}
              className={`py-2 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                loginTab === 'web' ? 'bg-white text-black font-semibold' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              官方窗口
            </button>
            <button
              onClick={() => setLoginTab('qr')}
              className={`py-2 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                loginTab === 'qr' ? 'bg-white text-black font-semibold' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <QrCode className="w-3.5 h-3.5" />
              内置扫码
            </button>
            <button
              onClick={() => setLoginTab('cookie')}
              className={`py-2 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                loginTab === 'cookie' ? 'bg-white text-black font-semibold' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              Cookie
            </button>
          </div>

          {loginTab === 'web' ? (
            <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-5 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-white/[0.07] border border-white/[0.1] mx-auto flex items-center justify-center">
                <Globe className="w-6 h-6 text-white" />
              </div>
              {webLoginError && <p className="text-xs text-rose-400">{webLoginError}</p>}
              <button
                onClick={handleOpenWebLogin}
                title="登录成功后将保存网易云登录凭据"
                disabled={webLoginPending}
                className="w-full h-10 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {webLoginPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Globe className="w-4 h-4" />}
                {webLoginPending ? '请在弹出的网易云窗口完成登录...' : '打开网易云官方登录窗'}
              </button>
            </div>
          ) : loginTab === 'qr' ? (
            <div className="flex flex-col items-center text-center space-y-4 py-2">
              <div className="relative w-48 h-48 rounded-2xl bg-white p-2.5 flex items-center justify-center shadow-lg">
                {qrState.loading ? (
                  <Loader2 className="w-7 h-7 animate-spin text-zinc-800" />
                ) : qrState.qrDataUrl ? (
                  <img src={qrState.qrDataUrl} alt="网易云扫码登录" className="w-full h-full object-contain" />
                ) : (
                  <span className="text-xs text-zinc-500">二维码加载失败</span>
                )}
                {(qrState.status === 'expired' ||
                  qrState.status === 'risk_blocked' ||
                  qrState.status === 'scanned' ||
                  qrState.status === 'authorized') && (
                  <div className="absolute inset-0 rounded-2xl bg-[#0b0c12]/90 backdrop-blur-xs flex flex-col items-center justify-center p-4 gap-2">
                    {qrState.status === 'authorized' ? (
                      <CheckCircle2 className="w-8 h-8 text-emerald-400" />
                    ) : qrState.status === 'scanned' ? (
                      <Loader2 className="w-7 h-7 animate-spin text-white" />
                    ) : (
                      <RefreshCw className="w-6 h-6 text-zinc-300" />
                    )}
                    <p className="text-xs text-white font-medium">{qrState.message}</p>
                    {qrState.status === 'expired' && (
                      <button
                        onClick={startQrFlow}
                        className="px-3 py-1 rounded-lg bg-white text-black text-xs font-semibold cursor-pointer"
                      >
                        刷新二维码
                      </button>
                    )}
                    {qrState.status === 'risk_blocked' && (
                      <button
                        onClick={() => {
                          setLoginTab('web');
                          handleOpenWebLogin();
                        }}
                        className="px-3 py-1.5 rounded-lg bg-white text-black text-xs font-semibold cursor-pointer"
                      >
                        改用官方窗口登录
                      </button>
                    )}
                  </div>
                )}
              </div>
              <div className="space-y-1">
                <p className="text-xs text-zinc-300">{qrState.message}</p>
              </div>
            </div>
          ) : (
            <form onSubmit={handleCookieLogin} className="space-y-3">
              <textarea
                value={cookieInput}
                onChange={(e) => setCookieInput(e.target.value)}
                rows={4}
                placeholder="粘贴网页端网易云 MUSIC_U 值或完整 Cookie 字符串..."
                className="w-full rounded-2xl bg-black/50 border border-white/[0.1] p-3 text-xs text-white placeholder-zinc-500 outline-none focus:border-white/30"
              />
              {cookieError && <p className="text-xs text-rose-400">{cookieError}</p>}
              <button
                type="submit"
                disabled={cookieSubmitting || !cookieInput.trim()}
                className="w-full h-10 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold disabled:opacity-50 cursor-pointer flex items-center justify-center gap-1.5"
              >
                {cookieSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                验证并绑定账号
              </button>
            </form>
          )}
        </div>
      </div>,
      document.body
    );
  };

  const renderTrackRow = (track, listQueue, idx, compact = false) => {
    const isPlayingThis = activeTrack?.id === track.id && activeTrack?.sourceId === track.sourceId;
    const favKey = track.key || `music::${track.sourceId}::${track.id}`;
    const play = () => {
      if (track.requiresSearch) {
        onJumpCrossMedia('music',[track.title,track.artist].filter(Boolean).join(' '));
        return;
      }
      const queue = listQueue.filter(song => !song.requiresSearch);
      onPlayTrack(track, queue, queue.indexOf(track));
    };
    const isLiked = favorites.some((f) => f.key === favKey);
    return (
      <div
        key={`${track.sourceId}-${track.id}-${idx}`}
        className={`il-track-row group rounded-2xl border ${compact ? 'px-3 py-2' : 'px-4 py-2.5'} flex items-center justify-between gap-3 cursor-pointer transition-all ${
          isPlayingThis
            ? 'border-white/25 bg-white/[0.1]'
            : 'border-white/[0.06] bg-[#111218]/80 hover:border-white/[0.16] hover:bg-white/[0.05]'
        }`}
      >
        <button onClick={play} data-view-item={favKey} className="flex items-center gap-3 min-w-0 flex-1 text-left"
          aria-label={(track.requiresSearch ? '在网易云搜歌 ' : '播放 ') + track.title}>
          <span className="w-5 text-center text-[11px] font-mono text-zinc-500 shrink-0 flex items-center justify-center">
            {isPlayingThis && playing ? (
              <span className="inline-flex items-end gap-[2px] h-3.5 text-white">
                <span className="eq-bar eq-bar-1" />
                <span className="eq-bar eq-bar-2" />
                <span className="eq-bar eq-bar-3" />
              </span>
            ) : (
              idx + 1
            )}
          </span>
          {track.cover ? (
            <MusicCover src={track.cover} alt="" className="w-10 h-10 rounded-xl object-cover shrink-0 border border-white/[0.08]" />
          ) : (
            <div className="w-10 h-10 rounded-xl bg-white/[0.05] border border-white/[0.06] flex items-center justify-center shrink-0">
              <Music2 className="w-4 h-4 text-zinc-400" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-sm font-semibold text-white truncate">{track.title}</span>
              {track.vipOnly && (
                <span className="px-1 py-0.2 rounded border border-amber-400/35 text-[9px] font-mono text-amber-300 shrink-0">
                  VIP
                </span>
              )}
              {track.reason && (
                <span className="hidden sm:inline px-1.5 py-0.2 rounded bg-white/[0.07] text-[10px] text-zinc-300 truncate max-w-[120px] shrink-0">
                  {track.reason}
                </span>
              )}
            </div>
            <div className="text-xs text-zinc-400 truncate mt-0.5">
              {track.artist} {track.album ? `· ${track.album}` : ''}
            </div>
          </div>
          {track.requiresSearch && <span className="text-xs">在网易云搜歌</span>}
        </button>
        <div className="il-track-actions flex items-center gap-1.5 shrink-0">
          <button
            onClick={() =>
              onToggleFavorite({
                key: favKey,
                mediaType: 'music',
                title: track.title,
                artist: track.artist,
                album: track.album,
                cover: track.cover,
                id: track.id,
                vipOnly: track.vipOnly,
                provider: track.provider,
                sourceId: track.sourceId,
                sourceName: track.sourceName,
                category: 'music',
              })
            }
            className={`p-1.5 rounded-lg hover:bg-white/[0.08] cursor-pointer ${
              isLiked ? 'text-rose-400' : 'text-zinc-400 hover:text-white'
            }`}
            aria-pressed={isLiked} title={isLiked ? '取消收藏' : '收藏到我喜欢'}
          >
            <Heart className={`w-4 h-4 ${isLiked ? 'fill-rose-400' : ''}`} />
          </button>
          <button
            hidden={track.requiresSearch}
            title={isPlayingThis ? '当前曲目' : '下一首播放'}
            aria-label={isPlayingThis ? '当前曲目' : '下一首播放 ' + track.title}
            disabled={isPlayingThis}
            onClick={() => {
              onQueueNext(track);
              setQueuedKey(favKey);
              clearTimeout(queuedTimer.current);
              queuedTimer.current = setTimeout(() => setQueuedKey(''), 2000);
            }}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer disabled:opacity-40 disabled:cursor-default"
          >
            {queuedKey === favKey ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <ListPlus className="w-4 h-4" />}
          </button>
          <button
            hidden={track.requiresSearch}
            onClick={() => openOfficial(track)}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
            title="在网易云打开"
          >
            <ExternalLink className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  };

  const renderPlaylistDetail = () => {
    if (!openedPlaylist) return null;
    const { playlist, tracks } = openedPlaylist;
    const q = playlistFilter.trim().toLowerCase();
    const filtered = q
      ? tracks.filter(
          (t) =>
            (t.title || '').toLowerCase().includes(q) ||
            (t.artist || '').toLowerCase().includes(q) ||
            (t.album || '').toLowerCase().includes(q)
        )
      : tracks;

    return (
      <div ref={playlistRoot} className="max-w-6xl mx-auto px-6 sm:px-10 py-8 space-y-6 pb-20">
        <div className="flex items-center justify-between gap-3">
          <button
            onClick={closePlaylist}
            className="px-3.5 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            返回
          </button>
          {renderAccountPill()}
        </div>

        <div className="relative overflow-hidden rounded-3xl border border-white/[0.1] bg-[#0d0e14] p-6 sm:p-8">
          {playlist.cover && (
            <MusicCover
              src={playlist.cover}
              alt=""
              className="absolute inset-0 w-full h-full object-cover opacity-20 blur-3xl scale-110 pointer-events-none"
            />
          )}
          <div className="relative z-10 flex flex-col sm:flex-row gap-6 items-start sm:items-center">
            {playlist.cover ? (
              <MusicCover
                src={playlist.cover}
                alt={playlist.name}
                className="w-36 h-36 sm:w-44 sm:h-44 rounded-2xl object-cover border border-white/15 shadow-2xl shrink-0"
              />
            ) : (
              <div className="w-36 h-36 sm:w-44 sm:h-44 rounded-2xl bg-white/[0.06] border border-white/10 flex items-center justify-center shrink-0">
                <ListMusic className="w-14 h-14 text-zinc-500" />
              </div>
            )}
            <div className="space-y-3 min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                <span className="px-2 py-0.5 rounded-full bg-white/[0.08] text-zinc-200">网易云歌单</span>
                <span>{playlist.creator}</span>
                <span>· {playlist.trackCount} 首</span>
                {playlist.playCount > 0 && <span>· {formatCount(playlist.playCount)} 播放</span>}
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">{playlist.name}</h1>
              {playlist.description && (
                <p className="text-xs text-zinc-400 line-clamp-2 max-w-2xl leading-relaxed">{playlist.description}</p>
              )}
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  onClick={() => filtered[0] && onPlayTrack(filtered[0], filtered, 0)}
                  disabled={filtered.length === 0}
                  className="px-5 py-2.5 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5 fill-black" />
                  播放全部 ({filtered.length})
                </button>
                <input
                  value={playlistFilter}
                  onChange={(e) => setPlaylistFilter(e.target.value)}
                  placeholder="在歌单内筛选歌名 / 歌手..."
                  className="h-9 px-3.5 rounded-full bg-black/40 border border-white/[0.1] text-xs text-white placeholder-zinc-500 outline-none focus:border-white/30 w-56"
                />
              </div>
            </div>
          </div>
        </div>

        <div className="anim-stagger grid grid-cols-1 lg:grid-cols-2 gap-2.5">
          {filtered.map((t, i) => renderTrackRow(t, filtered, i, true))}
        </div>
      </div>
    );
  };

  if (subPage === 'flow') {
    return <>
      <FlowPlayer key={neteaseStatus.profile?.userId || 'guest'}
        active={active} place={flowPlace}
        transport={transport} queue={audioQueue} index={audioIndex} resolved={resolvedTrack}
        onPlay={onPlayTrack} onNext={onQueueNext} onFavorite={onToggleFavorite}
        account={neteaseStatus} online={userNeteasePlaylists} local={playlists} favorites={favorites}
        loading={accountPending || !localReady} queueReady={playing !== undefined}
        error={accountError} refresh={loadAccountAndUserPlaylists}
        onLogin={() => setLoginModalOpen(true)} onSearch={kw => onJumpCrossMedia('music',kw)}
        onOfficial={openOfficial} onPage={onChangePage} startFocused={startFocused}
        modal={loginModalOpen} />
      {renderLoginModal()}
    </>;
  }

  if (subPage === 'stage' && activeTrack) {
    const coverSrc = resolvedTrack?.cover || activeTrack.cover || '';
    return (
      <div className="relative min-h-[calc(100vh-152px)] overflow-hidden flex items-center justify-center px-6 py-10">
        {coverSrc && (
          <MusicCover size={640}
            src={coverSrc}
            alt=""
            className="absolute inset-0 w-full h-full object-cover scale-110 opacity-30 blur-3xl pointer-events-none"
          />
        )}
        <div className="absolute inset-0 bg-[#07080c]/75" />

        <div className="relative z-10 w-full max-w-5xl space-y-8">
          <div className="flex items-center justify-between">
            <button
              onClick={onBackFromStage}
              className="px-4 py-1.5 rounded-xl bg-white/10 hover:bg-white/16 border border-white/12 text-xs text-white cursor-pointer"
            >
              返回列表
            </button>
            <div className="flex items-center gap-2">
              {resolvedTrack?.br > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/25 text-emerald-300 text-xs font-mono">
                  {[resolvedTrack.format, resolvedTrack.br + ' kbps'].filter(Boolean).join(' · ')}
                </span>
              )}
              <button
                onClick={() => openOfficial(activeTrack)}
                className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/18 border border-white/12 text-xs text-white inline-flex items-center gap-1 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                {actionStatus || '在网易云打开'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-8 items-center">
            <div className="md:col-span-5 flex flex-col items-center text-center space-y-4">
              {coverSrc ? (
                <MusicCover size={640}
                  src={coverSrc}
                  alt={activeTrack.title}
                  className="w-64 h-64 sm:w-72 sm:h-72 rounded-3xl object-cover border border-white/15 shadow-2xl"
                />
              ) : (
                <div className="w-64 h-64 rounded-3xl bg-white/[0.06] border border-white/10 flex items-center justify-center">
                  <Disc3 className="w-20 h-20 text-zinc-500 animate-spin" />
                </div>
              )}
              <div>
                <h1 className="text-2xl font-bold text-white">{activeTrack.title}</h1>
                <p className="text-sm text-zinc-400 mt-1">
                  {activeTrack.artist} {activeTrack.album ? `· ${activeTrack.album}` : ''}
                </p>
              </div>
            </div>

            <div ref={lyricPanel} onWheel={pauseFollow} onPointerDown={pauseFollow}
              className="relative md:col-span-7 h-80 overflow-y-auto pr-2 space-y-3 text-center md:text-left">
              {lyrics.length > 0 ? (
                lyrics.map((line, i) => (
                  <p
                    key={i}
                    className={`transition-all duration-300 ${
                      i === activeLyricIdx
                        ? 'text-lg sm:text-xl font-bold text-white scale-[1.01]'
                        : 'text-sm text-zinc-500'
                    }`}
                  >
                    {line.text}
                    {line.translation && <span className="block mt-1 text-sm font-normal opacity-80">{line.translation}</span>}
                  </p>
                ))
              ) : (
                <div className="h-full flex items-center justify-center text-sm text-zinc-500">
                  {resolvedTrack?.reason || (resolvedTrack?.awaitingPlay ? '待播放' : '暂无同步歌词')}
                </div>
              )}
            </div>
          </div>

          <CrossMediaBar
            title={activeTrack.album || activeTrack.title}
            currentDomain="music"
            onJump={onJumpCrossMedia}
          />
        </div>
      </div>
    );
  }

  if (playlistPlace && !openedPlaylist) {
    return <div className="py-24 flex gap-3 items-center justify-center text-sm">
      <Loader2 className="w-5 h-5 animate-spin" />正在读取歌单
      <button onClick={closePlaylist} className="underline">返回</button>
    </div>;
  }

  if (openedPlaylist && (subPage === 'discover' || subPage === 'library')) {
    return (
      <>
        {renderPlaylistDetail()}
        {renderLoginModal()}
      </>
    );
  }

  if (subPage === 'discover') {
    const daily = dailyForAccount(discover,neteaseStatus);
    const notice = dailyNotice(discover,neteaseStatus);
    const sections = (discover.sections || []).filter(s => s.key !== 'daily' || s === daily);
    const heroSection = daily || (notice ? null : sections.find(s => ['acg','hot'].includes(s.key)));
    const heroTracks = heroSection?.items || [];
    const leadTrack = heroTracks[0];
    const heroCover = leadTrack?.cover || '';
    const refresh = () => {
      loadAccountAndUserPlaylists();
      loadDiscover(true);
    };

    return (
      <div ref={playlistRoot} className="max-w-6xl mx-auto px-6 sm:px-10 py-8 space-y-9 pb-20">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-white flex items-center gap-2.5 tracking-tight">
              <Music2 className="w-5 h-5 text-zinc-300" />
              网易云推荐
            </h1>
          </div>
          <div className="flex items-center gap-2.5">
            {renderAccountPill()}
            <button
              onClick={refresh}
              disabled={loadingDiscover}
              className="p-2 rounded-full border border-white/[0.08] bg-white/[0.04] hover:bg-white/[0.1] text-zinc-300 cursor-pointer"
              title="刷新网易云推荐"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingDiscover ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {actionStatus && (
          <div className="px-4 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-200">
            {actionStatus}
          </div>
        )}

        {loadingDiscover || loadingPlaylist ? (
          <div className="py-24 flex justify-center">
            <Loader2 className="w-7 h-7 animate-spin text-white" />
          </div>
        ) : (
          <div className="space-y-10">
            {notice && (
              <section role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-5">
                <div>
                  <h2 className="font-semibold text-white">网易云每日推荐</h2>
                  <p className="mt-1 text-sm text-zinc-400">{notice}</p>
                </div>
                <div className="flex gap-3 text-xs">
                  {['expired','unverified'].includes(discover.dailyStatus) && (
                    <button onClick={() => setLoginModalOpen(true)} className="cursor-pointer text-zinc-300">重新登录</button>
                  )}
                  <button onClick={refresh}
                    className="cursor-pointer rounded-full bg-white text-black px-4 py-2 font-medium">重试日推</button>
                </div>
              </section>
            )}
            {heroTracks.length > 0 && (
              <section className="il-daily anim-hero">
                <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
                  <div className="lg:col-span-6 flex items-center gap-5">
                    {heroCover ? (
                      <div className="il-album"><MusicCover loading="eager" size={540}
                        src={heroCover}
                        alt={heroSection?.title}
                        className="object-cover"
                      /></div>
                    ) : (
                      <div className="w-28 h-28 sm:w-36 sm:h-36 rounded-2xl bg-white/[0.06] border border-white/10 flex items-center justify-center shrink-0">
                        <Disc3 className="w-12 h-12 text-zinc-400" />
                      </div>
                    )}
                    <div className="space-y-2.5 min-w-0">
                      <h2 className="text-xl sm:text-2xl font-bold text-white tracking-tight truncate">
                        {heroSection?.title} <span className="font-normal text-sm text-zinc-400">{heroTracks.length} 首</span>
                      </h2>
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          onClick={() => onPlayTrack(heroTracks[0], heroTracks, 0)}
                          className="px-4 py-2 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5 fill-black" />
                          立即连播
                        </button>
                        {!neteaseStatus.loggedIn && (
                          <button
                            onClick={() => setLoginModalOpen(true)}
                            className="px-3.5 py-2 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.12] text-xs text-zinc-200 cursor-pointer"
                          >
                            扫码同步我的日推
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="il-daily-list lg:col-span-6">
                    {heroTracks.slice(0, 4).map((t, idx) => (
                      <button
                        key={`hero-${t.id}-${idx}`}
                        onClick={() => onPlayTrack(t, heroTracks, idx)}
                        className="rounded-xl border border-white/[0.08] bg-white/[0.04] hover:bg-white/[0.1] px-3 py-2 flex items-center justify-between gap-3 cursor-pointer transition-colors"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="text-[11px] font-mono text-zinc-400 w-4">{`0${idx + 1}`}</span>
                          {t.cover && (
                            <MusicCover loading="eager" src={t.cover} alt="" className="w-8 h-8 rounded-lg object-cover shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-white truncate">{t.title}</div>
                            <div className="text-[11px] text-zinc-400 truncate">{t.artist}</div>
                          </div>
                        </div>
                        <Play className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
                      </button>
                    ))}
                  </div>
                </div>
              </section>
            )}

            {/* Official NetEase Charts */}
            {discover.charts?.length > 0 && (
              <section className="space-y-3.5">
                <h2 className="text-base font-bold text-white">官方实时榜单</h2>
                <div className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-4">
                  {discover.charts.map((chart) => (
                    <button
                      key={chart.id}
                      data-playlist={chart.id}
                      onClick={() => openNeteasePlaylist(chart.id)}
                      className="group card-sheen card-elevate text-left rounded-2xl border border-white/[0.07] bg-[#111218]/90 hover:border-white/[0.22] overflow-hidden cursor-pointer"
                    >
                      <div className="relative aspect-square overflow-hidden bg-white/[0.04]">
                        {chart.cover && (
                          <MusicCover
                            src={chart.cover}
                            alt={chart.name}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                          />
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/10 to-transparent" />
                        {chart.updateFrequency && (
                          <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-black/60 backdrop-blur-md text-[10px] text-zinc-200">
                            {chart.updateFrequency}
                          </span>
                        )}
                        <div className="absolute bottom-2.5 left-2.5 right-2.5">
                          <div className="text-xs font-bold text-white truncate">{chart.name}</div>
                        </div>
                      </div>
                      {!!chart.previewTracks?.length && (
                        <div className="p-2.5 space-y-1">
                          {chart.previewTracks.slice(0, 2).map((line, idx) => (
                            <div key={idx} className="text-[10px] text-zinc-400 truncate">
                              {idx + 1}. {line}
                            </div>
                          ))}
                        </div>
                      )}
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* Track Sections (Daily Recommend / ACG Top / Hot) */}
            {sections.map((sec) => (
              <section key={sec.key} className="space-y-3">
                <div className="flex items-baseline justify-between">
                  <h2 className="text-base font-bold text-white">{sec.title}</h2>
                  <button
                    onClick={() => sec.items?.[0] && onPlayTrack(sec.items[0], sec.items, 0)}
                    className="text-xs text-zinc-300 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Play className="w-3 h-3 fill-current" />
                    连播全部
                  </button>
                </div>
                <div className="anim-stagger grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                  {sec.items.map((t, i) => renderTrackRow(t, sec.items, i, true))}
                </div>
              </section>
            ))}

            {/* Curated ACG & JP Playlists */}
            {discover.playlists?.length > 0 && (
              <section className="space-y-3.5">
                <h2 className="text-base font-bold text-white">精选 ACG 与日语歌单</h2>
                <div className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                  {discover.playlists.map((pl) => (
                    <button
                      key={pl.id}
                      data-playlist={pl.id}
                      onClick={() => openNeteasePlaylist(pl.id)}
                      className="group card-sheen card-elevate text-left rounded-2xl border border-white/[0.07] bg-[#111218]/90 hover:border-white/[0.22] overflow-hidden cursor-pointer"
                    >
                      <div className="relative aspect-square overflow-hidden bg-white/[0.04]">
                        {pl.cover && (
                          <MusicCover
                            src={pl.cover}
                            alt={pl.name}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                          />
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
                        {pl.playCount > 0 && (
                          <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-black/60 backdrop-blur-md text-[10px] text-zinc-200">
                            {formatCount(pl.playCount)}
                          </span>
                        )}
                      </div>
                      <div className="p-2.5 space-y-1">
                        <div className="text-xs font-semibold text-white line-clamp-2 leading-snug">{pl.name}</div>
                        <div className="text-[10px] text-zinc-500 truncate">by {pl.creator}</div>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
        {renderLoginModal()}
      </div>
    );
  }

  if (subPage === 'search') {
    const group = searchResults.find(g => ['netease-web','netease'].includes(g.sourceId));
    const visibleTracks = group?.items || [];
    return (
      <div className="max-w-6xl mx-auto px-6 sm:px-10 py-8 space-y-6 pb-20">
        {actionStatus && (
          <div className="px-4 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-200">
            {actionStatus}
          </div>
        )}

        {searchLoading ? (
          <div className="py-24 flex justify-center">
            <Loader2 className="w-7 h-7 animate-spin text-white" />
          </div>
        ) : visibleTracks.length > 0 ? (
          <div className="anim-stagger grid grid-cols-1 lg:grid-cols-2 gap-2.5">
            {visibleTracks.map((t, i) => renderTrackRow(t, visibleTracks, i))}
          </div>
        ) : group && !group.error && !group.blocked && searchQuery ? (
          <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-14 text-center text-sm text-zinc-500">
            网易云未找到匹配曲目
          </div>
        ) : null}
        {renderLoginModal()}
      </div>
    );
  }

  if (subPage === 'library') {
    return (
      <div ref={playlistRoot} className="max-w-6xl mx-auto px-6 sm:px-10 py-8 space-y-8 pb-20">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-white">
              <button aria-label="返回播放" onClick={() => onChangePage('flow')} className="p-1"><ArrowLeft/></button>
              歌单管理
            </h1>
          </div>
          {renderAccountPill()}
        </div>

        {/* Import NetEase Playlist URL/ID + Create Local Playlist */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!importPlInput.trim()) return;
              await openNeteasePlaylist(importPlInput.trim());
            }}
            className="rounded-2xl border border-white/[0.08] bg-[#111218]/90 p-3 flex items-center gap-2"
          >
            <Link2 className="w-4 h-4 text-zinc-400 shrink-0 ml-1" />
            <input
              value={importPlInput}
              onChange={(e) => setImportPlInput(e.target.value)}
              aria-label="网易云歌单链接或 ID" placeholder="网易云歌单链接或 ID"
              className="flex-1 bg-transparent text-xs text-white placeholder-zinc-500 outline-none"
            />
            <button
              type="submit"
              disabled={loadingPlaylist || !importPlInput.trim()}
              className="px-3.5 py-1.5 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer disabled:opacity-50 shrink-0"
            >
              {loadingPlaylist ? '打开中…' : '打开'}
            </button>
          </form>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newPlaylistName.trim()) return;
              await editList('add');
            }}
            className="rounded-2xl border border-white/[0.08] bg-[#111218]/90 p-3 flex items-center gap-2"
          >
            <Plus className="w-4 h-4 text-zinc-400 shrink-0 ml-1" />
            <input
              value={newPlaylistName}
              onChange={(e) => setNewPlaylistName(e.target.value)}
              aria-label="本地歌单名称" placeholder="本地歌单名称"
              className="flex-1 bg-transparent text-xs text-white placeholder-zinc-500 outline-none"
            />
            <button
              type="submit" disabled={editingList || !newPlaylistName.trim()}
              className="px-3.5 py-1.5 rounded-xl bg-white/[0.1] hover:bg-white/[0.18] text-xs font-semibold text-white cursor-pointer shrink-0"
            >
              新建
            </button>
          </form>
        </div>

        {importError && (
          <div className="px-4 py-2 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-200">
            {importError}
          </div>
        )}

        {editFailure && <div role="alert">歌单更改未保存，请重试</div>}
        {accountError && <div role="alert">{accountError}</div>}
        {neteaseStatus.loggedIn && <section className="il-managed-lists">
          <div>
            <button aria-expanded={showCloud} aria-controls="cloud-lists" onClick={() => setShowCloud(!showCloud)}>
              网易云歌单 <span>{userNeteasePlaylists.length}</span>
              <ArrowLeft size={16} className={showCloud ? 'rotate-90' : '-rotate-90'}/>
            </button>
            <button onClick={() => loadAccountAndUserPlaylists()} disabled={accountPending || loadingUserPlaylists}>
              <RefreshCw size={15} className={accountPending || loadingUserPlaylists ? 'animate-spin' : ''}/>
              {accountPending || loadingUserPlaylists ? '同步中…' : '刷新同步'}
            </button>
          </div>
          <div id="cloud-lists" hidden={!showCloud}>
            {userNeteasePlaylists.map(pl =>
              <button key={pl.id} data-playlist={pl.id} disabled={loadingPlaylist}
                onClick={() => openNeteasePlaylist(pl.id)}>
                <span className="truncate">{pl.name}</span>
                {loadingPlaylist && String(pl.id) === String(openingId) ? <Loader2 className="animate-spin" size={16}/> : <ArrowLeft size={16} className="rotate-180"/>}
              </button>)}
          </div>
        </section>}

        {!!playlists.length && <section className="il-managed-lists">
          <h2>本地歌单</h2>
          {playlists.map(pl => <div key={pl.id}>
            <span className="truncate">{pl.name}</span>
            <span>{pl.tracks?.length || 0} 首</span>
            {removeId === pl.id ? <>
              <button onClick={() => setRemoveId(null)} disabled={editingList}>取消</button>
              <button onClick={() => editList('remove',pl.id)} disabled={editingList}>确认删除</button>
            </> : <button onClick={() => setRemoveId(pl.id)} aria-label={'删除 ' + pl.name} disabled={editingList}>
              <Trash2 size={16}/>
            </button>}
          </div>)}
        </section>}
        {renderLoginModal()}
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-6 sm:px-10 py-8 space-y-6">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <h1 className="text-2xl font-bold text-white">网易云音乐</h1>
        {renderAccountPill()}
      </div>
      {renderLoginModal()}
    </div>
  );
}
