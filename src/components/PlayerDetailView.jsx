import { useHandoff } from '../core/useWorkspace';
import SecondsField from './SecondsField';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  Download,
  ArrowUpDown,
  Search,
  Timer,
  Check,
} from 'lucide-react';
import VideoPlayer from './VideoPlayer.jsx';
import CrossMediaBar from './CrossMediaBar.jsx';
import { uniqueVideoSources, videoWorkKey, videoWorkMetadata } from '../../electron/services/videoGrouping.mjs';
import { findEpisode } from '../../electron/services/videoEpisodes.mjs';

const selectEpisodeNotice = '无法唯一确认原集数，已暂停续播，请手动选集';

function requestFromContext(ctx) {
  if (!ctx || (ctx.episodeIndex == null && !ctx.episodeName && !ctx.currentTime)) return null;
  return { episodeIndex: ctx.episodeIndex ?? 0, episodeName: ctx.episodeName || '' };
}

export default function PlayerDetailView({
  animeItem,
  initialPlayContext,
  favorites,
  settings,
  onBack,
  onToggleFavorite,
  onSaveHistory,
  onSwitchAnimeSource,
  onJumpCrossMedia,
  onPlaybackStarted,
}) {
  const [loadingDetail, setLoadingDetail] = useState(true);
  const [detail, setDetail] = useState(null);
  const [detailError, setDetailError] = useState(false);

  const [selection, setSelection] = useState({ roadIndex: 0, episodeIndex: -1 });
  const { roadIndex, episodeIndex } = selection;
  const transferred = useHandoff(() => {
    const video = document.querySelector('[data-cinema] video');
    const loaded = video && video.readyState >= 1;
    return {
      detail, stream:streamInfo?.ok ? streamInfo : null,
      context:currentEpisode ? {
        manualPick:true, trackingKey, roadIndex, roadName:currentRoad.name, episodeIndex,
        episodeName:currentEpisode.name, episodeUrl:currentEpisode.url,
        currentTime:loaded ? video.currentTime : lastPosition.current,
        paused:loaded ? video.paused : initialPlayContext?.paused,
        volume:video?.volume, muted:video?.muted, speed:video?.playbackRate,
      } : { ...switchContext(), roadIndex },
    };
  });
  const initialStream = useRef(transferred?.stream);
  // Keep the requested identity while a road is missing or ambiguous so a
  // subsequent switch can still find it, without playing the old stream.
  const requested = useRef(requestFromContext(initialPlayContext));
  const [resumeTime, setResumeTime] = useState(0);

  const [sniffing, setSniffing] = useState(false);
  const [streamInfo, setStreamInfo] = useState(null);

  const autoEnabled = settings?.autoSelectBestSource !== false;
  const work = useMemo(() => videoWorkKey(animeItem), [animeItem]);
  const isCurrent = item => item.sourceId === animeItem.sourceId && item.detailUrl === animeItem.detailUrl;
  const sameWork = item => item?.detailUrl && work && videoWorkKey(item) === work
    && (item.sourceId !== animeItem.sourceId || isCurrent(item));
  const [availableSources, setAvailableSources] = useState(() => {
    const matches = uniqueVideoSources((animeItem.matchedSources || []).filter(sameWork));
    return matches.some(isCurrent) ? matches : [animeItem, ...matches];
  });
  const [retry, setRetry] = useState(0);
  const [progressNotice, setProgressNotice] = useState('');

  const [reverseOrder, setReverseOrder] = useState(false);
  const [epFilter, setEpFilter] = useState('');
  const [animePref, setAnimePref] = useState(null);
  const [prefOpen, setPrefOpen] = useState(false);
  const [dlFeedback, setDlFeedback] = useState('');

  const discoveryRef = useRef(!!initialPlayContext?.discovered);
  const triedRoadsRef = useRef(new Set());
  const failedSourceIdsRef = useRef(new Set(initialPlayContext?.failedSourceIds || []));
  const fallbackHopsRef = useRef(initialPlayContext?.fallbackHops || 0);
  const lastPosition = useRef(initialPlayContext?.currentTime || 0);
  const resolveId = useRef(0);
  const acknowledging = useRef(new Set());

  const animeKey = `${animeItem.sourceId}::${animeItem.detailUrl}`;
  const trackingKey = initialPlayContext?.trackingKey || animeKey;
  const favEntry = useMemo(
    () => favorites.find(f => f.key === trackingKey) || favorites.find(f => f.key === animeKey),
    [favorites, animeKey, trackingKey]
  );

  useEffect(() => {
    setEpFilter('');
    setReverseOrder(false);
    setPrefOpen(false);
    triedRoadsRef.current = new Set();
    window.animeBox?.animePrefs
      .get(trackingKey)
      .then((pref) => setAnimePref(pref || null))
      .catch(() => setAnimePref(null));
  }, [trackingKey]);

  const switchContext = () => ({
    manualPick: true, trackingKey, ...requested.current, currentTime: lastPosition.current,
  });

  const selectPlayback = (list, road, index, time) => {
    resolveId.current += 1;
    setStreamInfo(null);
    setSniffing(false);
    setSelection({ roadIndex: road, episodeIndex: index });
    const target = list[road]?.episodes?.[index];
    if (!target) {
      setResumeTime(0);
      return;
    }
    // An explicit pick on a duplicate label is valid only on this road.
    const unique = findEpisode(list[road].episodes, target.name) === index;
    requested.current = { episodeIndex: index, episodeName: unique ? target.name : '' };
    lastPosition.current = Number.isFinite(time) && time > 0 ? time : 0;
    setResumeTime(lastPosition.current);
  };

  const applyDetailPayload = (res, ctx) => {
    setDetail(res);
    setDetailError(false);
    const roads = res.roads;
    const byName = ctx?.roadName ? roads.findIndex(r => r.name === ctx.roadName) : -1;
    const preferred = byName >= 0 ? byName : roads[ctx?.roadIndex] ? ctx.roadIndex : 0;
    const request = requestFromContext(ctx);
    const indices = roads.map(road => request
      ? findEpisode(road.episodes, request.episodeName)
      : road.episodes?.length ? 0 : -1);
    const other = indices.findIndex(index => index >= 0);
    const road = indices[preferred] >= 0 || other < 0 ? preferred : other;
    selectPlayback(roads, road, indices[road], ctx?.currentTime);
  };

  const pickBest = (discover = false) => window.animeBox.anime.pickBestSource({
    animeItem, matchedSources: availableSources, episodeIndex: 0, ...requested.current,
    excludeSourceIds: [...failedSourceIdsRef.current], discover,
  });

  const switchTo = (item, options = {}) => {
    onSwitchAnimeSource({
      ...item,
      cover: item.cover || detail?.cover || animeItem.cover || options.preloadedDetail?.cover || '',
      matchedSources: options.matches || availableSources,
      preloadedDetail: options.preloadedDetail,
    }, {
      ...switchContext(), roadIndex: options.roadIndex,
      failedSourceIds: [...failedSourceIdsRef.current],
      fallbackHops: fallbackHopsRef.current, discovered: discoveryRef.current,
    });
  };

  const applyBest = picked => {
    for (const id of picked?.failedSourceIds || []) failedSourceIdsRef.current.add(id);
    if (!picked?.best) return false;
    const { sourceItem, detail: bestDetail, roadIndex: bestRoad } = picked.best;
    if (!sameWork(sourceItem) || failedSourceIdsRef.current.has(sourceItem.sourceId)) return false;
    const episodes = bestDetail?.roads?.[bestRoad]?.episodes;
    if (bestDetail?.blocked || !episodes?.length ||
        (requested.current && findEpisode(episodes, requested.current.episodeName) < 0)) return false;
    const matches = uniqueVideoSources([...availableSources, ...(picked.allSources || []), sourceItem].filter(sameWork));
    if (!matches.some(item => item.sourceId === sourceItem.sourceId)) return false;
    if (isCurrent(sourceItem)) {
      setAvailableSources(matches);
      applyDetailPayload(bestDetail, { ...switchContext(), roadIndex: bestRoad });
    } else {
      switchTo(sourceItem, { preloadedDetail: bestDetail, roadIndex: bestRoad, matches });
    }
    return true;
  };

  // A failed request may try the same work elsewhere. Never turn an ambiguous
  // episode label into a numeric index on another catalogue.
  const recover = async (id, preserveDirectory = false) => {
    if (!autoEnabled || fallbackHopsRef.current >= 4 || (requested.current && !requested.current.episodeName)) return false;
    failedSourceIdsRef.current.add(animeItem.sourceId);
    fallbackHopsRef.current += 1;
    const next = availableSources.find(item => !failedSourceIdsRef.current.has(item.sourceId));
    if (next && !preserveDirectory) {
      switchTo(next);
      return true;
    }
    if (!next && discoveryRef.current) return false;
    if (!next) discoveryRef.current = true;
    try {
      // Search a bounded set of fresh candidates only after known ones failed.
      const picked = await pickBest(!next);
      return id === resolveId.current && applyBest(picked);
    } catch {
      return false;
    }
  };

  useEffect(() => {
    const id = ++resolveId.current;
    let disposed = false;
    setLoadingDetail(true);
    setDetailError(false);
    setDetail(null);
    setStreamInfo(null);
    const load = async () => {
      let res = !retry && (transferred?.detail || animeItem.preloadedDetail);
      if (!res && !retry && autoEnabled && availableSources.length > 1 &&
          !initialPlayContext?.manualPick && !initialPlayContext?.roadName &&
          (!requested.current || requested.current.episodeName)) {
        const picked = await pickBest().catch(() => null);
        if (id !== resolveId.current || applyBest(picked)) return;
        res = picked?.initialDetail;
      }
      if (!res && !failedSourceIdsRef.current.has(animeItem.sourceId)) {
        res = await window.animeBox.anime.details(animeItem.sourceId, animeItem).catch(() => null);
      }
      if (id !== resolveId.current) return;
      if (!res || res.blocked || !res.roads?.some(road => road.episodes?.length)) {
        const recovered = await recover(id);
        if (!recovered && id === resolveId.current) setDetailError(true);
        return;
      }
      const wanted = requested.current?.episodeName;
      if (wanted && !res.roads.some(road => findEpisode(road.episodes, wanted) >= 0)) {
        // Keep this directory available for a manual selection if no other
        // catalogue can confirm the episode.
        if (await recover(id, true) || id !== resolveId.current) return;
      }
      applyDetailPayload(res, initialPlayContext);
    };
    load().catch(() => {
      if (id === resolveId.current) setDetailError(true);
    }).finally(() => {
      if (!disposed) setLoadingDetail(false);
    });
    return () => {
      disposed = true;
      resolveId.current += 1;
      window.animeBox.anime.cancelSniff().catch(() => {});
    };
  }, [animeItem.sourceId, animeItem.detailUrl, retry]);

  const roads = detail?.roads || [];
  const currentRoad = roads[roadIndex] || null;
  const currentEpisodes = currentRoad?.episodes || [];
  const currentEpisode = currentEpisodes[episodeIndex] || null;

  const displayedEpisodes = useMemo(() => {
    const indexed = currentEpisodes.map((ep, idx) => ({ ep, idx }));
    const q = epFilter.trim().toLowerCase();
    const filtered = q
      ? indexed.filter(({ ep }) => (ep.name || '').toLowerCase().includes(q))
      : indexed;
    return reverseOrder ? [...filtered].reverse() : filtered;
  }, [currentEpisodes, epFilter, reverseOrder]);

  const handlePlaybackFailure = async () => {
    const id = ++resolveId.current;
    setStreamInfo(null);
    if (autoEnabled && fallbackHopsRef.current < 4 && requested.current?.episodeName) {
      for (let i = 0; i < roads.length; i += 1) {
        if (i === roadIndex || triedRoadsRef.current.has(i)) continue;
        const index = findEpisode(roads[i].episodes, requested.current.episodeName);
        if (index >= 0) {
          fallbackHopsRef.current += 1;
          selectPlayback(roads, i, index, lastPosition.current);
          return;
        }
      }
      setSniffing(true);
      if (await recover(id) || id !== resolveId.current) return;
    }
    setSniffing(false);
    setStreamInfo({ ok: false });
  };

  const startResolveStream = async ep => {
    if (!ep) return;
    const id = ++resolveId.current;
    onPlaybackStarted?.();
    triedRoadsRef.current.add(roadIndex);
    setSniffing(true);
    setStreamInfo(null);
    const res = await window.animeBox.anime.resolveStream(animeItem.sourceId, ep).catch(() => null);
    if (id !== resolveId.current) return;
    if (!res?.ok || !res.playUrl) return handlePlaybackFailure();
    setStreamInfo(res);
    setSniffing(false);
  };

  useEffect(() => {
    if (currentEpisode) {
      if (initialStream.current && currentEpisode.url === initialPlayContext?.episodeUrl) {
        triedRoadsRef.current.add(roadIndex);
        setStreamInfo(initialStream.current);
        initialStream.current = null;
      } else startResolveStream(currentEpisode);
    }
  }, [currentEpisode, selection]);

  const resetFallback = () => {
    fallbackHopsRef.current = 0;
    triedRoadsRef.current.clear();
    failedSourceIdsRef.current.clear();
    discoveryRef.current = false;
    setProgressNotice('');
  };

  const handleSelectRoad = (idx) => {
    if (idx === roadIndex) return;
    resetFallback();
    setEpFilter('');
    const index = findEpisode(roads[idx].episodes, requested.current?.episodeName);
    selectPlayback(roads, idx, index, lastPosition.current);
  };

  const handleSelectEpisode = (idx) => {
    if (idx === episodeIndex) return;
    resetFallback();
    selectPlayback(roads, roadIndex, idx, 0);
  };

  const handleNextEpisode = () => {
    if (currentEpisode && episodeIndex + 1 < currentEpisodes.length) handleSelectEpisode(episodeIndex + 1);
  };

  const handleProgress = async (currentTime, duration) => {
    if (!currentEpisode || !streamInfo?.ok || !Number.isFinite(currentTime) || currentTime <= 0) return;
    lastPosition.current = currentTime;
    const record = {
      key: animeKey,
      ...(trackingKey !== animeKey ? { trackingKey } : {}),
      title: detail?.title || animeItem.title,
      cover: detail?.cover || animeItem.cover || '',
      sourceId: animeItem.sourceId,
      sourceName: animeItem.sourceName,
      category: animeItem.category || 'anime',
      ...videoWorkMetadata(animeItem),
      detailUrl: animeItem.detailUrl,
      roadName: currentRoad?.name || '默认线路',
      episodeIndex,
      episodeName: currentEpisode.name,
      episodeUrl: currentEpisode.url,
      currentTime,
      duration: Number.isFinite(duration) ? duration : 0,
    };
    try {
      if (await onSaveHistory(record) === false) return;
      if (episodeIndex !== currentEpisodes.length - 1) return;
      for (const fav of favorites) {
        if (!fav.hasNewEpisode || (fav.key !== animeKey && fav.key !== trackingKey)) continue;
        if (acknowledging.current.has(fav.key)) continue;
        // An alternate source can include trailers. Match the actual notified
        // episode and keep the original favorite's catalogue and source intact.
        if (fav.key === animeKey && currentEpisodes.length < (fav.totalEpisodes || 0)) continue;
        const notified = fav.latestEpisode || (fav.key === animeKey ? currentEpisode.name : '');
        if (findEpisode(currentEpisodes, notified) !== episodeIndex) continue;
        acknowledging.current.add(fav.key);
        try {
          await onToggleFavorite({
            key: fav.key, hasNewEpisode: false,
            watchedEpisode: {
              historyKey: animeKey, episodeName: currentEpisode.name,
              updatedAt: fav.updatedAt, latestEpisode: fav.latestEpisode, totalEpisodes: fav.totalEpisodes,
            },
          }, true);
        } finally {
          acknowledging.current.delete(fav.key);
        }
      }
    } catch {
      setProgressNotice('播放进度未能保存，将在继续播放时重试');
    }
  };

  const handleRetry = () => {
    resetFallback();
    if (!currentEpisode) {
      setRetry(value => value + 1);
      return;
    }
    setResumeTime(lastPosition.current);
    startResolveStream(currentEpisode);
  };

  // The optional manual control combines the current directory's playback
  // options and the other known matches, without exposing provider names.
  const choices = availableSources.flatMap(item => isCurrent(item) && roads.length
    ? roads.map((_, index) => ({ item, index }))
    : [{ item, index: 0 }]);
  const showChoices = choices.length > 1 && !loadingDetail &&
    (!autoEnabled || !currentEpisode || streamInfo?.ok === false);
  const handleChoose = value => {
    const choice = choices[value];
    if (isCurrent(choice.item)) {
      handleSelectRoad(choice.index);
    } else {
      resetFallback();
      resolveId.current += 1;
      switchTo(choice.item);
    }
  };

  const handleSaveAnimePref = async (patch) => {
    const next = await window.animeBox.animePrefs.set(trackingKey, patch);
    setAnimePref(next);
  };

  const handleDownloadEpisode = async () => {
    if (!currentEpisode) return;
    await window.animeBox.downloads.start({
      animeTitle: detail?.title || animeItem.title,
      episode: currentEpisode,
      sourceId: animeItem.sourceId,
      streamInfo,
    });
    setDlFeedback(`已加入下载：${currentEpisode.name}`);
    setTimeout(() => setDlFeedback(''), 2500);
  };

  return (
    <div data-cinema className="pb-14">
      {/* Top Cinema Action Bar */}
      <div className="max-w-7xl mx-auto px-6 sm:px-10 pt-5 pb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <button
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.11] border border-white/[0.08] text-zinc-200 transition-colors cursor-pointer active:scale-[0.97]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            返回
          </button>
          <span className="text-sm font-semibold text-zinc-100 truncate max-w-xs sm:max-w-md">
            {detail?.title || animeItem.title}
            {currentEpisode ? ` · ${currentEpisode.name}` : ''}
          </span>
          {progressNotice && (
            <span className="px-2.5 py-0.5 rounded-lg bg-emerald-500/10 border border-emerald-400/20 text-[11px] text-emerald-300">
              {progressNotice}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {currentEpisode && (
            <button
              onClick={handleDownloadEpisode}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.11] border border-white/[0.08] text-zinc-200 cursor-pointer active:scale-[0.97]"
              title="离线缓存当前剧集到本地"
            >
              {dlFeedback ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Download className="w-3.5 h-3.5 text-sky-400" />
              )}
              {dlFeedback || '缓存本集'}
            </button>
          )}

          <button
            onClick={() => setPrefOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border cursor-pointer active:scale-[0.97] ${
              animePref?.skipIntroSec || animePref?.skipOutroSec
                ? 'bg-white/14 border-white/25 text-white'
                : 'bg-white/[0.05] hover:bg-white/[0.11] border-white/[0.08] text-zinc-200'
            }`}
            title="仅对当前这部作品单独记忆跳过片头/片尾与默认倍速"
          >
            <Timer className="w-3.5 h-3.5 text-zinc-300" />
            片头/片尾
          </button>

          <button
            onClick={() =>
              onToggleFavorite(favEntry || {
                key: animeKey,
                title: detail?.title || animeItem.title,
                cover: detail?.cover || animeItem.cover || '',
                sourceId: animeItem.sourceId,
                sourceName: animeItem.sourceName,
                category: animeItem.category || 'anime',
                ...videoWorkMetadata(animeItem),
                detailUrl: animeItem.detailUrl,
                latestEpisode: currentEpisodes[currentEpisodes.length - 1]?.name || '',
                totalEpisodes: currentEpisodes.length,
                hasNewEpisode: false,
              })
            }
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border font-medium transition-all cursor-pointer active:scale-[0.97] ${
              favEntry
                ? 'bg-white/14 border-white/25 text-white'
                : 'bg-white hover:bg-zinc-200 border-white text-black'
            }`}
          >
            {favEntry ? <BookmarkCheck className="w-3.5 h-3.5" /> : <Bookmark className="w-3.5 h-3.5" />}
            {favEntry ? '已追番' : '追番'}
          </button>

          {favEntry && (
            <select
              aria-label="追番状态"
              value={favEntry.status || 'watching'}
              onChange={(e) =>
                onToggleFavorite({ ...favEntry, status: e.target.value }, true)
              }
              className="h-8 px-2.5 rounded-xl bg-white/[0.05] border border-white/[0.1] text-xs text-zinc-200 focus:outline-none cursor-pointer"
            >
              <option value="watching" className="bg-zinc-900">在看</option>
              <option value="wish" className="bg-zinc-900">想看</option>
              <option value="completed" className="bg-zinc-900">已看完</option>
            </select>
          )}
        </div>
      </div>

      {/* Per-Anime Skip Intro/Outro Drawer */}
      {prefOpen && (
        <div className="max-w-7xl mx-auto px-6 sm:px-10 pb-4">
          <div className="rounded-2xl border border-white/[0.1] bg-white/[0.03] p-4 flex flex-wrap items-center justify-between gap-4 text-xs">
            <div className="space-y-0.5">
              <div className="font-semibold text-white">
                专属播放记忆（仅对《{detail?.title || animeItem.title}》生效）
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {[['skipIntroSec','跳过片头'],['skipOutroSec','跳过片尾']].map(([key,label]) => (
                <div key={key} className="flex items-center gap-1.5">
                  <span className="text-zinc-300">{label}（秒）</span>
                  <SecondsField label={label} value={animePref?.[key] ?? settings?.[key] ?? 0}
                    onChange={value => handleSaveAnimePref({ [key]:value })}/>
                </div>
              ))}
              <label className="flex items-center gap-1.5">
                <span className="text-zinc-300">默认倍速</span>
                <select
                  value={animePref?.preferredSpeed ?? settings?.defaultSpeed ?? 1.0}
                  onChange={(e) => handleSaveAnimePref({ preferredSpeed: Number(e.target.value) })}
                  className="h-8 px-2 rounded-lg bg-black border border-white/15 text-white"
                >
                  {[0.75, 1.0, 1.25, 1.5, 2.0].map((s) => (
                    <option key={s} value={s} className="bg-zinc-900">
                      {s}x
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        </div>
      )}

      {/* Full-Width Cinema Stage */}
      <div data-stage className="max-w-7xl mx-auto px-6 sm:px-10">
        <VideoPlayer
          transfer={transferred?.context}
          streamInfo={detailError ? { ok: false } : streamInfo}
          sniffing={sniffing || loadingDetail}
          episode={currentEpisode}
          resumeTime={resumeTime}
          selectionNotice={!currentEpisode && episodeIndex < 0 && roads.length ? selectEpisodeNotice : ''}
          settings={settings}
          effectiveSpeed={animePref?.preferredSpeed}
          effectiveSkipIntro={animePref?.skipIntroSec}
          effectiveSkipOutro={animePref?.skipOutroSec}
          hasNext={episodeIndex >= 0 && episodeIndex + 1 < currentEpisodes.length}
          onNextEpisode={handleNextEpisode}
          onPosition={time => { lastPosition.current = time; }}
          onProgress={handleProgress}
          onRetrySniff={handleRetry}
          onCancelSniff={loadingDetail ? undefined : () => {
            resolveId.current += 1;
            window.animeBox.anime.cancelSniff().catch(() => {});
            setSniffing(false);
            setStreamInfo({ ok: false, cancelled: true });
          }}
          onPlaybackError={handlePlaybackFailure}
        />
      </div>

      {/* Below-Video Cinema Control Deck */}
      <div className="max-w-7xl mx-auto px-6 sm:px-10 pt-6 space-y-5">
        {(roads.length > 0 || showChoices) && (
          <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                {currentEpisodes.length > 0 && <h2 className="text-sm font-medium text-white">选集</h2>}
                {showChoices && (
                  <select
                    aria-label="播放方式"
                    value={choices.findIndex(choice => isCurrent(choice.item) && choice.index === roadIndex)}
                    onChange={event => handleChoose(Number(event.target.value))}
                    className="h-8 px-2 rounded-lg bg-black border border-white/[0.1] text-zinc-200 cursor-pointer"
                  >
                    {choices.map((choice, idx) => (
                      <option key={idx} value={idx}>播放方式 {idx + 1}</option>
                    ))}
                  </select>
                )}
              </div>

              <div className="flex items-center gap-2">
                {currentEpisodes.length > 12 && (
                  <div className="relative">
                    <Search className="w-3 h-3 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={epFilter}
                      onChange={(e) => setEpFilter(e.target.value)}
                      placeholder="定位集数"
                      className="w-28 h-7 pl-7 pr-2 rounded-lg bg-white/[0.04] border border-white/[0.08] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/25"
                    />
                  </div>
                )}
                {currentEpisodes.length > 1 && <button
                  onClick={() => setReverseOrder((v) => !v)}
                  className={`h-7 px-2.5 rounded-lg border text-xs inline-flex items-center gap-1 cursor-pointer active:scale-[0.97] ${
                    reverseOrder
                      ? 'bg-white/14 border-white/25 text-white'
                      : 'bg-white/[0.04] border-white/[0.08] text-zinc-300 hover:bg-white/[0.08]'
                  }`}
                >
                  <ArrowUpDown className="w-3 h-3" />
                  {reverseOrder ? '倒序' : '正序'}
                </button>}
              </div>
            </div>

            {currentEpisodes.length > 0 && <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-9 gap-2 max-h-60 overflow-y-auto pr-1">
              {displayedEpisodes.map(({ ep, idx }) => {
                const active = idx === episodeIndex;
                return (
                  <button
                    key={`${ep.url}-${idx}`}
                    onClick={() => handleSelectEpisode(idx)}
                    className={`py-2 px-3 rounded-xl text-xs font-medium truncate border transition-all cursor-pointer active:scale-[0.97] ${
                      active
                        ? 'bg-white text-black border-white font-semibold shadow-lg'
                        : 'bg-white/[0.03] hover:bg-white/[0.09] border-white/[0.07] text-zinc-300'
                    }`}
                    title={ep.name}
                  >
                    {ep.name}
                  </button>
                );
              })}
            </div>}
          </div>
        )}

        {/* Info Footer */}
        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-5 flex gap-4 items-center">
          {(detail?.cover || animeItem.cover) && (
            <img
              src={detail?.cover || animeItem.cover}
              alt={animeItem.title}
              referrerPolicy="no-referrer"
              className="w-16 h-24 object-cover rounded-xl shrink-0 border border-white/10 hidden sm:block"
            />
          )}
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-white">{detail?.title || animeItem.title}</h2>
              {currentEpisode && streamInfo?.ok && (
                <span className="text-xs text-zinc-400">正在播放：{currentEpisode.name}</span>
              )}
            </div>
            {detail?.blurb && (
              <p className="text-xs text-zinc-400 leading-relaxed line-clamp-2">{detail.blurb}</p>
            )}
          </div>
        </div>

        <CrossMediaBar
          title={detail?.title || animeItem.title}
          currentDomain="video"
          onJump={onJumpCrossMedia}
        />
      </div>
    </div>
  );
}
