import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  AppWindow,
  SkipForward,
  PictureInPicture2,
  Globe,
  RefreshCw,
  Loader2,
  AlertTriangle,
  ExternalLink,
  Sliders,
} from 'lucide-react';

const SPEEDS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0, 3.0];

const ASPECT_MODES = [
  { id: 'contain', label: '适应', cls: 'object-contain' },
  { id: 'cover', label: '铺满', cls: 'object-cover' },
  { id: 'fill', label: '拉伸', cls: 'object-fill' },
  { id: '16:9', label: '16:9', cls: 'object-fill aspect-video max-h-full max-w-full m-auto' },
  { id: '4:3', label: '4:3', cls: 'object-fill aspect-[4/3] max-h-full max-w-full m-auto' },
];

function formatTime(sec) {
  if (!sec || !Number.isFinite(sec)) return '00:00';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function VideoPlayer({
  streamInfo,
  sniffing,
  sniffMessage,
  episode,
  selectionNotice,
  resumeTime, transfer,
  settings,
  effectiveSpeed,
  effectiveSkipIntro,
  effectiveSkipOutro,
  hasNext,
  onNextEpisode,
  onPosition,
  onProgress,
  onRetrySniff,
  onCancelSniff,
  onPlaybackError,
}) {
  const initialPlayback = useRef(transfer);
  const containerRef = useRef(null);
  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  const hideTimerRef = useRef(null);
  const toastTimerRef = useRef(null);
  const outroTriggeredRef = useRef(false);
  const lastSavedAtRef = useRef(0);
  const playback = useRef({ from: null, advanced: false });

  // Long-press 3x boost refs
  const keyHoldTimerRef = useRef(null);
  const keyBoostingRef = useRef(false);
  const ptrHoldTimerRef = useRef(null);
  const ptrBoostingRef = useRef(false);
  const suppressNextClickRef = useRef(false);

  const [webMode, setWebMode] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(transfer?.volume ?? 1);
  const [muted, setMuted] = useState(transfer?.muted ?? false);
  const [speed, setSpeed] = useState(effectiveSpeed || settings?.defaultSpeed || 1.0);
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [windowFullscreen, setWindowFullscreen] = useState(false);
  const [resolution, setResolution] = useState({ width: 0, height: 0 });
  const [hlsLevels, setHlsLevels] = useState([]);
  const [currentLevel, setCurrentLevel] = useState(-1);
  const [showQualityMenu, setShowQualityMenu] = useState(false);
  const [showVisualMenu, setShowVisualMenu] = useState(false);
  const [aspectMode, setAspectMode] = useState('contain');
  const [sharpen, setSharpen] = useState(false);
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [saturate, setSaturate] = useState(100);
  const [boostActive, setBoostActive] = useState(false);
  const [toast, setToast] = useState('');
  const [videoError, setVideoError] = useState('');

  const showToast = (msg) => {
    setToast(msg);
    clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(''), 2600);
  };

  useEffect(() => () => {
    clearTimeout(toastTimerRef.current);
    clearTimeout(hideTimerRef.current);
    clearTimeout(ptrHoldTimerRef.current);
  }, []);

  useEffect(() => {
    setSpeed(initialPlayback.current?.speed || effectiveSpeed || settings?.defaultSpeed || 1.0);
  }, [effectiveSpeed, settings?.defaultSpeed, episode?.url]);

  useEffect(() => {
    setWebMode(false);
    setVideoError('');
    setCurrentTime(0);
    setDuration(0);
    setBuffered(0);
    setResolution({ width: 0, height: 0 });
    setHlsLevels([]);
    setCurrentLevel(-1);
    setShowQualityMenu(false);
    setShowVisualMenu(false);
    setShowSpeedMenu(false);
    setBoostActive(false);
    outroTriggeredRef.current = false;
  }, [episode?.url]);

  useEffect(() => {
    const video = videoRef.current;
    playback.current = { from: null, advanced: false };
    lastSavedAtRef.current = 0;
    setPlaying(false);
    if (!video || webMode || !streamInfo?.ok || !streamInfo?.playUrl) return;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    setVideoError('');
    const playUrl = streamInfo.playUrl;
    const position = initialPlayback.current;
    video.volume = volume;
    video.muted = muted;
    const startPlayback = () => {
      if (document.documentElement.hasAttribute('data-boss-hidden')) return;
      video.playbackRate = position?.speed || speed;
      if (!position?.paused || position.episodeUrl !== episode?.url) video.play().catch(() => {});
    };
    const isHls = streamInfo.format === 'hls' || /\.m3u8/i.test(playUrl);

    let disposed = false;
    function attach(Hls) {
      if (disposed) return;
      if (Hls?.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          capLevelToPlayerSize: false,
        });
        hlsRef.current = hls;
        hls.loadSource(playUrl);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, (_, data) => {
          const levels = (data?.levels || hls.levels || []).map((lv, index) => ({
            index,
            width: lv.width || 0,
            height: lv.height || 0,
            bitrate: lv.bitrate || 0,
            label: lv.height ? `${lv.height}P` : `线路 ${index + 1}`,
          }));
          setHlsLevels(levels);

          if (levels.length > 1) {
            const best = levels.reduce((acc, cur) => {
              if (cur.height !== acc.height) return cur.height > acc.height ? cur : acc;
              return cur.bitrate > acc.bitrate ? cur : acc;
            }, levels[0]);
            hls.startLevel = best.index;
            hls.currentLevel = best.index;
            setCurrentLevel(best.index);
          } else {
            setCurrentLevel(0);
          }

          startPlayback();
        });
        hls.on(Hls.Events.LEVEL_SWITCHED, (_, data) => {
          setCurrentLevel(data.level);
          const lv = hls.levels?.[data.level];
          if (lv?.width && lv?.height) {
            setResolution({ width: lv.width, height: lv.height });
          }
        });
        hls.on(Hls.Events.ERROR, (_, data) => {
          if (data.fatal && hlsRef.current === hls) {
            const msg = `HLS 播放异常 (${data.details})，可重试或切换「内嵌原网页播放」`;
            reportPlaybackError(msg);
          }
        });
      } else {
        video.src = playUrl;
        startPlayback();
      }
    }
    if (isHls) {
      import('hls.js').then(module => attach(module.default)).catch(() => {
        if (disposed) return;
        reportPlaybackError('播放器载入失败，请重试');
      });
    } else attach();

    return () => {
      disposed = true;
      video.pause();
      if (hlsRef.current) {
        const previous = hlsRef.current;
        hlsRef.current = null;
        previous.destroy();
      }
    };
  }, [streamInfo?.playUrl, streamInfo?.ok, streamInfo?.format, webMode]);

  useEffect(() => {
    if (videoRef.current && !boostActive) {
      videoRef.current.playbackRate = speed;
    }
  }, [speed, boostActive]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.isComposing ||
          e.target?.isContentEditable || document.querySelector('dialog[open], [role="dialog"]') ||
          [...document.querySelectorAll('[popover]')].some(el => el.getClientRects().length)) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const video = videoRef.current;
      if (!video || webMode) return;

      if (e.code === 'Space') {
        // Leave keyboard activation to the focused control, including the
        // skip-time stepper and the playback menus.
        if (e.target?.closest?.('button, a, [role=button], summary')) return;
        e.preventDefault();
        if (video.paused) video.play().catch(() => {});
        else video.pause();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (!e.repeat && !keyHoldTimerRef.current && !keyBoostingRef.current) {
          keyHoldTimerRef.current = setTimeout(() => {
            keyHoldTimerRef.current = null;
            keyBoostingRef.current = true;
            setBoostActive(true);
            video.playbackRate = 3.0;
          }, 260);
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        video.currentTime = Math.max(0, video.currentTime - 5);
        showToast('快退 5 秒');
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const nextVol = Math.min(1, video.volume + 0.1);
        video.volume = nextVol;
        setVolume(nextVol);
        showToast(`音量 ${Math.round(nextVol * 100)}%`);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        const nextVol = Math.max(0, video.volume - 0.1);
        video.volume = nextVol;
        setVolume(nextVol);
        showToast(`音量 ${Math.round(nextVol * 100)}%`);
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key.toLowerCase() === 'w') {
        e.preventDefault();
        toggleWindowFullscreen();
      } else if (e.key === 'Escape' && windowFullscreen) {
        e.preventDefault();
        setWindowFullscreen(false);
      } else if (e.key.toLowerCase() === 'n' && hasNext) {
        e.preventDefault();
        onNextEpisode?.();
      }
    };

    const onKeyUp = (e) => {
      if (e.key !== 'ArrowRight') return;
      const video = videoRef.current;
      if (keyHoldTimerRef.current) {
        clearTimeout(keyHoldTimerRef.current);
        keyHoldTimerRef.current = null;
        if (video && !webMode) {
          video.currentTime = Math.min(video.duration || 0, video.currentTime + 5);
          showToast('快进 5 秒');
        }
      }
      if (keyBoostingRef.current) {
        keyBoostingRef.current = false;
        setBoostActive(false);
        if (video) video.playbackRate = speed;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      clearTimeout(keyHoldTimerRef.current);
      keyHoldTimerRef.current = null;
    };
  }, [webMode, hasNext, onNextEpisode, windowFullscreen, speed]);

  const bumpControls = () => {
    setControlsVisible(true);
    clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => {
      if (playing) setControlsVisible(false);
    }, 2800);
  };

  const togglePlay = () => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) video.play().catch(() => {});
    else video.pause();
  };

  const handleVideoPointerDown = (e) => {
    if (e.button !== 0 || webMode) return;
    const video = videoRef.current;
    if (!video || video.paused) return;
    clearTimeout(ptrHoldTimerRef.current);
    ptrHoldTimerRef.current = setTimeout(() => {
      ptrHoldTimerRef.current = null;
      ptrBoostingRef.current = true;
      suppressNextClickRef.current = true;
      setBoostActive(true);
      video.playbackRate = 3.0;
    }, 320);
  };

  const handleVideoPointerEnd = () => {
    clearTimeout(ptrHoldTimerRef.current);
    ptrHoldTimerRef.current = null;
    if (ptrBoostingRef.current) {
      ptrBoostingRef.current = false;
      setBoostActive(false);
      if (videoRef.current) videoRef.current.playbackRate = speed;
    }
  };

  const toggleFullscreen = () => {
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) el.requestFullscreen().catch(() => {});
    else document.exitFullscreen().catch(() => {});
  };

  const toggleWindowFullscreen = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    setWindowFullscreen((prev) => !prev);
  };

  const togglePiP = async () => {
    const video = videoRef.current;
    if (!video) return;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await video.requestPictureInPicture();
    } catch {
      // ignore
    }
  };

  const syncVideoResolution = () => {
    const video = videoRef.current;
    if (video && video.videoWidth && video.videoHeight) {
      setResolution({ width: video.videoWidth, height: video.videoHeight });
    }
  };

  const skipIntro = effectiveSkipIntro ?? settings?.skipIntroSec ?? 0;
  const skipOutro = effectiveSkipOutro ?? settings?.skipOutroSec ?? 0;

  const reportPlaybackError = (msg) => {
    if (!streamInfo?.ok || playback.current.failed) return;
    playback.current.failed = true;
    setVideoError(msg);
    onPlaybackError?.(msg);
  };

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (!video) return;
    syncVideoResolution();
    const dur = video.duration || 0;
    setDuration(dur);

    const position = initialPlayback.current;
    initialPlayback.current = null;
    if (position && position.episodeUrl === episode?.url && Number.isFinite(position.currentTime)) {
      video.currentTime = position.currentTime;
    } else if (resumeTime && resumeTime > 3 && (!dur || resumeTime < dur - 5)) {
      video.currentTime = resumeTime;
      showToast(`已为你从 ${formatTime(resumeTime)} 续播`);
    } else if (skipIntro > 0 && dur > skipIntro + 10) {
      video.currentTime = skipIntro;
      showToast(`已跳过片头 ${skipIntro} 秒`);
    }
  };

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video) return;
    const t = video.currentTime || 0;
    const d = video.duration || 0;
    setCurrentTime(t);
    setDuration(d);

    if (video.buffered?.length > 0) {
      setBuffered(video.buffered.end(video.buffered.length - 1));
    }

    // Loading, restoring a position and skipping the intro can each fire
    // timeupdate before a frame plays. Wait for movement after 'playing'.
    const state = playback.current;
    if (!streamInfo?.ok || state.failed || video.paused || video.seeking || state.from == null ||
        !Number.isFinite(t) || t <= state.from) return;
    state.from = t;
    state.advanced = true;
    onPosition?.(t);
    const now = Date.now();
    if (!lastSavedAtRef.current || now - lastSavedAtRef.current > 4000) {
      lastSavedAtRef.current = now;
      onProgress?.(t, d);
    }

    if (
      settings?.autoPlayNext &&
      skipOutro > 0 &&
      hasNext &&
      d > 60 &&
      d - t <= skipOutro &&
      !outroTriggeredRef.current
    ) {
      outroTriggeredRef.current = true;
      showToast('即将自动连播下一集...');
      onNextEpisode?.();
    }
  };

  const saveIfPlayed = (video) => {
    const state = playback.current;
    if (!state.advanced || state.failed || video.seeking || !streamInfo?.ok || !(video.currentTime > 0)) return false;
    onProgress?.(video.currentTime, video.duration);
    return true;
  };

  const handleEnded = (event) => {
    if (outroTriggeredRef.current || !saveIfPlayed(event.currentTarget)) return;
    if (settings?.autoPlayNext && hasNext) {
      onNextEpisode?.();
    }
  };

  const activeAspectCls = ASPECT_MODES.find((m) => m.id === aspectMode)?.cls || 'object-contain';
  const filterCss = [
    sharpen ? 'url(#mian-sharpen)' : '',
    brightness !== 100 ? `brightness(${brightness}%)` : '',
    contrast !== 100 ? `contrast(${contrast}%)` : '',
    saturate !== 100 ? `saturate(${saturate}%)` : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      ref={containerRef}
      onMouseMove={bumpControls}
      className={
        windowFullscreen && !isFullscreen
          ? 'fixed inset-0 z-50 w-screen h-screen bg-black select-none group app-no-drag'
          : 'relative w-full aspect-video max-h-[600px] rounded-3xl overflow-hidden bg-black border border-white/[0.08] shadow-2xl shadow-black/70 select-none group'
      }
    >
      {/* Inline SVG Sharpen Filter */}
      <svg className="hidden" aria-hidden="true">
        <defs>
          <filter id="mian-sharpen">
            <feConvolveMatrix
              order="3"
              kernelMatrix="0 -0.35 0 -0.35 2.4 -0.35 0 -0.35 0"
              preserveAlpha="true"
            />
          </filter>
        </defs>
      </svg>

      {webMode && episode?.url ? (
        <div className="w-full h-full flex flex-col bg-[#0b0e18]">
          <div className="h-9 px-3 bg-white/5 border-b border-white/10 flex items-center justify-between text-xs text-slate-300 shrink-0">
            <span className="truncate">内嵌网页播放：{episode.name}</span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setWebMode(false)}
                className="px-2 py-0.5 rounded bg-violet-600/80 hover:bg-violet-500 text-white cursor-pointer"
              >
                切回纯净播放器
              </button>
              <button
                onClick={() => window.animeBox?.browser.openSiteWindow(episode.url, episode.name)}
                className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-slate-200 inline-flex items-center gap-1 cursor-pointer"
              >
                <ExternalLink className="w-3 h-3" />
                独立窗口
              </button>
            </div>
          </div>
          <webview
            src={episode.url}
            partition="persist:anime-browser"
            className="w-full flex-1 bg-black"
            allowpopups="false"
          />
        </div>
      ) : (
        <>
          <video
            key={streamInfo?.playUrl || 'pending'}
            ref={videoRef}
            onClick={togglePlay}
            onDoubleClick={toggleFullscreen}
            onPointerDown={handleVideoPointerDown}
            onPointerUp={handleVideoPointerEnd}
            onPointerLeave={handleVideoPointerEnd}
            onPlay={() => setPlaying(true)}
            onPlaying={event => {
              playback.current.started = true;
              playback.current.from = event.currentTarget.currentTime;
            }}
            onSeeking={() => { playback.current.from = null; }}
            onSeeked={event => {
              const video = event.currentTarget;
              if (playback.current.started && !video.paused) playback.current.from = video.currentTime;
            }}
            onPause={event => {
              setPlaying(false);
              playback.current.started = false;
              playback.current.from = null;
              if (!event.currentTarget.ended) saveIfPlayed(event.currentTarget);
            }}
            onLoadedMetadata={handleLoadedMetadata}
            onResize={syncVideoResolution}
            onTimeUpdate={handleTimeUpdate}
            onEnded={handleEnded}
            onError={() => reportPlaybackError('视频流加载失败，请重试或切换线路 / 内嵌原网页播放')}
            style={filterCss ? { filter: filterCss } : undefined}
            className={`w-full h-full bg-black cursor-pointer ${activeAspectCls}`}
          />

          {!sniffing && selectionNotice && (
            <div role="status" className="absolute inset-0 flex items-center justify-center px-5 text-sm text-amber-200">
              {selectionNotice}
            </div>
          )}

          {/* 3x Long-Press Boost Indicator */}
          {boostActive && (
            <div className="absolute top-4 left-1/2 -translate-x-1/2 px-3.5 py-1.5 rounded-full bg-violet-600/85 backdrop-blur-md border border-violet-300/30 text-xs font-semibold text-white z-20 animate-pulse">
              ▶▶ 3.0x 倍速快进中
            </div>
          )}

          {/* Toast */}
          {!boostActive && toast && (
            <div className="absolute top-4 left-1/2 -translate-x-1/2 px-3.5 py-1.5 rounded-full bg-black/75 backdrop-blur-md border border-white/15 text-xs text-white z-20">
              {toast}
            </div>
          )}

          {/* Top quick toggle */}
          {episode?.url && (
            <div
              className={`absolute top-3 right-3 z-20 flex items-center gap-2 transition-opacity duration-200 ${
                controlsVisible || sniffing || !streamInfo?.ok ? 'opacity-100' : 'opacity-0'
              }`}
            >
              <button
                onClick={() => setWebMode(true)}
                className="px-2.5 py-1 rounded-lg bg-black/65 hover:bg-black/85 backdrop-blur-md border border-white/15 text-xs text-slate-200 flex items-center gap-1.5 cursor-pointer"
                title="如果直链播放异常，可切换到内置去广告网页播放"
              >
                <Globe className="w-3.5 h-3.5 text-violet-300" />
                内嵌原网页播放
              </button>
            </div>
          )}

          {/* Sniffing overlay */}
          {sniffing && (
            <div className="absolute inset-0 bg-black/85 backdrop-blur-sm flex flex-col items-center justify-center gap-3 z-10 p-6 text-center">
              <Loader2 className="w-8 h-8 animate-spin text-zinc-200" />
              <div className="text-sm font-medium text-white">
                {sniffMessage || '正在解析与嗅探高清视频流...'}
              </div>
              <div className="text-xs text-zinc-400 max-w-md">
                {episode?.name ? `正在准备「${episode.name}」` : '请稍候...'}
              </div>
              <div className="flex items-center gap-2 mt-1">
                <button
                  onClick={onCancelSniff}
                  className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs text-zinc-200 cursor-pointer"
                >
                  取消嗅探
                </button>
                {episode?.url && (
                  <button
                    onClick={() => {
                      onCancelSniff?.();
                      setWebMode(true);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-white text-black font-medium text-xs cursor-pointer"
                  >
                    直接内嵌原网页播放
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Error / Blocked overlay */}
          {!sniffing && (videoError || (streamInfo && !streamInfo.ok)) && (
            <div className="absolute inset-0 bg-black/85 backdrop-blur-sm flex flex-col items-center justify-center gap-3 z-10 p-6 text-center">
              <AlertTriangle className="w-9 h-9 text-amber-400" />
              <div className="text-sm font-semibold text-white">
                {videoError || streamInfo?.reason || '未能提取到直链视频'}
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5 mt-1">
                <button
                  onClick={onRetrySniff}
                  className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  重新嗅探
                </button>
                {episode?.url && (
                  <>
                    <button
                      onClick={() => setWebMode(true)}
                      className="px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs text-white flex items-center gap-1.5 cursor-pointer"
                    >
                      <Globe className="w-3.5 h-3.5" />
                      内嵌原网页播放
                    </button>
                    <button
                      onClick={() => window.animeBox?.browser.openSiteWindow(episode.url, episode.name)}
                      className="px-3.5 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/30 text-xs text-amber-200 flex items-center gap-1.5 cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      弹窗去验证/观看
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Custom Bottom Control Bar */}
          {!sniffing && streamInfo?.ok && !videoError && (
            <div
              className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/70 to-transparent pt-10 pb-3 px-4 transition-opacity duration-200 z-20 ${
                controlsVisible || !playing ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
            >
              {/* Progress bar */}
              <div className="relative h-4 flex items-center cursor-pointer group/bar mb-1">
                <div className="w-full h-1 group-hover/bar:h-1.5 transition-all rounded-full bg-white/20 overflow-hidden relative">
                  <div
                    className="absolute inset-y-0 left-0 bg-white/30"
                    style={{ width: `${duration > 0 ? (buffered / duration) * 100 : 0}%` }}
                  />
                  <div
                    className="absolute inset-y-0 left-0 bg-white rounded-full"
                    style={{ width: `${duration > 0 ? (currentTime / duration) * 100 : 0}%` }}
                  />
                </div>
                <input
                  type="range"
                  aria-label="视频播放进度"
                  aria-valuetext={`${formatTime(currentTime)} / ${formatTime(duration)}`}
                  min={0}
                  max={duration || 100}
                  step={0.5}
                  value={currentTime}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    if (videoRef.current) videoRef.current.currentTime = next;
                    setCurrentTime(next);
                  }}
                  className="absolute inset-0 w-full opacity-0 cursor-pointer"
                />
              </div>

              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <button onClick={togglePlay} className="text-white hover:text-violet-300 cursor-pointer">
                    {playing ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 fill-white" />}
                  </button>
                  {hasNext && (
                    <button
                      onClick={onNextEpisode}
                      className="text-slate-200 hover:text-white cursor-pointer"
                      title="下一集 (N)"
                    >
                      <SkipForward className="w-4 h-4" />
                    </button>
                  )}

                  <div className="flex items-center gap-1.5 group/vol">
                    <button
                      onClick={() => {
                        const nextMuted = !muted;
                        setMuted(nextMuted);
                        if (videoRef.current) videoRef.current.muted = nextMuted;
                      }}
                      className="text-slate-200 hover:text-white cursor-pointer"
                    >
                      {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                    </button>
                    <input
                      type="range"
                      aria-label="视频音量"
                      aria-valuetext={`${muted ? 0 : Math.round(volume * 100)}%`}
                      style={{ '--il-position': muted ? 0 : volume }}
                      min={0}
                      max={1}
                      step={0.05}
                      value={muted ? 0 : volume}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setVolume(v);
                        setMuted(v === 0);
                        if (videoRef.current) {
                          videoRef.current.volume = v;
                          videoRef.current.muted = v === 0;
                        }
                      }}
                      className="il-slider il-slider-video w-16"
                    />
                  </div>

                  <span className="text-xs text-slate-300 font-mono">
                    {formatTime(currentTime)} / {formatTime(duration)}
                  </span>
                </div>

                <div className="flex items-center gap-2.5 relative">
                  {(resolution.width > 0 || hlsLevels.length > 1) && (
                    <div className="relative">
                      <button
                        onClick={() => {
                          setShowSpeedMenu(false);
                          setShowVisualMenu(false);
                          if (hlsLevels.length > 1) setShowQualityMenu((v) => !v);
                        }}
                        className={`px-2 py-1 rounded-md bg-white/10 text-[11px] font-mono text-slate-200 ${
                          hlsLevels.length > 1 ? 'hover:bg-white/20 cursor-pointer' : 'cursor-default'
                        }`}
                        title={
                          resolution.width > 0
                            ? `当前真实分辨率: ${resolution.width}×${resolution.height}`
                            : '画质选择'
                        }
                      >
                        {resolution.width > 0
                          ? `${resolution.width}×${resolution.height}`
                          : hlsLevels[currentLevel]?.label || '最高画质'}
                      </button>
                      {showQualityMenu && hlsLevels.length > 1 && (
                        <div className="il-player-menu absolute bottom-9 right-0 p-1 flex flex-col min-w-[92px]">
                          <button
                            onClick={() => {
                              if (hlsRef.current) hlsRef.current.currentLevel = -1;
                              setCurrentLevel(-1);
                              setShowQualityMenu(false);
                            }}
                            aria-pressed={currentLevel === -1}
                            className="px-2.5 py-1.5 text-xs text-left"
                          >
                            自动
                          </button>
                          {[...hlsLevels]
                            .sort((a, b) => b.height - a.height || b.bitrate - a.bitrate)
                            .map((lv) => (
                              <button
                                key={lv.index}
                                onClick={() => {
                                  if (hlsRef.current) hlsRef.current.currentLevel = lv.index;
                                  setCurrentLevel(lv.index);
                                  setShowQualityMenu(false);
                                }}
                                aria-pressed={currentLevel === lv.index}
                                className="px-2.5 py-1.5 text-xs text-left"
                              >
                                {lv.width && lv.height ? `${lv.height}P` : lv.label}
                              </button>
                            ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Visual / Aspect & Sharpen Menu */}
                  <div className="relative">
                    <button
                      onClick={() => {
                        setShowSpeedMenu(false);
                        setShowQualityMenu(false);
                        setShowVisualMenu((v) => !v);
                      }}
                      className={`px-2 py-1 rounded-md text-xs inline-flex items-center gap-1 cursor-pointer ${
                        sharpen || aspectMode !== 'contain' || brightness !== 100 || contrast !== 100 || saturate !== 100
                          ? 'bg-white text-black font-medium'
                          : 'bg-white/10 hover:bg-white/20 text-zinc-200'
                      }`}
                      title="画面比例与锐化调色"
                      aria-expanded={showVisualMenu}
                    >
                      <Sliders className="w-3 h-3" />
                      <span>画面</span>
                    </button>
                    {showVisualMenu && (
                      <div className="il-player-menu il-picture-controls absolute bottom-9 right-0 w-64 p-3 space-y-3 text-xs z-30">
                        <div className="space-y-1.5">
                          <div className="text-[11px] text-slate-400">画面比例</div>
                          <div className="flex flex-wrap gap-1">
                            {ASPECT_MODES.map((m) => (
                              <button
                                key={m.id}
                                onClick={() => setAspectMode(m.id)}
                                className="px-2 py-1"
                                aria-pressed={aspectMode === m.id}
                              >
                                {m.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center justify-between pt-1 border-t border-white/10">
                          <span className="text-slate-200">轻度锐化增强</span>
                          <button
                            onClick={() => setSharpen((v) => !v)}
                            aria-pressed={sharpen}
                            aria-label="轻度锐化增强"
                            className="px-2.5 py-1"
                          >
                            {sharpen ? '已开启' : '关闭'}
                          </button>
                        </div>

                        <div className="space-y-2 pt-1 border-t border-white/10">
                          <label className="flex items-center justify-between gap-2">
                            <span className="text-slate-400 w-10">亮度</span>
                            <input
                              type="range"
                              aria-label="视频亮度"
                              aria-valuetext={`${brightness}%`}
                              style={{ '--il-position': (brightness - 80) / (130 - 80) }}
                              min={80}
                              max={130}
                              value={brightness}
                              onChange={(e) => setBrightness(Number(e.target.value))}
                              className="il-slider il-slider-video flex-1"
                            />
                            <span className="w-9 text-right font-mono text-slate-300">{brightness}%</span>
                          </label>
                          <label className="flex items-center justify-between gap-2">
                            <span className="text-slate-400 w-10">对比</span>
                            <input
                              type="range"
                              aria-label="视频对比度"
                              aria-valuetext={`${contrast}%`}
                              style={{ '--il-position': (contrast - 85) / (130 - 85) }}
                              min={85}
                              max={130}
                              value={contrast}
                              onChange={(e) => setContrast(Number(e.target.value))}
                              className="il-slider il-slider-video flex-1"
                            />
                            <span className="w-9 text-right font-mono text-slate-300">{contrast}%</span>
                          </label>
                          <label className="flex items-center justify-between gap-2">
                            <span className="text-slate-400 w-10">饱和</span>
                            <input
                              type="range"
                              aria-label="视频饱和度"
                              aria-valuetext={`${saturate}%`}
                              style={{ '--il-position': (saturate - 80) / (140 - 80) }}
                              min={80}
                              max={140}
                              value={saturate}
                              onChange={(e) => setSaturate(Number(e.target.value))}
                              className="il-slider il-slider-video flex-1"
                            />
                            <span className="w-9 text-right font-mono text-slate-300">{saturate}%</span>
                          </label>
                        </div>

                        <div className="flex justify-end pt-1">
                          <button
                            onClick={() => {
                              setAspectMode('contain');
                              setSharpen(false);
                              setBrightness(100);
                              setContrast(100);
                              setSaturate(100);
                            }}
                            className="px-1 py-1"
                          >
                            恢复默认画面
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Speed */}
                  <div className="relative">
                    <button
                      onClick={() => {
                        setShowQualityMenu(false);
                        setShowVisualMenu(false);
                        setShowSpeedMenu((v) => !v);
                      }}
                      aria-label="播放倍速"
                      aria-expanded={showSpeedMenu}
                      className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 text-xs font-medium text-white cursor-pointer"
                    >
                      {speed}x
                    </button>
                    {showSpeedMenu && (
                      <div className="il-player-menu absolute bottom-9 right-0 p-1 flex flex-col min-w-[72px]">
                        {SPEEDS.map((s) => (
                          <button
                            key={s}
                            onClick={() => {
                              setSpeed(s);
                              setShowSpeedMenu(false);
                            }}
                            aria-pressed={speed === s}
                            className="px-2.5 py-1.5 text-xs text-left"
                          >
                            {s}x
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <button
                    onClick={togglePiP}
                    className="text-slate-200 hover:text-white cursor-pointer"
                    title="画中画"
                  >
                    <PictureInPicture2 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={toggleWindowFullscreen}
                    className={`hover:text-white cursor-pointer ${
                      windowFullscreen ? 'text-violet-400' : 'text-slate-200'
                    }`}
                    title={windowFullscreen ? '退出窗口全屏 (W / Esc)' : '窗口全屏 (W)'}
                  >
                    <AppWindow className="w-4 h-4" />
                  </button>
                  <button
                    onClick={toggleFullscreen}
                    className="text-slate-200 hover:text-white cursor-pointer"
                    title="全屏 (F)"
                  >
                    {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
