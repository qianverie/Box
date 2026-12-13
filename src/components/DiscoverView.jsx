import React, { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  Play,
  Pause,
  Plus,
  Check,
  RefreshCw,
  ExternalLink,
  ArrowRight,
  Film,
  Volume2,
  VolumeX,
  Square,
  Loader2,
} from 'lucide-react';
import AnimeCard from './AnimeCard.jsx';

export default function DiscoverView({
  calendar,
  feeds,
  feedsLoading,
  settings,
  sources,
  favorites = [],
  onQuickSearch,
  onOpenDirectItem,
  onRefreshFeeds,
  onAddFavoriteQuick,
  onGoIndex,
  onGoSchedule,
  onGoSources,
  onPlaybackStarted,
}) {
  const [heroIdx, setHeroIdx] = useState(0);
  const [heroHovered, setHeroHovered] = useState(false);

  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewStream, setPreviewStream] = useState(null);
  const [previewError, setPreviewError] = useState('');
  const [heroMuted, setHeroMuted] = useState(true);
  const [heroPaused, setHeroPaused] = useState(false);
  const [justFavKey, setJustFavKey] = useState('');

  const heroVideoRef = useRef(null);
  const heroHlsRef = useRef(null);
  const previewReqRef = useRef(0);

  const animeFeed = feeds?.anime || [];
  const movieFeed = feeds?.movies || [];
  const seriesFeed = feeds?.series || [];

  const heroSlides = useMemo(() => {
    const picks = [];
    if (animeFeed[0]) picks.push({ ...animeFeed[0], tag: '本周热播动漫' });
    if (settings?.enableMovieSources !== false && movieFeed[0]) {
      picks.push({ ...movieFeed[0], tag: '院线热门电影' });
    }
    if (settings?.enableMovieSources !== false && seriesFeed[0]) {
      picks.push({ ...seriesFeed[0], tag: '热播连续剧' });
    }
    if (animeFeed[1] && picks.length < 3) {
      picks.push({ ...animeFeed[1], tag: '精选推荐' });
    }
    return picks;
  }, [animeFeed, movieFeed, seriesFeed, settings?.enableMovieSources]);

  const activeHero = heroSlides[heroIdx % Math.max(1, heroSlides.length)] || null;
  const activeHeroKey = activeHero ? `${activeHero.sourceId}::${activeHero.detailUrl}` : '';
  const isActiveHeroFav =
    Boolean(activeHeroKey) &&
    (justFavKey === activeHeroKey || favorites.some((f) => f.key === activeHeroKey));

  const stopHeroPreview = () => {
    previewReqRef.current += 1;
    if (heroHlsRef.current) {
      heroHlsRef.current.destroy();
      heroHlsRef.current = null;
    }
    const video = heroVideoRef.current;
    if (video) {
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    setPreviewLoading(false);
    setPreviewStream(null);
    setPreviewError('');
    setHeroPaused(false);
    window.animeBox?.anime?.cancelSniff?.().catch(() => {});
  };

  const startHeroPreview = async (item) => {
    if (!item || !window.animeBox?.anime) return;
    onPlaybackStarted?.();
    stopHeroPreview();
    const reqId = previewReqRef.current;
    setPreviewLoading(true);
    setPreviewError('');
    setHeroMuted(true);
    setHeroPaused(false);

    try {
      const detail = await window.animeBox.anime.details(item.sourceId, item);
      if (previewReqRef.current !== reqId) return;

      const roads = detail?.roads || [];
      let chosen = null;
      for (let i = 0; i < Math.min(2, roads.length); i += 1) {
        const ep = roads[i]?.episodes?.[0];
        if (!ep) continue;
        const stream = await window.animeBox.anime.resolveStream(item.sourceId, ep);
        if (previewReqRef.current !== reqId) return;
        if (stream?.ok && stream?.playUrl) {
          chosen = stream;
          break;
        }
      }

      if (chosen) {
        setPreviewStream(chosen);
      } else {
        setPreviewError('该片源暂无法在首页直接试播，请点「立即播放」进影院自动优选');
      }
    } catch (err) {
      if (previewReqRef.current === reqId) {
        setPreviewError(err?.message || '预览加载失败，请点「立即播放」观看');
      }
    } finally {
      if (previewReqRef.current === reqId) {
        setPreviewLoading(false);
      }
    }
  };

  useEffect(() => {
    stopHeroPreview();
  }, [activeHeroKey]);

  useEffect(() => {
    if (heroSlides.length <= 1 || heroHovered || previewLoading || previewStream?.ok) return undefined;
    const timer = setInterval(() => {
      setHeroIdx((idx) => (idx + 1) % heroSlides.length);
    }, 7000);
    return () => clearInterval(timer);
  }, [heroSlides.length, heroHovered, previewLoading, previewStream?.ok]);

  useEffect(() => {
    const video = heroVideoRef.current;
    if (!video || !previewStream?.ok || !previewStream?.playUrl) return undefined;

    if (heroHlsRef.current) {
      heroHlsRef.current.destroy();
      heroHlsRef.current = null;
    }

    const playUrl = previewStream.playUrl;
    const isHls = previewStream.format === 'hls' || /\.m3u8/i.test(playUrl);

    if (isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        capLevelToPlayerSize: false,
      });
      heroHlsRef.current = hls;
      hls.loadSource(playUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, (_, data) => {
        const levels = data?.levels || hls.levels || [];
        if (levels.length > 1) {
          let bestIdx = 0;
          for (let i = 1; i < levels.length; i += 1) {
            if ((levels[i].height || 0) > (levels[bestIdx].height || 0)) bestIdx = i;
          }
          hls.startLevel = bestIdx;
          hls.currentLevel = bestIdx;
        }
        video.muted = heroMuted;
        video.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (data.fatal) {
          stopHeroPreview();
          setPreviewError('预览流加载中断，请点击「立即播放」进影院自动换线');
        }
      });
    } else {
      video.src = playUrl;
      video.muted = heroMuted;
      video.play().catch(() => {});
    }

    return () => {
      if (heroHlsRef.current) {
        heroHlsRef.current.destroy();
        heroHlsRef.current = null;
      }
    };
  }, [previewStream?.playUrl, previewStream?.format]);

  useEffect(() => {
    if (heroVideoRef.current) {
      heroVideoRef.current.muted = heroMuted;
    }
  }, [heroMuted]);

  useEffect(() => {
    return () => {
      previewReqRef.current += 1;
      if (heroHlsRef.current) {
        heroHlsRef.current.destroy();
        heroHlsRef.current = null;
      }
      window.animeBox?.anime?.cancelSniff?.().catch(() => {});
    };
  }, []);

  const wideShowcaseItems = useMemo(() => {
    const list = [];
    if (animeFeed[1]) list.push(animeFeed[1]);
    if (settings?.enableMovieSources !== false && seriesFeed[1]) list.push(seriesFeed[1]);
    if (settings?.enableMovieSources !== false && movieFeed[1]) list.push(movieFeed[1]);
    return list;
  }, [animeFeed, movieFeed, seriesFeed, settings?.enableMovieSources]);

  const days = calendar?.days || [];
  const jsDay = new Date().getDay();
  const bgmTodayId = jsDay === 0 ? 7 : jsDay;
  const todayData = days.find((d) => d.weekday?.id === bgmTodayId) || days[0];
  const enabledSources = sources.filter((s) => s.enabled !== false);

  const renderPosterRow = (title, items, actionLabel, onAction) => {
    if (!items || items.length === 0) return null;
    return (
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold tracking-tight text-white">{title}</h2>
          {actionLabel && (
            <button
              onClick={onAction}
              className="text-xs text-zinc-400 hover:text-white inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              <span>{actionLabel}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <div className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
          {items.slice(0, 6).map((item, idx) => (
            <AnimeCard
              key={`${item.sourceId}-${item.detailUrl}-${idx}`}
              title={item.title}
              subtitle={item.remarks || item.sourceName}
              cover={item.cover}
              badge={item.sourceName}
              onClick={() => onOpenDirectItem(item)}
            />
          ))}
        </div>
      </section>
    );
  };

  return (
    <div className="pb-14">
      {/* Full-Bleed Cinema Hero Showcase */}
      {activeHero ? (
        <section
          onMouseEnter={() => setHeroHovered(true)}
          onMouseLeave={() => setHeroHovered(false)}
          className="relative h-[380px] sm:h-[440px] overflow-hidden border-b border-white/[0.06] flex items-end px-6 sm:px-10 pb-8"
        >
          {previewStream?.ok && previewStream?.playUrl ? (
            <video
              ref={heroVideoRef}
              autoPlay
              loop
              muted={heroMuted}
              playsInline
              onClick={() => {
                const v = heroVideoRef.current;
                if (!v) return;
                if (v.paused) {
                  v.play().catch(() => {});
                  setHeroPaused(false);
                } else {
                  v.pause();
                  setHeroPaused(true);
                }
              }}
              className="absolute inset-0 w-full h-full object-cover cursor-pointer"
            />
          ) : activeHero.cover ? (
            <>
              {/* Subtle Atmospheric Glow */}
              <img
                key={`glow-${activeHero.cover}`}
                src={activeHero.cover}
                alt=""
                referrerPolicy="no-referrer"
                className="absolute inset-0 w-full h-full object-cover scale-110 opacity-30 blur-2xl pointer-events-none"
              />
              {/* Crisp Unblurred Right-Stage Artwork */}
              <img
                key={`stage-${activeHero.cover}`}
                src={activeHero.cover}
                alt={activeHero.title}
                referrerPolicy="no-referrer"
                style={{
                  WebkitMaskImage:
                    'linear-gradient(to left, rgba(0,0,0,0.96) 34%, rgba(0,0,0,0.52) 68%, transparent 100%)',
                  maskImage:
                    'linear-gradient(to left, rgba(0,0,0,0.96) 34%, rgba(0,0,0,0.52) 68%, transparent 100%)',
                }}
                className="absolute right-0 top-0 h-full w-full sm:w-[68%] object-cover object-[center_20%] opacity-85 transition-opacity duration-500 pointer-events-none"
              />
            </>
          ) : (
            <div className="absolute inset-0 bg-gradient-to-br from-indigo-950/60 via-zinc-950 to-black" />
          )}

          {/* Readability Scrims (Keep right side / video crisp) */}
          <div className="absolute inset-0 bg-gradient-to-t from-[#07080c] via-[#07080c]/40 to-transparent pointer-events-none" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#07080c] via-[#07080c]/70 sm:via-[#07080c]/45 to-transparent pointer-events-none" />

          <div className="relative z-10 w-full max-w-7xl mx-auto flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div className="max-w-xl space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-200">
                <span className="px-2.5 py-0.5 rounded-lg bg-white/15 backdrop-blur-md border border-white/15 text-white font-medium">
                  {previewStream?.ok ? '大屏试播中' : activeHero.tag}
                </span>
                <span className="text-zinc-300">{activeHero.remarks || activeHero.sourceName}</span>
                {activeHero.sourceName && (
                  <span className="px-2 py-0.5 rounded-md bg-black/45 border border-white/10 text-[11px] text-zinc-300">
                    {activeHero.sourceName}
                  </span>
                )}
              </div>

              <h1 className="text-2xl sm:text-4xl font-black tracking-tight text-white line-clamp-2 drop-shadow-md">
                {activeHero.title}
              </h1>

              {activeHero.blurb && (
                <p className="text-xs sm:text-sm text-zinc-300/90 leading-relaxed line-clamp-2 drop-shadow">
                  {activeHero.blurb}
                </p>
              )}

              {previewError && (
                <p className="text-xs text-amber-300/95 bg-amber-500/10 border border-amber-400/20 rounded-lg px-2.5 py-1 inline-block">
                  {previewError}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  onClick={() => onOpenDirectItem(activeHero)}
                  className="px-5 py-2.5 rounded-xl bg-white hover:bg-zinc-200 text-black text-xs font-semibold shadow-xl inline-flex items-center gap-2 cursor-pointer active:scale-[0.97] transition-colors"
                >
                  <Play className="w-3.5 h-3.5 fill-black" />
                  立即播放
                </button>

                {previewStream?.ok ? (
                  <>
                    <button
                      onClick={() => {
                        const v = heroVideoRef.current;
                        if (!v) return;
                        if (v.paused) {
                          v.play().catch(() => {});
                          setHeroPaused(false);
                        } else {
                          v.pause();
                          setHeroPaused(true);
                        }
                      }}
                      className="px-3.5 py-2.5 rounded-xl bg-white/12 hover:bg-white/20 backdrop-blur-md border border-white/15 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      {heroPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                      {heroPaused ? '继续预览' : '暂停'}
                    </button>
                    <button
                      onClick={() => setHeroMuted((m) => !m)}
                      className="px-3.5 py-2.5 rounded-xl bg-white/12 hover:bg-white/20 backdrop-blur-md border border-white/15 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      {heroMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                      {heroMuted ? '开启声音' : '静音'}
                    </button>
                    <button
                      onClick={stopHeroPreview}
                      className="px-3.5 py-2.5 rounded-xl bg-black/50 hover:bg-black/75 backdrop-blur-md border border-white/12 text-xs text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      退出试播
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => startHeroPreview(activeHero)}
                    disabled={previewLoading}
                    className="px-4 py-2.5 rounded-xl bg-white/12 hover:bg-white/20 backdrop-blur-md border border-white/15 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer active:scale-[0.97] disabled:opacity-65 transition-colors"
                  >
                    {previewLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Film className="w-3.5 h-3.5" />
                    )}
                    {previewLoading ? '解析预览流...' : '大屏试播'}
                  </button>
                )}

                <button
                  onClick={() => {
                    setJustFavKey(activeHeroKey);
                    onAddFavoriteQuick?.(activeHero);
                  }}
                  className={`px-4 py-2.5 rounded-xl backdrop-blur-md border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer active:scale-[0.97] transition-colors ${
                    isActiveHeroFav
                      ? 'bg-emerald-500/20 border-emerald-400/35 text-emerald-200'
                      : 'bg-white/10 hover:bg-white/16 border-white/12 text-white'
                  }`}
                >
                  {isActiveHeroFav ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                  {isActiveHeroFav ? '已在追番架' : '加入追番架'}
                </button>
              </div>
            </div>

            <div className="flex flex-col items-end gap-3.5 self-start md:self-end">
              {/* Crisp Spotlight Poster Frame (Click to Preview in Hero) */}
              {!previewStream?.ok && activeHero.cover && (
                <button
                  onClick={() => startHeroPreview(activeHero)}
                  disabled={previewLoading}
                  title="点击直接在大屏试播"
                  className="hidden md:block relative w-32 lg:w-36 aspect-[2/3] rounded-2xl overflow-hidden border border-white/20 shadow-2xl bg-[#111218] group cursor-pointer"
                >
                  <img
                    src={activeHero.cover}
                    alt={activeHero.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center gap-1.5">
                    <div className="w-10 h-10 rounded-full bg-white text-black flex items-center justify-center shadow-lg">
                      {previewLoading ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Play className="w-4 h-4 fill-black ml-0.5" />
                      )}
                    </div>
                    <span className="text-[11px] font-semibold text-white">大屏试播</span>
                  </div>
                </button>
              )}

              <div className="flex flex-wrap items-center gap-2">
                {heroSlides.length > 1 && (
                  <div className="flex items-center gap-1 p-1 rounded-xl bg-black/55 backdrop-blur-md border border-white/12">
                    {heroSlides.map((s, idx) => (
                      <button
                        key={`${s.detailUrl}-${idx}`}
                        onClick={() => {
                          stopHeroPreview();
                          setHeroIdx(idx);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[11px] transition-colors cursor-pointer ${
                          idx === heroIdx % heroSlides.length
                            ? 'bg-white/18 text-white font-medium'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        0{idx + 1} · {s.title.slice(0, 6)}
                      </button>
                    ))}
                  </div>
                )}

                <button
                  onClick={() => {
                    stopHeroPreview();
                    onRefreshFeeds();
                  }}
                  disabled={feedsLoading}
                  className="h-8 px-3 rounded-xl bg-black/55 hover:bg-black/75 backdrop-blur-md border border-white/12 text-xs text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${feedsLoading ? 'animate-spin' : ''}`} />
                  <span>换一批</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      ) : (
        <section className="h-64 border-b border-white/[0.06] flex items-center justify-center text-xs text-zinc-400">
          {feedsLoading ? '正在同步流媒体精选推荐...' : '欢迎使用追番盒，点击上方搜索或片库开始浏览'}
        </section>
      )}

      {/* Main Content Rows */}
      <div className="max-w-7xl mx-auto px-6 sm:px-10 pt-8 space-y-10">
        {/* 16:9 Widescreen Theater Row */}
        {wideShowcaseItems.length > 0 && (
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold tracking-tight text-white">热播剧场 · 横屏精选</h2>
              <button
                onClick={onGoIndex}
                className="text-xs text-zinc-400 hover:text-white inline-flex items-center gap-1 transition-colors cursor-pointer"
              >
                <span>进入片库索引筛选</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="anim-stagger grid grid-cols-1 md:grid-cols-3 gap-4">
              {wideShowcaseItems.map((item, idx) => (
                <AnimeCard
                  key={`wide-${item.sourceId}-${item.detailUrl}-${idx}`}
                  variant="wide"
                  title={item.title}
                  subtitle={item.remarks || item.sourceName}
                  cover={item.cover}
                  badge={item.sourceName}
                  onClick={() => onOpenDirectItem(item)}
                />
              ))}
            </div>
          </section>
        )}

        {/* Portrait Showcase Rows */}
        {renderPosterRow('热播动漫精选', animeFeed, '按类型/年份筛选', onGoIndex)}

        {settings?.enableMovieSources !== false &&
          renderPosterRow('热门电影推荐', movieFeed, '浏览全部电影', onGoIndex)}

        {settings?.enableMovieSources !== false &&
          renderPosterRow('热播电视剧集', seriesFeed, '浏览全部剧集', onGoIndex)}

        {/* Today's Broadcast */}
        {todayData?.items?.length > 0 && (
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold tracking-tight text-white">
                今日放送 · {todayData?.weekday?.cn || '每日新番'}
              </h2>
              <button
                onClick={onGoSchedule}
                className="text-xs text-zinc-400 hover:text-white inline-flex items-center gap-1 cursor-pointer"
              >
                <span>查看完整一周时间表</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
              {todayData.items.slice(0, 6).map((item) => (
                <AnimeCard
                  key={item.id}
                  title={item.nameCn}
                  subtitle={item.name !== item.nameCn ? item.name : item.airDate}
                  cover={item.cover}
                  score={item.score ? item.score.toFixed(1) : null}
                  onClick={() => onQuickSearch(item.nameCn)}
                />
              ))}
            </div>
          </section>
        )}

        {/* Subtle Quick Site Access */}
        <section className="space-y-3 pt-4 border-t border-white/[0.06]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-400">
              已挂载 {enabledSources.length} 个片源（点击可在内置去广告窗口打开原站）
            </span>
            <button
              onClick={onGoSources}
              className="text-xs text-zinc-400 hover:text-white transition-colors cursor-pointer"
            >
              片源管理 →
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {enabledSources.slice(0, 6).map((src) => (
              <div
                key={src.id}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-white/[0.02] border border-white/[0.06] hover:border-white/15 transition-colors"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-zinc-200 truncate">
                      {src.title || src.name}
                    </span>
                    {src.tag && (
                      <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] text-zinc-400 shrink-0">
                        {src.tag}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-zinc-500 truncate mt-0.5">{src.baseURL}</div>
                </div>
                <button
                  onClick={() =>
                    window.animeBox?.browser.openSiteWindow(
                      src.releasePage || src.baseURL,
                      src.title || src.name
                    )
                  }
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] shrink-0 cursor-pointer"
                  title="在内置去广告窗口打开"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
