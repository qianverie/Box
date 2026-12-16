import Jacket from './Jacket.jsx';
import { usePageState } from '../core/ViewFrame.jsx';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Plus,
  Check,
  RefreshCw,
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
  onRetryFeeds,
  onAddFavoriteQuick,
  onPlaybackStarted,
}) {
  const [heroIdx, setHeroIdx] = usePageState('hero', 0);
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

    let disposed = false;
    function attach(Hls) {
      if (disposed) return;
      if (Hls?.isSupported()) {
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
    }
    if (isHls) {
      import('hls.js').then(module => attach(module.default)).catch(() => {
        if (disposed) return;
        stopHeroPreview();
        setPreviewError('预览播放器载入失败，请重试');
      });
    } else attach();

    return () => {
      disposed = true;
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

  const renderPosterRow = (title, items) => {
    if (!items || items.length === 0) return null;
    return (
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold tracking-tight text-white">{title}</h2>
        </div>
        <div className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
          {items.slice(0, 6).map((item, idx) => (
            <AnimeCard
              key={`${item.sourceId}-${item.detailUrl}-${idx}`}
              viewKey={JSON.stringify([item.sourceId,item.detailUrl])}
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
    <div className="il-cinema pb-14">
      {activeHero ? (
        <section onMouseEnter={() => setHeroHovered(true)} onMouseLeave={() => setHeroHovered(false)}
          className={'il-cinema-hero' + (previewStream?.ok ? ' is-preview' : '')}>
          {previewStream?.ok && previewStream.playUrl && (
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
          )}
          <div className="il-film-copy">
            <div className="il-film-titles">
              <div className="il-byline">
                <b>{previewStream?.ok ? '正在试播' : activeHero.tag}</b>
                <span>{[...new Set([activeHero.remarks, activeHero.sourceName].filter(Boolean))].join(' · ')}</span>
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

              <div className="il-actions">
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

            <div className="il-film-switch">
              {heroSlides.length > 1 && heroSlides.map((slide, i) =>
                <button key={i} aria-current={activeHero === slide ? 'true' : undefined}
                  title={slide.title} onClick={() => { stopHeroPreview(); setHeroIdx(i); }}>
                  <span>{slide.title}</span>
                </button>)}
              <button title="换一批" aria-label="换一批" disabled={feedsLoading}
                onClick={() => { stopHeroPreview(); onRefreshFeeds(); }}>
                <RefreshCw className={feedsLoading ? 'animate-spin' : ''} size={16}/>
              </button>
            </div>
          </div>
          {!previewStream?.ok && <div className="il-film-art">
            {heroSlides.map((slide,i) => {
              const active = slide === activeHero;
              return <button key={slide.detailUrl + ':' + i} data-feature={active || undefined}
                title={active ? '点击直接在大屏试播' : slide.title}
                aria-label={(active ? '试播 ' : '切换到 ') + slide.title}
                disabled={active && previewLoading}
                onClick={() => { if (active) startHeroPreview(activeHero); else { stopHeroPreview(); setHeroIdx(i); } }}>
                <Jacket item={slide}/>
                {active && <span className="il-film-play">{previewLoading ? <Loader2 className="animate-spin"/> : <Play/>}</span>}
              </button>;
            })}
          </div>}
        </section>
      ) : (
        <section className="il-empty" role="status">
          {feedsLoading ? '加载中…' : <>暂未获取到推荐<button onClick={onRetryFeeds}><RefreshCw size={15}/>重试</button></>}
        </section>
      )}

      {/* Main Content Rows */}
      <div className="max-w-7xl mx-auto px-6 sm:px-10 pt-8 space-y-10">
        {/* 16:9 Widescreen Theater Row */}
        {wideShowcaseItems.length > 0 && (
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold tracking-tight text-white">热播剧场</h2>
            </div>
            <div className="anim-stagger grid grid-cols-1 md:grid-cols-3 gap-4">
              {wideShowcaseItems.map((item, idx) => (
                <AnimeCard
                  key={`wide-${item.sourceId}-${item.detailUrl}-${idx}`}
                  viewKey={JSON.stringify(['wide',item.sourceId,item.detailUrl])}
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
        {renderPosterRow('热播动漫', animeFeed)}

        {settings?.enableMovieSources !== false &&
          renderPosterRow('热门电影', movieFeed)}

        {settings?.enableMovieSources !== false &&
          renderPosterRow('热播剧集', seriesFeed)}

        {/* Today's Broadcast */}
        {todayData?.items?.length > 0 && (
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold tracking-tight text-white">
                今日放送 · {todayData?.weekday?.cn || '每日新番'}
              </h2>
            </div>
            <div className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
              {todayData.items.slice(0, 6).map((item) => (
                <AnimeCard
                  key={item.id}
                  viewKey={item.id}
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
      </div>
    </div>
  );
}
