import { useHandoff } from '../core/useWorkspace';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  ExternalLink,
  Loader2,
  RefreshCw,
  Shuffle,
  AlertTriangle,
  Layers,
  Download,
  ArrowUpDown,
  Search,
  Timer,
  Check,
  Zap,
} from 'lucide-react';
import VideoPlayer from './VideoPlayer.jsx';
import CrossMediaBar from './CrossMediaBar.jsx';
import { buildAnimeGroupInfo } from '../utils/animeGrouping.js';
import { findEpisode } from '../../electron/services/videoEpisodes.mjs';

const selectEpisodeNotice = '无法唯一确认原集数，已暂停续播，请手动选集或换源';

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
  const [loadingHint, setLoadingHint] = useState('正在加载线路与选集列表...');
  const [detail, setDetail] = useState(null);
  const [detailError, setDetailError] = useState('');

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

  const [availableSources, setAvailableSources] = useState(
    animeItem.matchedSources?.length ? animeItem.matchedSources : [animeItem]
  );
  const [discoveringSources, setDiscoveringSources] = useState(false);
  const [autoNotice, setAutoNotice] = useState('');

  const [reverseOrder, setReverseOrder] = useState(false);
  const [epFilter, setEpFilter] = useState('');
  const [animePref, setAnimePref] = useState(null);
  const [prefOpen, setPrefOpen] = useState(false);
  const [dlFeedback, setDlFeedback] = useState('');

  const autoDiscoveredKeyRef = useRef('');
  const triedRoadsRef = useRef(new Set());
  const failedSourceIdsRef = useRef(new Set(initialPlayContext?.failedSourceIds || []));
  const fallbackHopsRef = useRef(initialPlayContext?.fallbackHops || 0);
  const lastPosition = useRef(initialPlayContext?.currentTime || 0);
  const resolveId = useRef(0);
  const acknowledging = useRef(new Set());

  useEffect(() => {
    if (animeItem.matchedSources?.length) {
      setAvailableSources(animeItem.matchedSources);
    } else {
      setAvailableSources([animeItem]);
    }
  }, [animeItem]);

  const animeKey = `${animeItem.sourceId}::${animeItem.detailUrl}`;
  const trackingKey = initialPlayContext?.trackingKey || animeKey;
  const favEntry = useMemo(
    () => favorites.find((f) => f.key === animeKey),
    [favorites, animeKey]
  );

  useEffect(() => {
    setEpFilter('');
    setReverseOrder(false);
    setPrefOpen(false);
    triedRoadsRef.current = new Set();
    window.animeBox?.animePrefs
      .get(animeKey)
      .then((pref) => setAnimePref(pref || null))
      .catch(() => setAnimePref(null));
  }, [animeKey]);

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
      setAutoNotice(selectEpisodeNotice);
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
    if (res.blocked) {
      setDetailError(res.reason || '站点触发了访问验证');
      return;
    }
    const roads = res.roads || [];
    if (!roads.length) return;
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

  const pickBest = () => window.animeBox.anime.pickBestSource({
    animeItem, matchedSources: availableSources, episodeIndex: 0, ...requested.current,
  });

  const applyBest = (picked) => {
    if (picked?.allSources?.length) setAvailableSources(picked.allSources);
    if (!picked?.best) return false;
    const { sourceItem, detail: bestDetail, roadIndex: bestRoad, latencyMs } = picked.best;
    if (buildAnimeGroupInfo(sourceItem.title).key !== buildAnimeGroupInfo(animeItem.title).key) return false;
    const episodes = bestDetail?.roads?.[bestRoad]?.episodes;
    if (!episodes?.length || (requested.current && findEpisode(episodes, requested.current.episodeName) < 0)) {
      return false;
    }
    const ctx = { ...switchContext(), roadIndex: bestRoad };
    setAutoNotice(`优选：${sourceItem.sourceName}${latencyMs ? ` (${latencyMs}ms)` : ''}`);
    if (sourceItem.sourceId === animeItem.sourceId && sourceItem.detailUrl === animeItem.detailUrl) {
      setDetailError('');
      applyDetailPayload(bestDetail, ctx);
    } else {
      onSwitchAnimeSource({
        ...sourceItem,
        cover: sourceItem.cover || detail?.cover || animeItem.cover || bestDetail.cover || '',
        matchedSources: picked.allSources,
        preloadedDetail: bestDetail,
      }, ctx);
    }
    return true;
  };

  useEffect(() => {
    let cancelled = false;
    setLoadingDetail(true);
    setDetailError('');
    setDetail(null);
    setStreamInfo(null);

    const shouldAutoPick =
      settings?.autoSelectBestSource !== false &&
      !initialPlayContext?.manualPick &&
      !initialPlayContext?.roadName &&
      !animeItem.preloadedDetail;

    const load = async () => {
      if (transferred?.detail?.roads?.length) {
        applyDetailPayload(transferred.detail, initialPlayContext);
        return;
      }
      if (animeItem.preloadedDetail) {
        applyDetailPayload(animeItem.preloadedDetail, initialPlayContext);
        return;
      }

      if (shouldAutoPick) {
        setLoadingHint('正在自动测活并优选最快高清片源...');
        try {
          const picked = await pickBest();
          if (cancelled) return;
          if (applyBest(picked)) return;
        } catch {
          // fallback to loading clicked source directly
        }
      }

      setLoadingHint('正在加载线路与选集列表...');
      const res = await window.animeBox.anime.details(animeItem.sourceId, animeItem);
      if (cancelled) return;
      applyDetailPayload(res, initialPlayContext);
    };

    load()
      .catch((err) => {
        if (!cancelled) setDetailError(err.message || '加载番剧详情失败');
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });

    return () => {
      cancelled = true;
      resolveId.current += 1;
      window.animeBox.anime.cancelSniff().catch(() => {});
    };
  }, [animeItem.sourceId, animeItem.detailUrl]);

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

  const tryAutoFallback = (reasonMsg) => {
    if (settings?.autoSelectBestSource === false) return false;
    if (fallbackHopsRef.current >= 4 || !requested.current?.episodeName) return false;

    for (let i = 0; i < roads.length; i += 1) {
      if (i === roadIndex || triedRoadsRef.current.has(i)) continue;
      const index = findEpisode(roads[i].episodes, requested.current?.episodeName);
      if (index >= 0) {
        fallbackHopsRef.current += 1;
        setAutoNotice(`${reasonMsg ? `${reasonMsg}，` : ''}已自动切至「${roads[i].name}」`);
        selectPlayback(roads, i, index, lastPosition.current);
        return true;
      }
    }

    failedSourceIdsRef.current.add(animeItem.sourceId);
    const nextSource = availableSources.find(
      (s) => !failedSourceIdsRef.current.has(s.sourceId) && buildAnimeGroupInfo(s.title).key === buildAnimeGroupInfo(animeItem.title).key
    );
    if (nextSource) {
      fallbackHopsRef.current += 1;
      setAutoNotice(`已自动切换至：${nextSource.sourceName}`);
      onSwitchAnimeSource(
        {
          ...nextSource,
          cover: nextSource.cover || detail?.cover || animeItem.cover || '',
          matchedSources: availableSources,
        },
        { ...switchContext(),
          failedSourceIds: [...failedSourceIdsRef.current], fallbackHops: fallbackHopsRef.current }
      );
      return true;
    }

    return false;
  };

  const startResolveStream = async (ep) => {
    if (!ep) return;
    const id = ++resolveId.current;
    onPlaybackStarted?.();
    triedRoadsRef.current.add(roadIndex);
    setSniffing(true);
    setStreamInfo(null);
    try {
      const res = await window.animeBox.anime.resolveStream(animeItem.sourceId, ep);
      if (id !== resolveId.current) return;
      if (!res.ok || !res.playUrl) {
        const switched = tryAutoFallback('当前线路解析失败');
        if (switched) return;
        setStreamInfo({ ...res, ok: false });
        return;
      }
      setStreamInfo(res);
    } catch (err) {
      if (id !== resolveId.current) return;
      const switched = tryAutoFallback('嗅探超时');
      if (!switched) {
        setStreamInfo({ ok: false, reason: err.message });
      }
    } finally {
      if (id === resolveId.current) setSniffing(false);
    }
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
    setAutoNotice('');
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
      title: detail?.title || animeItem.title,
      cover: detail?.cover || animeItem.cover || '',
      sourceId: animeItem.sourceId,
      sourceName: animeItem.sourceName,
      category: animeItem.category || 'anime',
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
      setAutoNotice('播放进度未能保存，将在继续播放时重试');
    }
  };

  const handleDiscoverAllSources = async (strictOnly = false) => {
    if (discoveringSources) return;
    setDiscoveringSources(true);
    try {
      const targetTitle = detail?.title || animeItem.title;
      const targetGroupKey = buildAnimeGroupInfo(targetTitle).key;
      const all = await window.animeBox.anime.searchAll(targetTitle, 'all');

      setAvailableSources((prev) => {
        const merged = [...prev];
        const seen = new Set(merged.map((m) => `${m.sourceId}::${m.detailUrl}`));
        const seenSrcIds = new Set(merged.map((m) => m.sourceId));
        const sameSeasonExtras = [];
        const otherCandidates = [];

        for (const group of all) {
          for (const item of group.items || []) {
            const uid = `${item.sourceId}::${item.detailUrl}`;
            if (seen.has(uid)) continue;
            seen.add(uid);
            if (buildAnimeGroupInfo(item.title).key === targetGroupKey) {
              if (!seenSrcIds.has(item.sourceId)) {
                seenSrcIds.add(item.sourceId);
                sameSeasonExtras.push(item);
              }
            } else if (!strictOnly) {
              otherCandidates.push(item);
            }
          }
        }

        const additions =
          sameSeasonExtras.length > 0
            ? sameSeasonExtras
            : strictOnly
            ? []
            : otherCandidates.slice(0, 8);
        return [...merged, ...additions];
      });
    } finally {
      setDiscoveringSources(false);
    }
  };

  useEffect(() => {
    if (
      (!animeItem.matchedSources || animeItem.matchedSources.length <= 1) &&
      autoDiscoveredKeyRef.current !== animeKey
    ) {
      autoDiscoveredKeyRef.current = animeKey;
      handleDiscoverAllSources(true);
    }
  }, [animeKey]);

  const handleForceAutoPickBest = async () => {
    if (discoveringSources) return;
    const id = resolveId.current;
    setDiscoveringSources(true);
    setAutoNotice('正在对可用片源逐个测活优选...');
    try {
      const picked = await pickBest();
      if (id !== resolveId.current) return;
      resetFallback();
      if (!applyBest(picked)) setAutoNotice('未找到可确认当前集的可用源，可手动换源或选集');
    } catch {
      if (id === resolveId.current) setAutoNotice('优选失败，请稍后重试或手动换源');
    } finally {
      setDiscoveringSources(false);
    }
  };

  const handlePickSource = (targetSourceItem) => {
    if (
      targetSourceItem.sourceId === animeItem.sourceId &&
      targetSourceItem.detailUrl === animeItem.detailUrl
    ) {
      return;
    }
    const sameWork = buildAnimeGroupInfo(targetSourceItem.title).key === buildAnimeGroupInfo(animeItem.title).key;
    resetFallback();
    onSwitchAnimeSource(
      {
        ...targetSourceItem,
        cover: targetSourceItem.cover || detail?.cover || animeItem.cover || '',
        matchedSources: availableSources,
      },
      sameWork ? switchContext() : { manualPick: true, episodeIndex: -1 }
    );
  };

  const handleSaveAnimePref = async (patch) => {
    const next = await window.animeBox.animePrefs.set(animeKey, patch);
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
          {autoNotice && (
            <span className="px-2.5 py-0.5 rounded-lg bg-emerald-500/10 border border-emerald-400/20 text-[11px] text-emerald-300">
              {autoNotice}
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
            onClick={() => handleDiscoverAllSources(false)}
            disabled={discoveringSources}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.11] border border-white/[0.08] text-zinc-200 cursor-pointer disabled:opacity-50 active:scale-[0.97]"
          >
            <Shuffle className="w-3.5 h-3.5 text-zinc-300" />
            搜全源补充
          </button>

          <button
            onClick={() =>
              onToggleFavorite({
                key: animeKey,
                title: detail?.title || animeItem.title,
                cover: detail?.cover || animeItem.cover || '',
                sourceId: animeItem.sourceId,
                sourceName: animeItem.sourceName,
                category: animeItem.category || 'anime',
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
              <label className="flex items-center gap-1.5">
                <span className="text-zinc-300">跳过片头(秒)</span>
                <input
                  type="number"
                  min={0}
                  max={300}
                  value={animePref?.skipIntroSec ?? settings?.skipIntroSec ?? 0}
                  onChange={(e) =>
                    handleSaveAnimePref({ skipIntroSec: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-16 h-8 px-2 rounded-lg bg-black border border-white/15 text-white"
                />
              </label>
              <label className="flex items-center gap-1.5">
                <span className="text-zinc-300">跳过片尾(秒)</span>
                <input
                  type="number"
                  min={0}
                  max={300}
                  value={animePref?.skipOutroSec ?? settings?.skipOutroSec ?? 0}
                  onChange={(e) =>
                    handleSaveAnimePref({ skipOutroSec: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-16 h-8 px-2 rounded-lg bg-black border border-white/15 text-white"
                />
              </label>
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
          streamInfo={streamInfo}
          sniffing={sniffing || loadingDetail}
          sniffMessage={loadingDetail ? loadingHint : ''}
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
          onRetrySniff={() => {
            setResumeTime(lastPosition.current);
            startResolveStream(currentEpisode);
          }}
          onCancelSniff={() => {
            resolveId.current += 1;
            window.animeBox.anime.cancelSniff().catch(() => {});
            setSniffing(false);
          }}
          onPlaybackError={() => tryAutoFallback('当前视频流加载出错')}
        />
      </div>

      {/* Below-Video Cinema Control Deck */}
      <div className="max-w-7xl mx-auto px-6 sm:px-10 pt-6 space-y-5">
        <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-5 space-y-4">
          {/* Source Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-3.5 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-zinc-400 mr-1 inline-flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-zinc-400" />
                片源 ({availableSources.length})
              </span>
              {availableSources.map((srcItem, idx) => {
                const isCurrent =
                  srcItem.sourceId === animeItem.sourceId &&
                  srcItem.detailUrl === animeItem.detailUrl;
                return (
                  <button
                    key={`${srcItem.sourceId}-${srcItem.detailUrl}-${idx}`}
                    onClick={() => handlePickSource(srcItem)}
                    title={srcItem.title}
                    className={`px-3 py-1 rounded-lg border transition-all cursor-pointer active:scale-[0.97] ${
                      isCurrent
                        ? 'bg-white/15 text-white border-white/25 font-medium'
                        : 'bg-white/[0.03] border-white/[0.06] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.07]'
                    }`}
                  >
                    {srcItem.sourceName}
                  </button>
                );
              })}

              <button
                onClick={handleForceAutoPickBest}
                disabled={discoveringSources}
                className="px-3 py-1 rounded-lg bg-amber-400/10 hover:bg-amber-400/20 text-amber-200 border border-amber-400/20 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 active:scale-[0.97]"
                title="测活并自动切换到延迟最低的高清直连片源"
              >
                {discoveringSources ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Zap className="w-3 h-3" />
                )}
                自动优选
              </button>
            </div>

            {discoveringSources ? (
              <span className="text-[11px] text-zinc-400 inline-flex items-center gap-1">
                <Loader2 className="w-3 h-3 animate-spin" />
                自动匹配全源中...
              </span>
            ) : (
              availableSources.length === 1 && (
                <button
                  onClick={() => handleDiscoverAllSources(false)}
                  className="text-[11px] text-zinc-400 hover:text-white cursor-pointer"
                >
                  + 查找相似片源
                </button>
              )
            )}
          </div>

          {/* Detail Content: Roads & Episodes */}
          {loadingDetail ? (
            <div className="py-10 flex items-center justify-center gap-2.5 text-zinc-400 text-xs">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>{loadingHint}</span>
            </div>
          ) : detailError ? (
            <div className="py-8 text-center space-y-3">
              <AlertTriangle className="w-7 h-7 text-amber-400 mx-auto" />
              <div className="text-sm text-zinc-200">{detailError}</div>
              <div className="flex justify-center gap-2 text-xs">
                {/^https?:\/\//i.test(animeItem.detailUrl) && (
                  <button
                    onClick={() =>
                      window.animeBox.browser.openSiteWindow(animeItem.detailUrl, animeItem.title)
                    }
                    className="px-3.5 py-1.5 rounded-xl bg-amber-500/15 border border-amber-400/30 text-amber-200 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    在内置窗打开原站
                  </button>
                )}
                <button
                  onClick={handleForceAutoPickBest}
                  className="px-3.5 py-1.5 rounded-xl bg-white text-black font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  自动换可用源
                </button>
              </div>
            </div>
          ) : roads.length === 0 ? (
            <div className="py-8 text-center text-xs text-zinc-400">
              当前片源未解析出剧集列表
            </div>
          ) : (
            <div className="space-y-4">
              {/* Road Tabs + Episode Filter/Sort */}
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-zinc-400 mr-1">线路 ({roads.length})</span>
                  {roads.map((road, idx) => (
                    <button
                      key={`${road.name}-${idx}`}
                      onClick={() => handleSelectRoad(idx)}
                      className={`px-3 py-1 rounded-lg border transition-colors cursor-pointer active:scale-[0.97] ${
                        idx === roadIndex
                          ? 'bg-white/15 text-white border-white/25 font-medium'
                          : 'bg-white/[0.03] border-white/[0.06] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.07]'
                      }`}
                    >
                      {road.name} ({road.episodes?.length || 0})
                    </button>
                  ))}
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
                  <button
                    onClick={() => setReverseOrder((v) => !v)}
                    className={`h-7 px-2.5 rounded-lg border text-xs inline-flex items-center gap-1 cursor-pointer active:scale-[0.97] ${
                      reverseOrder
                        ? 'bg-white/14 border-white/25 text-white'
                        : 'bg-white/[0.04] border-white/[0.08] text-zinc-300 hover:bg-white/[0.08]'
                    }`}
                  >
                    <ArrowUpDown className="w-3 h-3" />
                    {reverseOrder ? '倒序' : '正序'}
                  </button>
                </div>
              </div>

              {/* Wide Cinema Episode Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-9 gap-2 max-h-60 overflow-y-auto pr-1">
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
              </div>
            </div>
          )}
        </div>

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
              <span className="px-2 py-0.5 rounded-lg bg-white/[0.08] text-[11px] text-zinc-300">
                {animeItem.sourceName}
              </span>
              {currentEpisode && (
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
