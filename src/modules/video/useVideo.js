import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { videoWorkKey, videoWorkMetadata } from '../../../electron/services/videoGrouping.mjs';

// Home also consumes the video calendar and recommendations.
export function useVideo({
  enabled, backgroundChecks = true, needsHome = true, page = 'discover', settings, history, setFavorites, handleToggleFavorite, openItem, handleResumeHistory,
}) {
  // Video Feeds & Schedule
  const [calendar, setCalendar] = useState(null);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [feeds, setFeeds] = useState(null);
  const [feedsPage, setFeedsPage] = useState(1);
  const [feedsLoading, setFeedsLoading] = useState(false);

  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updateSummary, setUpdateSummary] = useState('');

  // The hook outlives module pages. Keep only the latest intent per resource.
  // A new view can join the same job, but an old view can never commit it.
  const view = useRef(null);
  const jobs = useRef({});
  const currentPage = useRef(1);
  const cacheEnabled = useRef(true);
  const movies = settings?.enableMovieSources !== false;
  const previousMovies = useRef(movies);

  // Idle work must never fall through to discover.feeds, which can use the
  // network. Only a completed local read can precede the first real request.
  const prime = useCallback(() => {
    const slots = jobs.current;
    const discover = window.animeBox?.discover;
    if (!view.current || slots.feeds || !cacheEnabled.current || !discover?.peekFeeds) return;
    if (slots.peek) return slots.peek.ready;
    const peek = slots.peek = { page:currentPage.current };
    const valid = () => view.current && jobs.current === slots && slots.peek === peek && !slots.feeds;
    peek.ready = Promise.resolve().then(() => valid() ? discover.peekFeeds(peek.page) : null)
      .then(data => { if (valid()) peek.data = data; })
      .catch(() => { if (valid()) delete slots.peek; });
    return peek.ready;
  }, []);

  const request = useCallback((kind, force = false, number) => {
    if (!view.current) return;
    const previous = jobs.current[kind];
    const nextPage = kind === 'feeds' ? number ?? previous?.page ?? currentPage.current : 0;
    if (!force && previous?.page === nextPage && (previous.pending || previous.until > Date.now())) {
      return previous;
    }
    const job = jobs.current[kind] = {page:nextPage, pending:true};
    if (kind === 'feeds' && force) delete jobs.current.peek;
    const current = () => view.current && jobs.current[kind] === job;
    job.ready = Promise.resolve().then(() => {
      if (!current()) return;
      return kind === 'feeds'
        ? window.animeBox.discover.feeds(nextPage, force)
        : window.animeBox.bangumi.calendar(force);
    }).catch(() => null).then(data => {
      if (!current()) return;
      job.pending = false;
      if (data?.cacheState === 'disabled') cacheEnabled.current = false;
      // The provider returns three empty arrays when all sources are offline.
      // Keep the displayed page (or the idle snapshot) and allow a retry.
      const empty = kind === 'feeds' && data?.anime?.length === 0 && !data.movies?.length && !data.series?.length;
      job.data = empty ? null : data;
      // Bridge the press and activation, even if a failure arrived before
      // mounting. Consume failures once so the next visit can retry.
      job.until = Date.now() + 15000;
      if (!job.data && kind === 'feeds') job.page = currentPage.current;
    });
    return job;
  }, []);

  // Called only on an explicit navigation intent. Do not start a spinner or
  // force a renderer update in the module that is currently on screen.
  const prepare = useCallback(({page:target = 'discover'} = {}) => {
    const work = [];
    if (view.current && (target === 'discover' || target === 'schedule')) {
      if (!view.current.calendar) work.push(request('calendar').ready);
      if (target === 'discover' && !view.current.feeds) work.push(request('feeds').ready);
    }
    return Promise.all(work);
  }, [request]);

  function show(kind, force, number) {
    const owner = view.current;
    const job = request(kind, force, number);
    if (!owner?.[kind]) return job?.ready ?? Promise.resolve();
    const loading = kind === 'feeds' ? setFeedsLoading : setCalendarLoading;
    const apply = () => {
      if (owner !== view.current || jobs.current[kind] !== job) return;
      if (job.data) {
        if (kind === 'feeds') {
          setFeeds(job.data);
          currentPage.current = job.page;
          setFeedsPage(job.page);
        } else setCalendar(job.data);
      }
      if (!job.data || !cacheEnabled.current || job.data.stale) job.until = 0;
      loading(false);
    };
    if (kind === 'feeds') {
      const peek = jobs.current.peek;
      if (!job.data && peek?.page === job.page && peek.data) setFeeds(peek.data);
      delete jobs.current.peek;
    }
    if (job.pending) {
      loading(true);
      return job.ready.then(apply);
    }
    apply();
    return job.ready;
  }
  const loadCalendar = (force = false) => show('calendar', force);
  const loadFeeds = (nextPage = 1, force = false) => show('feeds', force, nextPage);

  const handleOpenFavorite = (favItem) => {
    // A fallback saves the actual playable episode without moving the favorite.
    // History is newest first, including progress from the alternate directory.
    const work = videoWorkKey(favItem);
    const matchedHist = history.find(h => h.key === favItem.key ||
      (work && h.trackingKey === favItem.key && videoWorkKey(h) === work));
    const item = row => ({
      title: row.title, cover: row.cover, sourceId: row.sourceId, sourceName: row.sourceName,
      category: row.category || 'anime', detailUrl: row.detailUrl, ...videoWorkMetadata(row),
    });
    const favorite = item(favItem);
    const alternate = matchedHist?.sourceId && matchedHist.detailUrl && matchedHist.key !== favItem.key
      ? item(matchedHist) : null;
    const selected = alternate && settings?.autoSelectBestSource !== false ? alternate : favorite;
    openItem('video',
      alternate ? { ...selected, matchedSources: [favorite, alternate] } : selected,
      matchedHist
        ? {
            trackingKey: favItem.key,
            roadName: matchedHist.roadName,
            episodeName: matchedHist.episodeName,
            episodeIndex: matchedHist.episodeIndex,
            currentTime: matchedHist.currentTime,
          }
        : null
    );
  };

  const [ruleCount, setRuleCount] = useState(0);
  useEffect(() => {
    if (!enabled || !backgroundChecks || !settings?.checkVideoRules) return;
    let disposed = false;
    const check = async () => {
      try {
        const result = await window.animeBox.rules.checkDue();
        if (!disposed) setRuleCount(result.changes.length);
      } catch { /* Offline checks never block startup. Manual checks show the error. */ }
    };
    const first = setTimeout(check, 3500);
    const timer = setInterval(check, 60 * 60 * 1000);
    return () => { disposed = true; clearTimeout(first); clearInterval(timer); };
  }, [enabled, backgroundChecks, settings?.checkVideoRules]);

  const handleCheckUpdates = async () => {
    if (checkingUpdates) return;
    setCheckingUpdates(true);
    setUpdateSummary('');
    try {
      const res = await window.animeBox.favorites.checkUpdates();
      if (res?.favorites) setFavorites(res.favorites);
      setUpdateSummary(`成功检查 ${res.checkedCount} 部 · 新集 ${res.newCount} 部 · 未确认 ${res.failedCount} 部`);
    } catch {
      setUpdateSummary('检查失败，请稍后重试。已保留上次记录');
    } finally {
      setCheckingUpdates(false);
    }
  };

  const handleAddFavoriteQuick = (item) => {
    if (!item?.detailUrl) return;
    const key = `${item.sourceId}::${item.detailUrl}`;
    handleToggleFavorite(
      {
        key,
        mediaType: 'video',
        title: item.title,
        cover: item.cover,
        sourceId: item.sourceId,
        sourceName: item.sourceName,
        category: item.category || 'anime',
        ...videoWorkMetadata(item),
        detailUrl: item.detailUrl,
        status: 'watching',
      },
      true
    );
  };

  useLayoutEffect(() => {
    if (!enabled) return;
    return window.animeBox?.cache?.onChanged?.(({cleared, updated, enabled:saving}) => {
      const policyChanged = updated === 'video' && cacheEnabled.current !== saving;
      if (!policyChanged && !cleared?.includes('video')) return;
      if (updated === 'video') cacheEnabled.current = saving;
      jobs.current = {};
      setFeedsLoading(false);
      setCalendarLoading(false);
      // Keep an on-screen snapshot readable until the user leaves or refreshes.
      if (!view.current?.feeds) setFeeds(null);
      if (!view.current?.calendar) setCalendar(null);
    });
  }, [enabled]);

  useLayoutEffect(() => {
    if (previousMovies.current === movies) return;
    previousMovies.current = movies;
    delete jobs.current.peek;
    delete jobs.current.feeds;
    setFeeds(null);
    setFeedsLoading(false);
    if (view.current?.feeds) show('feeds');
  }, [movies]);

  useLayoutEffect(() => {
    if (!enabled || !window.animeBox) {
      jobs.current = {};
      currentPage.current = 1;
      setFeedsPage(1);
      setFeedsLoading(false);
      setCalendarLoading(false);
      setFeeds(null);
      setCalendar(null);
      setRuleCount(0);
      return;
    }
    const calendar = needsHome && (page === 'discover' || page === 'schedule');
    const feeds = needsHome && page === 'discover';
    view.current = {calendar, feeds};
    if (calendar) show('calendar');
    else {
      setCalendarLoading(false);
      if (!cacheEnabled.current) delete jobs.current.calendar;
      if (!jobs.current.calendar) setCalendar(null);
    }
    if (feeds) show('feeds');
    else {
      setFeedsLoading(false);
      if (!cacheEnabled.current) delete jobs.current.feeds;
      if (!jobs.current.feeds) setFeeds(null);
    }
    return () => { view.current = null; };
  }, [enabled, needsHome, page]);

  return {
    calendar, calendarLoading, loadCalendar, feeds, feedsLoading, feedsPage, loadFeeds, prepare, prime,
    ruleCount, setRuleCount, checkingUpdates, updateSummary, handleCheckUpdates,
    handleAddFavoriteQuick, handleOpenFavorite, handleResumeHistory,
  };
}
