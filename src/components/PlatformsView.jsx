import React, { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ArrowLeft,
  ArrowRight,
  RotateCw,
  Plus,
  Trash2,
  Sparkles,
  Tv,
  Radio,
  Search,
  Volume2,
  VolumeX,
  Maximize,
  RefreshCw,
  FolderOpen,
  ExternalLink,
  AlertTriangle,
  Loader2,
  Compass,
} from 'lucide-react';

const PLATFORM_CLEAN_CSS = `
  /* Hide intrusive download desktop app banners, floating QR login promos & ad sidebars */
  .download-guide, .download-tip, .bili-mini-mask, .login-panel-popover,
  [class*="download-banner"], [class*="DownloadGuide"], [class*="guide-banner"],
  .adblock-tips, .fixed-banner, .ad-report, .pop-live-small-mode,
  #banner_link, .room-bg-img ~ .activity-box {
    display: none !important;
  }
  .douyin-login-modal, [id*="login-full-panel"], [class*="login-guide"] {
    display: none !important;
  }
`;

export default function PlatformsView({
  mode = 'webview', // 'webview' | 'iptv'
  onModeChange,
  onJumpSearch,
  onPlaybackStarted,
}) {
  // ======================== Platform Keep-Alive Webviews ========================
  const [platforms, setPlatforms] = useState([]);
  const [activePlatId, setActivePlatId] = useState('');
  const [mountedIds, setMountedIds] = useState(new Set());
  const [cleanCssEnabled, setCleanCssEnabled] = useState(true);
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('https://');
  const [quickJumpTitle, setQuickJumpTitle] = useState('');
  const [webMuted, setWebMuted] = useState(false);
  const webviewRefs = useRef({});

  // ======================== IPTV Live ========================
  const [iptvSubs, setIptvSubs] = useState([]);
  const [channels, setChannels] = useState([]);
  const [loadingIptv, setLoadingIptv] = useState(false);
  const [selectedGroup, setSelectedGroup] = useState('ALL');
  const [chQuery, setChQuery] = useState('');
  const [activeChannel, setActiveChannel] = useState(null);
  const [activeUrlIdx, setActiveUrlIdx] = useState(0);
  const [iptvError, setIptvError] = useState('');
  const [iptvMuted, setIptvMuted] = useState(false);
  const [subManagerOpen, setSubManagerOpen] = useState(false);
  const [newSubName, setNewSubName] = useState('');
  const [newSubUrl, setNewSubUrl] = useState('');

  const iptvVideoRef = useRef(null);
  const iptvHlsRef = useRef(null);
  const iptvContainerRef = useRef(null);

  useEffect(() => {
    window.animeBox?.platforms.list().then((list) => {
      const items = list || [];
      setPlatforms(items);
      if (items[0]) {
        setActivePlatId(items[0].id);
        setMountedIds(new Set([items[0].id]));
      }
    });
  }, []);

  useEffect(() => {
    if (!activePlatId) return;
    setMountedIds((prev) => {
      if (prev.has(activePlatId)) return prev;
      const next = new Set(prev);
      next.add(activePlatId);
      return next;
    });
  }, [activePlatId]);

  useEffect(() => {
    const unsubBoss = window.animeBox?.appEvents.onBossHide(() => {
      Object.values(webviewRefs.current).forEach((wv) => {
        try {
          wv?.setAudioMuted?.(true);
          wv?.executeJavaScript?.(
            "document.querySelectorAll('video,audio').forEach(m=>{try{m.pause()}catch{}});"
          );
        } catch {
          // ignore
        }
      });
      setWebMuted(true);
      const iv = iptvVideoRef.current;
      if (iv) iv.pause();
    });
    return () => unsubBoss?.();
  }, []);

  // Attach clean CSS & mute handlers when webview dom-ready
  const bindWebviewRef = (platId, el) => {
    if (!el) return;
    if (webviewRefs.current[platId] === el) return;
    webviewRefs.current[platId] = el;

    el.addEventListener('dom-ready', () => {
      if (cleanCssEnabled) {
        el.insertCSS(PLATFORM_CLEAN_CSS).catch(() => {});
      }
      el.setAudioMuted(webMuted);
    });

    el.addEventListener('media-started-playing', () => {
      onPlaybackStarted?.();
    });
  };

  useEffect(() => {
    Object.values(webviewRefs.current).forEach((wv) => {
      try {
        wv?.setAudioMuted?.(webMuted);
      } catch {}
    });
  }, [webMuted]);

  const activePlat = platforms.find((p) => p.id === activePlatId) || platforms[0];
  const activeWv = activePlat ? webviewRefs.current[activePlat.id] : null;

  const handleAddPlatform = async (e) => {
    e.preventDefault();
    const n = newName.trim();
    const u = newUrl.trim();
    if (!n || !/^https?:\/\//i.test(u)) return;
    const item = { id: `custom-${Date.now()}`, name: n, url: u, kind: 'custom', cssClean: true };
    const next = await window.animeBox.platforms.save([...platforms, item]);
    setPlatforms(next);
    setActivePlatId(item.id);
    setNewName('');
    setNewUrl('https://');
    setAddOpen(false);
  };

  const handleRemovePlatform = async (id) => {
    const next = await window.animeBox.platforms.save(platforms.filter((p) => p.id !== id));
    setPlatforms(next);
    if (activePlatId === id && next[0]) setActivePlatId(next[0].id);
  };

  // Load IPTV when switching to iptv mode
  const refreshIptv = async () => {
    setLoadingIptv(true);
    try {
      const [subs, chs] = await Promise.all([
        window.animeBox?.iptv.subsList(),
        window.animeBox?.iptv.channels(),
      ]);
      setIptvSubs(subs || []);
      setChannels(chs || []);
      if (!activeChannel && chs?.[0]) {
        setActiveChannel(chs[0]);
        setActiveUrlIdx(0);
      }
    } finally {
      setLoadingIptv(false);
    }
  };

  useEffect(() => {
    if (mode === 'iptv' && channels.length === 0) {
      refreshIptv();
    }
  }, [mode]);

  const iptvGroups = useMemo(() => {
    const counts = new Map();
    for (const c of channels) {
      const g = c.group || '综合频道';
      counts.set(g, (counts.get(g) || 0) + 1);
    }
    return ['ALL', ...Array.from(counts.keys()).slice(0, 14)];
  }, [channels]);

  const filteredChannels = useMemo(() => {
    const q = chQuery.trim().toLowerCase();
    return channels.filter((c) => {
      if (selectedGroup !== 'ALL' && (c.group || '综合频道') !== selectedGroup) return false;
      if (q && !c.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [channels, selectedGroup, chQuery]);

  // Attach HLS player to active IPTV channel
  useEffect(() => {
    if (mode !== 'iptv' || !activeChannel) return undefined;
    const video = iptvVideoRef.current;
    const rawUrl = activeChannel.urls?.[activeUrlIdx];
    if (!video || !rawUrl) return undefined;

    if (iptvHlsRef.current) {
      iptvHlsRef.current.destroy();
      iptvHlsRef.current = null;
    }

    setIptvError('');
    onPlaybackStarted?.();

    const tryNextRoute = (msg) => {
      const nextIdx = activeUrlIdx + 1;
      if (activeChannel.urls && nextIdx < activeChannel.urls.length) {
        setActiveUrlIdx(nextIdx);
      } else {
        setIptvError(msg);
      }
    };

    const isHls = /\.m3u8(\?|$)/i.test(rawUrl) || !/\.(flv|mp4)(\?|$)/i.test(rawUrl);
    if (isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        liveSyncDurationCount: 3,
        liveMaxLatencyDurationCount: 6,
      });
      iptvHlsRef.current = hls;
      hls.loadSource(rawUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        video.muted = iptvMuted;
        video.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (data.fatal) {
          tryNextRoute(`直播流连接失败 (${data.details})，请切换其他频道或线路`);
        }
      });
    } else {
      video.src = rawUrl;
      video.muted = iptvMuted;
      video.play().catch(() => tryNextRoute('当前直播源暂不可播放'));
    }

    return () => {
      if (iptvHlsRef.current) {
        iptvHlsRef.current.destroy();
        iptvHlsRef.current = null;
      }
    };
  }, [mode, activeChannel?.id, activeUrlIdx]);

  useEffect(() => {
    if (iptvVideoRef.current) iptvVideoRef.current.muted = iptvMuted;
  }, [iptvMuted]);

  if (mode === 'iptv') {
    return (
      <div className="max-w-7xl mx-auto px-6 py-6 space-y-5 pb-14">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-white flex items-center gap-2">
              <Tv className="w-5 h-5 text-emerald-400" />
              电视 IPTV 直播频道
            </h1>
            <p className="text-xs text-zinc-400 mt-0.5">
              已加载 {channels.length} 个直播台 · 失败自动顺延备用线路
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => onModeChange?.('webview')}
              className="px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-zinc-200 cursor-pointer"
            >
              切回平台分栏
            </button>
            <button
              onClick={() => setSubManagerOpen((s) => !s)}
              className="px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-zinc-200 cursor-pointer"
            >
              管理 M3U 订阅 ({iptvSubs.length})
            </button>
            <button
              onClick={refreshIptv}
              disabled={loadingIptv}
              className="px-3.5 py-1.5 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingIptv ? 'animate-spin' : ''}`} />
              刷新频道表
            </button>
          </div>
        </div>

        {subManagerOpen && (
          <div className="rounded-2xl border border-white/[0.1] bg-[#111218] p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-white">IPTV .m3u / .m3u8 订阅源</span>
              <button
                onClick={async () => {
                  const next = await window.animeBox.iptv.importFile();
                  if (next) refreshIptv();
                }}
                className="px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                导入本地 .m3u 文件
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newSubUrl.trim().startsWith('http')) return;
                const next = [
                  ...iptvSubs,
                  {
                    id: `sub-${Date.now()}`,
                    name: newSubName.trim() || '自定义 M3U',
                    url: newSubUrl.trim(),
                    enabled: true,
                  },
                ];
                await window.animeBox.iptv.subsSave(next);
                setNewSubName('');
                setNewSubUrl('');
                refreshIptv();
              }}
              className="flex flex-wrap gap-2"
            >
              <input
                type="text"
                value={newSubName}
                onChange={(e) => setNewSubName(e.target.value)}
                placeholder="订阅名称"
                className="w-36 h-8 px-3 rounded-lg bg-[#07080c] border border-white/[0.08] text-white focus:outline-none"
              />
              <input
                type="url"
                value={newSubUrl}
                onChange={(e) => setNewSubUrl(e.target.value)}
                placeholder="https://.../channels.m3u"
                className="flex-1 min-w-[200px] h-8 px-3 rounded-lg bg-[#07080c] border border-white/[0.08] text-white focus:outline-none"
              />
              <button
                type="submit"
                className="px-3.5 h-8 rounded-lg bg-white text-black font-semibold cursor-pointer"
              >
                添加订阅
              </button>
            </form>

            <div className="space-y-1.5">
              {iptvSubs.map((sub) => (
                <div
                  key={sub.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/[0.03] border border-white/[0.06]"
                >
                  <div className="min-w-0">
                    <span className="text-zinc-200 font-medium">{sub.name}</span>
                    <span className="ml-2 text-zinc-500 font-mono truncate">{sub.url}</span>
                  </div>
                  <button
                    onClick={async () => {
                      await window.animeBox.iptv.subsSave(iptvSubs.filter((s) => s.id !== sub.id));
                      refreshIptv();
                    }}
                    className="text-zinc-500 hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Live Video Stage + Channel List */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 space-y-3">
            <div
              ref={iptvContainerRef}
              className="relative aspect-video rounded-3xl overflow-hidden bg-black border border-white/[0.1] shadow-2xl"
            >
              <video ref={iptvVideoRef} className="w-full h-full object-contain" playsInline />

              <div className="absolute top-3 left-3 flex items-center gap-2 px-3 py-1 rounded-full bg-black/65 backdrop-blur-md border border-white/10 text-xs">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span className="font-semibold text-white">LIVE</span>
                {activeChannel && (
                  <span className="text-zinc-300">
                    · {activeChannel.name} (线路 {activeUrlIdx + 1}/{activeChannel.urls?.length || 1})
                  </span>
                )}
              </div>

              <div className="absolute bottom-3 right-3 flex items-center gap-2">
                <button
                  onClick={() => setIptvMuted((m) => !m)}
                  className="p-2 rounded-xl bg-black/65 hover:bg-black/85 border border-white/10 text-white cursor-pointer"
                >
                  {iptvMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
                <button
                  onClick={() => iptvContainerRef.current?.requestFullscreen?.().catch(() => {})}
                  className="p-2 rounded-xl bg-black/65 hover:bg-black/85 border border-white/10 text-white cursor-pointer"
                >
                  <Maximize className="w-4 h-4" />
                </button>
              </div>

              {iptvError && (
                <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center gap-2 p-6 text-center">
                  <AlertTriangle className="w-8 h-8 text-amber-400" />
                  <p className="text-xs text-zinc-300">{iptvError}</p>
                </div>
              )}
            </div>

            {activeChannel?.urls?.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-zinc-500 mr-1">备用信号：</span>
                {activeChannel.urls.map((_, i) => (
                  <button
                    key={i}
                    onClick={() => setActiveUrlIdx(i)}
                    className={`px-2.5 py-1 rounded-lg text-xs cursor-pointer ${
                      i === activeUrlIdx
                        ? 'bg-white text-black font-semibold'
                        : 'bg-white/[0.05] text-zinc-300 hover:bg-white/[0.1]'
                    }`}
                  >
                    线路 {i + 1}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-4 rounded-3xl border border-white/[0.08] bg-[#111218]/90 p-4 flex flex-col max-h-[540px] space-y-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={chQuery}
                onChange={(e) => setChQuery(e.target.value)}
                placeholder="筛选台名..."
                className="w-full h-8 pl-8 pr-3 rounded-xl bg-[#07080c] border border-white/[0.08] text-xs text-white focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap gap-1">
              {iptvGroups.map((g) => (
                <button
                  key={g}
                  onClick={() => setSelectedGroup(g)}
                  className={`px-2 py-1 rounded-lg text-[11px] cursor-pointer ${
                    selectedGroup === g
                      ? 'bg-white/[0.15] text-white font-medium'
                      : 'text-zinc-400 hover:bg-white/[0.05]'
                  }`}
                >
                  {g === 'ALL' ? '全部' : g}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto space-y-1 pr-1">
              {loadingIptv ? (
                <div className="py-12 flex justify-center">
                  <Loader2 className="w-5 h-5 animate-spin text-zinc-400" />
                </div>
              ) : (
                filteredChannels.map((ch) => {
                  const active = activeChannel?.id === ch.id;
                  return (
                    <button
                      key={ch.id}
                      onClick={() => {
                        setActiveChannel(ch);
                        setActiveUrlIdx(0);
                      }}
                      className={`w-full px-3 py-2 rounded-xl text-left flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors ${
                        active
                          ? 'bg-white text-black font-semibold'
                          : 'bg-white/[0.02] hover:bg-white/[0.07] text-zinc-200'
                      }`}
                    >
                      <span className="truncate flex items-center gap-2">
                        <Radio className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-emerald-600' : 'text-zinc-500'}`} />
                        {ch.name}
                      </span>
                      <span className={`text-[10px] shrink-0 ${active ? 'text-black/70' : 'text-zinc-500'}`}>
                        {ch.urls.length}线
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-[calc(100vh-88px)] flex flex-col px-4 py-3 gap-2.5">
      {/* Keep-Alive Platform Tab Bar & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-white/[0.03] border border-white/[0.06]">
          {platforms.map((p) => {
            const active = activePlat?.id === p.id;
            return (
              <div
                key={p.id}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs transition-colors ${
                  active ? 'bg-white text-black font-semibold' : 'text-zinc-300 hover:bg-white/[0.06]'
                }`}
              >
                <button onClick={() => setActivePlatId(p.id)} className="cursor-pointer">
                  {p.name}
                </button>
                {!p.builtin && (
                  <button
                    onClick={() => handleRemovePlatform(p.id)}
                    className={`ml-1 opacity-60 hover:opacity-100 cursor-pointer ${
                      active ? 'text-black' : 'text-zinc-400'
                    }`}
                  >
                    ×
                  </button>
                )}
              </div>
            );
          })}
          <button
            onClick={() => setAddOpen((v) => !v)}
            className="px-2 py-1 rounded-lg text-xs text-zinc-400 hover:text-white inline-flex items-center gap-1 cursor-pointer"
            title="新增自定义站点分栏"
          >
            <Plus className="w-3.5 h-3.5" />
            添加
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex items-center gap-1 bg-white/[0.04] border border-white/[0.07] rounded-xl p-0.5">
            <button
              onClick={() => activeWv?.canGoBack?.() && activeWv.goBack()}
              className="p-1.5 rounded-lg text-zinc-300 hover:text-white hover:bg-white/[0.08] cursor-pointer"
              title="后退"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => activeWv?.canGoForward?.() && activeWv.goForward()}
              className="p-1.5 rounded-lg text-zinc-300 hover:text-white hover:bg-white/[0.08] cursor-pointer"
              title="前进"
            >
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => activeWv?.reload?.()}
              className="p-1.5 rounded-lg text-zinc-300 hover:text-white hover:bg-white/[0.08] cursor-pointer"
              title="刷新当前分栏"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setWebMuted((m) => !m)}
              className="p-1.5 rounded-lg text-zinc-300 hover:text-white hover:bg-white/[0.08] cursor-pointer"
              title={webMuted ? '取消静音' : '分栏一键静音'}
            >
              {webMuted ? <VolumeX className="w-3.5 h-3.5 text-amber-400" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>
          </div>

          <button
            onClick={() => {
              const next = !cleanCssEnabled;
              setCleanCssEnabled(next);
              if (next && activeWv) activeWv.insertCSS(PLATFORM_CLEAN_CSS).catch(() => {});
            }}
            className={`h-8 px-2.5 rounded-xl border text-xs inline-flex items-center gap-1 cursor-pointer ${
              cleanCssEnabled
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                : 'bg-white/[0.04] border-white/[0.07] text-zinc-400'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            净化CSS
          </button>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (quickJumpTitle.trim()) onJumpSearch?.('video', quickJumpTitle.trim());
            }}
            className="hidden xl:flex items-center gap-1 bg-white/[0.04] border border-white/[0.07] rounded-xl px-2 h-8"
          >
            <Compass className="w-3.5 h-3.5 text-zinc-500" />
            <input
              type="text"
              value={quickJumpTitle}
              onChange={(e) => setQuickJumpTitle(e.target.value)}
              placeholder="看到好片？输片名全源搜正片..."
              className="w-40 bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none"
            />
          </form>

          <button
            onClick={() => onModeChange?.('iptv')}
            className="h-8 px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Tv className="w-3.5 h-3.5 text-emerald-400" />
            IPTV
          </button>

          {activePlat && (
            <button
              onClick={() => window.animeBox?.browser.openExternal(activeWv?.getURL?.() || activePlat.url)}
              className="h-8 px-2.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.07] text-xs text-zinc-300 cursor-pointer"
              title="在默认浏览器中打开"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {addOpen && (
        <form
          onSubmit={handleAddPlatform}
          className="rounded-2xl border border-white/[0.1] bg-[#111218] p-3 flex flex-wrap items-center gap-2 shrink-0 text-xs"
        >
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="平台名称（如 Twitch / YouTube）"
            className="w-44 h-8 px-3 rounded-lg bg-[#07080c] border border-white/[0.08] text-white focus:outline-none"
          />
          <input
            type="url"
            value={newUrl}
            onChange={(e) => setNewUrl(e.target.value)}
            placeholder="https://..."
            className="flex-1 min-w-[220px] h-8 px-3 rounded-lg bg-[#07080c] border border-white/[0.08] text-white focus:outline-none"
          />
          <button type="submit" className="px-4 h-8 rounded-lg bg-white text-black font-semibold cursor-pointer">
            添加并切换
          </button>
          <button
            type="button"
            onClick={() => setAddOpen(false)}
            className="px-3 h-8 rounded-lg bg-white/[0.06] text-zinc-300 cursor-pointer"
          >
            取消
          </button>
        </form>
      )}

      {/* Keep-Alive Webview Stack */}
      <div className="relative flex-1 min-h-0 rounded-2xl overflow-hidden border border-white/[0.08] bg-[#0a0b10]">
        {platforms
          .filter((p) => mountedIds.has(p.id))
          .map((p) => {
            const isActive = activePlat?.id === p.id;
            return (
              <webview
                key={p.id}
                ref={(el) => bindWebviewRef(p.id, el)}
                src={p.url}
                partition="persist:media-platforms"
                allowpopups="false"
                useragent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
                className={`absolute inset-0 w-full h-full ${
                  isActive ? 'z-10 visible opacity-100' : 'z-0 invisible opacity-0 pointer-events-none'
                }`}
              />
            );
          })}
      </div>
    </div>
  );
}
