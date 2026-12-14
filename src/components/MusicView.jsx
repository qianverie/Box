import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  CheckCircle2,
  Crown,
  Disc3,
  Download,
  Globe,
  Heart,
  KeyRound,
  Link2,
  ListMusic,
  Loader2,
  LogOut,
  Music2,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { parseLrc } from './GlobalAudioBar.jsx';
import CrossMediaBar from './CrossMediaBar.jsx';
import { sortItemsByRelevance } from '../utils/animeGrouping.js';

function formatCount(n) {
  const num = Number(n || 0);
  if (num >= 100000000) return `${(num / 100000000).toFixed(1)}亿`;
  if (num >= 10000) return `${Math.round(num / 10000)}万`;
  return String(num);
}

export default function MusicView({
  subPage, // 'discover' | 'search' | 'library' | 'sources' | 'stage'
  searchQuery,
  searchLoading,
  searchResults,
  favorites,
  activeTrack,
  resolvedTrack,
  audioCurrentTime,
  onPlayTrack,
  onToggleFavorite,
  onOpenStage,
  onBackFromStage,
  onJumpCrossMedia,
}) {
  const [discover, setDiscover] = useState({ account: { loggedIn: false }, charts: [], playlists: [], sections: [] });
  const [loadingDiscover, setLoadingDiscover] = useState(false);
  const [sources, setSources] = useState([]);
  const [playlists, setPlaylists] = useState([]);
  const [selectedSourceId, setSelectedSourceId] = useState('ALL');
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [dlStatus, setDlStatus] = useState('');

  // NetEase account state
  const [neteaseStatus, setNeteaseStatus] = useState({ loggedIn: false, profile: null });
  const [userNeteasePlaylists, setUserNeteasePlaylists] = useState([]);
  const [loadingUserPlaylists, setLoadingUserPlaylists] = useState(false);

  // Playlist / Chart detail drawer state
  const [openedPlaylist, setOpenedPlaylist] = useState(null); // { playlist, tracks }
  const [loadingPlaylist, setLoadingPlaylist] = useState(false);
  const [playlistFilter, setPlaylistFilter] = useState('');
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

  const stopQrPolling = () => {
    if (qrTimerRef.current) {
      clearInterval(qrTimerRef.current);
      qrTimerRef.current = null;
    }
  };

  const loadAccountAndUserPlaylists = async () => {
    try {
      const st = await window.animeBox?.music.neteaseStatus();
      const next = st || { loggedIn: false, profile: null };
      setNeteaseStatus(next);
      if (next.loggedIn && next.profile?.userId) {
        setLoadingUserPlaylists(true);
        try {
          const pls = await window.animeBox?.music.neteaseUserPlaylists();
          setUserNeteasePlaylists(pls || []);
        } finally {
          setLoadingUserPlaylists(false);
        }
      } else {
        setUserNeteasePlaylists([]);
      }
    } catch {
      // ignore
    }
  };

  const loadDiscover = async (force = false) => {
    setLoadingDiscover(true);
    try {
      const res = await window.animeBox?.music.discover({ force });
      if (res) setDiscover(res);
    } finally {
      setLoadingDiscover(false);
    }
  };

  useEffect(() => {
    window.animeBox?.music.sourcesList().then((s) => setSources(s || []));
    window.animeBox?.music.playlistsList().then((p) => setPlaylists(p || []));
    loadAccountAndUserPlaylists();
    return () => stopQrPolling();
  }, []);

  useEffect(() => {
    setOpenedPlaylist(null);
    setPlaylistFilter('');
    if (subPage === 'discover') {
      loadDiscover(false);
    } else if (subPage === 'library') {
      loadAccountAndUserPlaylists();
    }
  }, [subPage]);

  const startQrFlow = async () => {
    stopQrPolling();
    setQrState({ loading: true, unikey: '', qrDataUrl: '', status: 'waiting', message: '正在生成网易云二维码...', nickname: '' });
    try {
      const created = await window.animeBox.music.neteaseQrCreate();
      setQrState({
        loading: false,
        unikey: created.unikey,
        qrDataUrl: created.qrDataUrl,
        status: 'waiting',
        message: '请打开手机网易云音乐 App 扫码',
        nickname: '',
      });

      qrTimerRef.current = setInterval(async () => {
        try {
          const chk = await window.animeBox.music.neteaseQrCheck(created.unikey);
          if (!chk) return;
          if (chk.status === 'authorized') {
            stopQrPolling();
            setQrState((prev) => ({
              ...prev,
              status: 'authorized',
              message: `欢迎回来，${chk.profile?.nickname || '网易云用户'}`,
              nickname: chk.profile?.nickname || '',
            }));
            setNeteaseStatus({ loggedIn: true, profile: chk.profile });
            setTimeout(() => {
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
          // keep polling
        }
      }, 2000);
    } catch (err) {
      setQrState({ loading: false, unikey: '', qrDataUrl: '', status: 'expired', message: err.message || '二维码获取失败', nickname: '' });
    }
  };

  useEffect(() => {
    if (loginModalOpen && loginTab === 'qr') {
      startQrFlow();
    } else {
      stopQrPolling();
    }
    return () => stopQrPolling();
  }, [loginModalOpen, loginTab]);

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
    await window.animeBox?.music.neteaseLogout();
    setNeteaseStatus({ loggedIn: false, profile: null });
    setUserNeteasePlaylists([]);
    if (subPage === 'discover') {
      loadDiscover(true);
    }
  };

  const openNeteasePlaylist = async (idOrUrl) => {
    setLoadingPlaylist(true);
    setImportError('');
    setPlaylistFilter('');
    try {
      const res = await window.animeBox.music.neteasePlaylistDetail(idOrUrl);
      if (res?.ok) {
        setOpenedPlaylist(res);
      }
    } catch (err) {
      setImportError(err.message || '歌单读取失败');
      setDlStatus(err.message || '歌单读取失败');
      setTimeout(() => setDlStatus(''), 3000);
    } finally {
      setLoadingPlaylist(false);
    }
  };

  const likedSongs = favorites.filter((f) => f.mediaType === 'music');
  const lyrics = useMemo(() => parseLrc(resolvedTrack?.lyric || ''), [resolvedTrack?.lyric]);
  const activeLyricIdx = useMemo(() => {
    if (!lyrics.length) return -1;
    let idx = -1;
    for (let i = 0; i < lyrics.length; i += 1) {
      if (audioCurrentTime >= lyrics[i].time - 0.15) idx = i;
      else break;
    }
    return idx;
  }, [lyrics, audioCurrentTime]);

  const handleDownloadTrack = async (track) => {
    setDlStatus(`正在解析 ${track.title} 音频流...`);
    try {
      const res =
        activeTrack?.id === track.id && resolvedTrack?.ok
          ? resolvedTrack
          : await window.animeBox.music.resolveTrack(track);
      if (!res?.ok) {
        setDlStatus(res?.reason || '暂无可下载音源');
      } else {
        await window.animeBox.downloads.musicTrack({ track, resolved: res });
        setDlStatus(`已加入离线下载：${track.title}`);
      }
    } catch (err) {
      setDlStatus(err.message);
    }
    setTimeout(() => setDlStatus(''), 3000);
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
          {p.vipType > 0 && (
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
    if (!loginModalOpen) return null;
    // Keep fixed positioning relative to the viewport, outside the transformed page.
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
              <p className="text-[10px] uppercase tracking-widest text-zinc-500">NetEase Cloud Music</p>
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
              <div className="space-y-1.5">
                <div className="text-sm font-semibold text-white">打开网易云官方登录页</div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  直接走官方完整网页端（避免无头扫码触发「升级新版本」风控），支持 App 扫码、手机号验证码或密码登录；成功后自动提取 Cookie 并关闭窗口。
                </p>
              </div>
              {webLoginError && <p className="text-xs text-rose-400">{webLoginError}</p>}
              <button
                onClick={handleOpenWebLogin}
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
                <p className="text-[11px] text-zinc-500">
                  如手机端提示「请切换其他登录方式或升级新版本」，请切换到左侧「官方窗口」登录。
                </p>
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
    const favKey = `music::${track.sourceId}::${track.id}`;
    const isLiked = favorites.some((f) => f.key === favKey);
    return (
      <div
        key={`${track.sourceId}-${track.id}-${idx}`}
        onClick={() => onPlayTrack(track, listQueue, idx)}
        className={`group rounded-2xl border ${compact ? 'px-3 py-2' : 'px-4 py-2.5'} flex items-center justify-between gap-3 cursor-pointer transition-all ${
          isPlayingThis
            ? 'border-white/25 bg-white/[0.1]'
            : 'border-white/[0.06] bg-[#111218]/80 hover:border-white/[0.16] hover:bg-white/[0.05]'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <span className="w-5 text-center text-[11px] font-mono text-zinc-500 shrink-0 flex items-center justify-center">
            {isPlayingThis ? (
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
            <img src={track.cover} alt="" className="w-10 h-10 rounded-xl object-cover shrink-0 border border-white/[0.08]" />
          ) : (
            <div className="w-10 h-10 rounded-xl bg-white/[0.05] border border-white/[0.06] flex items-center justify-center shrink-0">
              <Music2 className="w-4 h-4 text-zinc-400" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-sm font-semibold text-white truncate">{track.title}</span>
              {track.hasSq && (
                <span className="px-1 py-0.2 rounded border border-amber-400/35 text-[9px] font-mono text-amber-300 shrink-0">
                  SQ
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
        </div>

        <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
          {!compact && (
            <span className="hidden md:inline px-2 py-0.5 rounded-lg bg-white/[0.05] text-[10px] text-zinc-400 max-w-[110px] truncate">
              {track.sourceName}
            </span>
          )}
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
                picId: track.picId,
                urlId: track.urlId,
                lyricId: track.lyricId,
                provider: track.provider,
                sourceId: track.sourceId,
                sourceName: track.sourceName,
                category: 'music',
              })
            }
            className={`p-1.5 rounded-lg hover:bg-white/[0.08] cursor-pointer ${
              isLiked ? 'text-rose-400' : 'text-zinc-400 hover:text-white'
            }`}
            title="收藏到我喜欢"
          >
            <Heart className={`w-4 h-4 ${isLiked ? 'fill-rose-400' : ''}`} />
          </button>
          <button
            onClick={() => handleDownloadTrack(track)}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
            title="下载无损 / 歌词"
          >
            <Download className="w-4 h-4" />
          </button>
          <button
            onClick={() => onPlayTrack(track, listQueue, idx)}
            className="w-8 h-8 rounded-full bg-white text-black hover:bg-zinc-200 flex items-center justify-center cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 fill-black ml-0.5" />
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
      <div className="max-w-6xl mx-auto px-6 sm:px-10 py-8 space-y-6 pb-20">
        <div className="flex items-center justify-between gap-3">
          <button
            onClick={() => setOpenedPlaylist(null)}
            className="px-3.5 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            返回
          </button>
          {renderAccountPill()}
        </div>

        <div className="relative overflow-hidden rounded-3xl border border-white/[0.1] bg-[#0d0e14] p-6 sm:p-8">
          {playlist.cover && (
            <img
              src={playlist.cover}
              alt=""
              className="absolute inset-0 w-full h-full object-cover opacity-20 blur-3xl scale-110 pointer-events-none"
            />
          )}
          <div className="relative z-10 flex flex-col sm:flex-row gap-6 items-start sm:items-center">
            {playlist.cover ? (
              <img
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

  if (subPage === 'stage' && activeTrack) {
    const coverSrc = resolvedTrack?.cover || activeTrack.cover || '';
    return (
      <div className="relative min-h-[calc(100vh-152px)] overflow-hidden flex items-center justify-center px-6 py-10">
        {coverSrc && (
          <img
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
                  {resolvedTrack.br >= 700 ? `FLAC ${resolvedTrack.br}kbps` : `${resolvedTrack.br}kbps`}
                </span>
              )}
              <button
                onClick={() => handleDownloadTrack(activeTrack)}
                className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/18 border border-white/12 text-xs text-white inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {dlStatus || '下载无损'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-8 items-center">
            <div className="md:col-span-5 flex flex-col items-center text-center space-y-4">
              {coverSrc ? (
                <img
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

            <div className="md:col-span-7 h-80 overflow-y-auto pr-2 space-y-3 text-center md:text-left">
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
                  </p>
                ))
              ) : (
                <div className="h-full flex items-center justify-center text-sm text-zinc-500">
                  当前曲目暂无滚动歌词（纯音乐或待加载）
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

  if (openedPlaylist && (subPage === 'discover' || subPage === 'library')) {
    return (
      <>
        {renderPlaylistDetail()}
        {renderLoginModal()}
      </>
    );
  }

  if (subPage === 'discover') {
    const heroSection = discover.sections?.[0];
    const heroTracks = heroSection?.items || [];
    const leadTrack = heroTracks[0];
    const heroCover = leadTrack?.cover || discover.charts?.[0]?.cover || '';

    return (
      <div className="max-w-6xl mx-auto px-6 sm:px-10 py-8 space-y-9 pb-20">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[11px] text-zinc-500 uppercase tracking-widest mb-1">Hi-Res Audio · NetEase Sync</p>
            <h1 className="text-2xl font-bold text-white flex items-center gap-2.5 tracking-tight">
              <Music2 className="w-5 h-5 text-zinc-300" />
              黑曜石声景 · 网易云推荐
            </h1>
          </div>
          <div className="flex items-center gap-2.5">
            {renderAccountPill()}
            <button
              onClick={() => loadDiscover(true)}
              className="p-2 rounded-full border border-white/[0.08] bg-white/[0.04] hover:bg-white/[0.1] text-zinc-300 cursor-pointer"
              title="刷新网易云推荐"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingDiscover ? 'animate-spin' : ''}`} />
            </button>
            {activeTrack && (
              <button
                onClick={onOpenStage}
                className="px-4 py-1.5 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer"
              >
                歌词舞台
              </button>
            )}
          </div>
        </div>

        {dlStatus && (
          <div className="px-4 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-200">
            {dlStatus}
          </div>
        )}

        {loadingDiscover || loadingPlaylist ? (
          <div className="py-24 flex justify-center">
            <Loader2 className="w-7 h-7 animate-spin text-white" />
          </div>
        ) : (
          <div className="space-y-10">
            {/* Hero Showcase matching DiscoverView aesthetic */}
            {heroTracks.length > 0 && (
              <section className="anim-hero relative overflow-hidden rounded-3xl border border-white/[0.1] bg-[#0b0c12] p-6 sm:p-7">
                {heroCover && (
                  <img
                    src={heroCover}
                    alt=""
                    className="absolute inset-0 w-full h-full object-cover opacity-25 blur-3xl scale-110 pointer-events-none"
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-r from-[#07080c]/90 via-[#07080c]/75 to-[#07080c]/85 pointer-events-none" />
                <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
                  <div className="lg:col-span-6 flex items-center gap-5">
                    {heroCover ? (
                      <img
                        src={heroCover}
                        alt={heroSection?.title}
                        className="w-28 h-28 sm:w-36 sm:h-36 rounded-2xl object-cover border border-white/15 shadow-2xl shrink-0"
                      />
                    ) : (
                      <div className="w-28 h-28 sm:w-36 sm:h-36 rounded-2xl bg-white/[0.06] border border-white/10 flex items-center justify-center shrink-0">
                        <Disc3 className="w-12 h-12 text-zinc-400" />
                      </div>
                    )}
                    <div className="space-y-2.5 min-w-0">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/[0.08] border border-white/[0.1] text-[10px] text-zinc-200">
                        <Sparkles className="w-3 h-3" />
                        {neteaseStatus.loggedIn ? '账号每日推荐已同步' : '网易云实时榜精选'}
                      </span>
                      <h2 className="text-xl sm:text-2xl font-bold text-white tracking-tight truncate">
                        {heroSection?.title}
                      </h2>
                      <p className="text-xs text-zinc-400 line-clamp-2">
                        {heroSection?.subtitle || '黑胶无损优先直出，不可用曲目自动接管镜像源'}
                      </p>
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

                  <div className="lg:col-span-6 space-y-2">
                    {heroTracks.slice(0, 4).map((t, idx) => (
                      <div
                        key={`hero-${t.id}-${idx}`}
                        onClick={() => onPlayTrack(t, heroTracks, idx)}
                        className="rounded-xl border border-white/[0.08] bg-white/[0.04] hover:bg-white/[0.1] px-3 py-2 flex items-center justify-between gap-3 cursor-pointer transition-colors"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="text-[11px] font-mono text-zinc-400 w-4">{`0${idx + 1}`}</span>
                          {t.cover && (
                            <img src={t.cover} alt="" className="w-8 h-8 rounded-lg object-cover shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-white truncate">{t.title}</div>
                            <div className="text-[11px] text-zinc-400 truncate">{t.artist}</div>
                          </div>
                        </div>
                        <Play className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            )}

            {/* Official NetEase Charts */}
            {discover.charts?.length > 0 && (
              <section className="space-y-3.5">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-white">官方实时榜单 · Official Charts</h2>
                  <span className="text-[11px] text-zinc-500">点击卡片展开完整榜单曲目</span>
                </div>
                <div className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-4">
                  {discover.charts.map((chart) => (
                    <button
                      key={chart.id}
                      onClick={() => openNeteasePlaylist(chart.id)}
                      className="group card-sheen card-elevate text-left rounded-2xl border border-white/[0.07] bg-[#111218]/90 hover:border-white/[0.22] overflow-hidden cursor-pointer"
                    >
                      <div className="relative aspect-square overflow-hidden bg-white/[0.04]">
                        {chart.cover && (
                          <img
                            src={chart.cover}
                            alt={chart.name}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                          />
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/10 to-transparent" />
                        <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-black/60 backdrop-blur-md text-[10px] text-zinc-200">
                          {chart.updateFrequency}
                        </span>
                        <div className="absolute bottom-2.5 left-2.5 right-2.5">
                          <div className="text-xs font-bold text-white truncate">{chart.name}</div>
                        </div>
                      </div>
                      <div className="p-2.5 space-y-1">
                        {(chart.previewTracks || []).slice(0, 2).map((line, idx) => (
                          <div key={idx} className="text-[10px] text-zinc-400 truncate">
                            {idx + 1}. {line}
                          </div>
                        ))}
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* Track Sections (Daily Recommend / ACG Top / Hot) */}
            {(discover.sections || []).map((sec) => (
              <section key={sec.key} className="space-y-3">
                <div className="flex items-baseline justify-between">
                  <div className="flex items-baseline gap-2.5">
                    <h2 className="text-base font-bold text-white">{sec.title}</h2>
                    {sec.subtitle && <span className="text-xs text-zinc-500">{sec.subtitle}</span>}
                  </div>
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
                      onClick={() => openNeteasePlaylist(pl.id)}
                      className="group card-sheen card-elevate text-left rounded-2xl border border-white/[0.07] bg-[#111218]/90 hover:border-white/[0.22] overflow-hidden cursor-pointer"
                    >
                      <div className="relative aspect-square overflow-hidden bg-white/[0.04]">
                        {pl.cover && (
                          <img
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
    const priorityMap = new Map();
    sources.forEach((s, idx) => priorityMap.set(s.id, s.priority ?? idx + 1));
    const allTracks = sortItemsByRelevance(
      searchResults.flatMap((g) =>
        (g.items || []).map((item) => (item.sourceId ? item : { ...item, sourceId: g.sourceId }))
      ),
      searchQuery,
      priorityMap
    );
    const visibleTracks =
      selectedSourceId === 'ALL'
        ? allTracks
        : sortItemsByRelevance(
            searchResults.find((g) => g.sourceId === selectedSourceId)?.items || [],
            searchQuery,
            priorityMap
          );

    return (
      <div className="max-w-6xl mx-auto px-6 sm:px-10 py-8 space-y-6 pb-20">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[11px] text-zinc-500 uppercase tracking-widest mb-1">Music Search</p>
            <h1 className="text-2xl font-bold text-white flex items-center gap-2.5">
              <Search className="w-5 h-5 text-zinc-300" />
              {searchQuery ? `“${searchQuery}” 的音乐检索结果` : '全网音源搜索'}
            </h1>
          </div>
          {renderAccountPill()}
        </div>

        {dlStatus && (
          <div className="px-4 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-200">
            {dlStatus}
          </div>
        )}

        {searchResults.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            <button
              onClick={() => setSelectedSourceId('ALL')}
              className={`px-3 py-1.5 rounded-xl text-xs border cursor-pointer ${
                selectedSourceId === 'ALL'
                  ? 'bg-white/[0.13] border-white/20 text-white'
                  : 'bg-white/[0.03] border-white/[0.06] text-zinc-400'
              }`}
            >
              全部 ({allTracks.length})
            </button>
            {searchResults.map((g) => (
              <button
                key={g.sourceId}
                onClick={() => setSelectedSourceId(g.sourceId)}
                className={`px-3 py-1.5 rounded-xl text-xs border cursor-pointer ${
                  selectedSourceId === g.sourceId
                    ? 'bg-white/[0.13] border-white/20 text-white'
                    : 'bg-white/[0.03] border-white/[0.06] text-zinc-400'
                }`}
              >
                {g.sourceName} ({g.items?.length || 0})
              </button>
            ))}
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
        ) : (
          <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-14 text-center text-sm text-zinc-500">
            在顶部搜索框输入歌名、歌手或动漫番名即可检索无损曲库。
          </div>
        )}
        {renderLoginModal()}
      </div>
    );
  }

  if (subPage === 'library') {
    return (
      <div className="max-w-6xl mx-auto px-6 sm:px-10 py-8 space-y-8 pb-20">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[11px] text-zinc-500 uppercase tracking-widest mb-1">Music Library</p>
            <h1 className="text-2xl font-bold text-white">我的网易云歌单与本地收藏</h1>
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
              placeholder="粘贴网易云歌单链接或歌单 ID 直接打开..."
              className="flex-1 bg-transparent text-xs text-white placeholder-zinc-500 outline-none"
            />
            <button
              type="submit"
              disabled={loadingPlaylist || !importPlInput.trim()}
              className="px-3.5 py-1.5 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer disabled:opacity-50 shrink-0"
            >
              {loadingPlaylist ? '解析中...' : '解析歌单'}
            </button>
          </form>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newPlaylistName.trim()) return;
              const next = [...playlists, { id: `pl-${Date.now()}`, name: newPlaylistName.trim(), tracks: [] }];
              setPlaylists(await window.animeBox.music.playlistsSave(next));
              setNewPlaylistName('');
            }}
            className="rounded-2xl border border-white/[0.08] bg-[#111218]/90 p-3 flex items-center gap-2"
          >
            <Plus className="w-4 h-4 text-zinc-400 shrink-0 ml-1" />
            <input
              value={newPlaylistName}
              onChange={(e) => setNewPlaylistName(e.target.value)}
              placeholder="新建本地自建歌单名..."
              className="flex-1 bg-transparent text-xs text-white placeholder-zinc-500 outline-none"
            />
            <button
              type="submit"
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

        {/* Synced NetEase Account Playlists */}
        <section className="space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-white">网易云同步歌单</h2>
            {neteaseStatus.loggedIn && (
              <button
                onClick={loadAccountAndUserPlaylists}
                className="text-xs text-zinc-400 hover:text-white inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingUserPlaylists ? 'animate-spin' : ''}`} />
                刷新同步
              </button>
            )}
          </div>

          {!neteaseStatus.loggedIn ? (
            <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-8 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="space-y-1 text-center sm:text-left">
                <div className="text-sm font-semibold text-white">还未绑定网易云音乐账号</div>
                <div className="text-xs text-zinc-400">
                  扫码或粘贴 Cookie 登录后，可同步「我喜欢的音乐」、自建歌单、收藏歌单和每日推荐。
                </div>
              </div>
              <button
                onClick={() => setLoginModalOpen(true)}
                className="px-5 py-2.5 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <QrCode className="w-4 h-4" />
                扫码登录网易云
              </button>
            </div>
          ) : loadingUserPlaylists ? (
            <div className="py-12 flex justify-center">
              <Loader2 className="w-6 h-6 animate-spin text-white" />
            </div>
          ) : (
            <div className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6 gap-4">
              {userNeteasePlaylists.map((pl) => (
                <button
                  key={pl.id}
                  onClick={() => openNeteasePlaylist(pl.id)}
                  className="group card-sheen card-elevate text-left rounded-2xl border border-white/[0.08] bg-[#111218]/90 hover:border-white/[0.24] overflow-hidden cursor-pointer"
                >
                  <div className="relative aspect-square bg-white/[0.04] overflow-hidden">
                    {pl.cover && (
                      <img
                        src={pl.cover}
                        alt={pl.name}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
                    <span className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded bg-black/60 text-[10px] text-zinc-200">
                      {pl.trackCount} 首
                    </span>
                    {pl.specialType === 5 && (
                      <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-rose-500/80 text-[10px] text-white">
                        红心歌单
                      </span>
                    )}
                  </div>
                  <div className="p-2.5 space-y-0.5">
                    <div className="text-xs font-semibold text-white line-clamp-2">{pl.name}</div>
                    <div className="text-[10px] text-zinc-500 truncate">
                      {pl.subscribed ? `收藏 · ${pl.creator}` : '我创建的'}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Local Custom Playlists */}
        {playlists.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-base font-bold text-white">本地自建歌单</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {playlists.map((pl) => (
                <div key={pl.id} className="rounded-2xl border border-white/[0.08] bg-[#111218] p-4 flex items-center justify-between">
                  <div>
                    <div className="text-sm font-bold text-white">{pl.name}</div>
                    <div className="text-xs text-zinc-500">{pl.tracks?.length || 0} 首曲目</div>
                  </div>
                  <button
                    onClick={async () => setPlaylists(await window.animeBox.music.playlistsSave(playlists.filter((x) => x.id !== pl.id)))}
                    className="text-zinc-500 hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Local Liked Tracks */}
        <section className="space-y-3">
          <h2 className="text-base font-bold text-white">本地红心曲目 ({likedSongs.length})</h2>
          {likedSongs.length > 0 ? (
            <div className="anim-stagger grid grid-cols-1 lg:grid-cols-2 gap-2.5">
              {likedSongs.map((t, i) => renderTrackRow(t, likedSongs, i, true))}
            </div>
          ) : (
            <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-12 text-center text-sm text-zinc-500">
              点击任意歌曲旁的爱心即可加入本地红心收藏。
            </div>
          )}
        </section>
        {renderLoginModal()}
      </div>
    );
  }

  // Music Sources
  return (
    <div className="max-w-6xl mx-auto px-6 sm:px-10 py-8 space-y-6 pb-20">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[11px] text-zinc-500 uppercase tracking-widest mb-1">Audio Providers</p>
          <h1 className="text-2xl font-bold text-white">无损音源管理</h1>
        </div>
        {renderAccountPill()}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {sources.map((src) => {
          const enabled = src.enabled !== false;
          return (
            <div key={src.id} className="rounded-2xl border border-white/[0.08] bg-[#111218] p-4 flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-white">{src.name}</span>
                  <span className="px-2 py-0.5 rounded bg-white/[0.06] text-[10px] text-zinc-300">{src.tag}</span>
                </div>
                <div className="text-xs text-zinc-500 mt-1">Provider: {src.provider}</div>
              </div>
              <button
                onClick={async () => {
                  const next = sources.map((s) => (s.id === src.id ? { ...s, enabled: !enabled } : s));
                  setSources(await window.animeBox.music.sourcesSave(next));
                }}
                className={`w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer ${
                  enabled ? 'bg-emerald-500' : 'bg-white/[0.14]'
                }`}
              >
                <div className={`w-5 h-5 rounded-full bg-white transition-transform ${enabled ? 'translate-x-5' : 'translate-x-0'}`} />
              </button>
            </div>
          );
        })}
      </div>
      {renderLoginModal()}
    </div>
  );
}
