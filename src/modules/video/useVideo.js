import { useEffect, useRef, useState } from 'react';

// Home also consumes the video calendar and recommendations.
export function useVideo({
  enabled, backgroundChecks = true, needsHome = true, settings, history, setFavorites, handleToggleFavorite, openItem, handleResumeHistory,
}) {
  // Video Feeds & Schedule
  const [calendar, setCalendar] = useState(null);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [feeds, setFeeds] = useState(null);
  const [feedsPage, setFeedsPage] = useState(1);
  const [feedsLoading, setFeedsLoading] = useState(false);

  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updateSummary, setUpdateSummary] = useState('');

  const generation = useRef(0);
  const feedsTicket = useRef(0);
  const calendarTicket = useRef(0);
  const homeRequests = useRef(new Map());
  // A quick trip through another module should reuse the original IPC call.
  function request(key, force, send) {
    const requests = homeRequests.current;
    if (!force && requests.has(key)) return requests.get(key);
    const job = Promise.resolve().then(send).finally(() => {
      if (requests.get(key) === job) requests.delete(key);
    });
    requests.set(key, job);
    return job;
  }
  const loadCalendar = async (force = false) => {
    const ticket = generation.current;
    const requestId = ++calendarTicket.current;
    const current = () => requestId === calendarTicket.current && ticket === generation.current;
    setCalendarLoading(true);
    try {
      const data = await request('calendar', force, () => window.animeBox?.bangumi.calendar(force));
      if (current() && data) setCalendar(data);
    } catch {
      // ignore offline error
    } finally {
      if (current()) setCalendarLoading(false);
    }
  };

  const loadFeeds = async (nextPage = 1, force = false) => {
    const ticket = generation.current;
    const requestId = ++feedsTicket.current;
    const current = () => requestId === feedsTicket.current && ticket === generation.current;
    setFeedsLoading(true);
    try {
      const data = await request('feeds:' + nextPage, force, () => window.animeBox?.discover.feeds(nextPage, force));
      if (current() && data) {
        setFeeds(data);
        setFeedsPage(nextPage);
      }
    } catch {
      // ignore offline error
    } finally {
      if (current()) setFeedsLoading(false);
    }
  };

  const handleOpenFavorite = (favItem) => {
    // A fallback saves the actual playable episode without moving the favorite.
    // History is newest first, including progress from the alternate directory.
    const matchedHist = history.find(h => h.key === favItem.key || h.trackingKey === favItem.key);
    const item = row => ({
      title: row.title, cover: row.cover, sourceId: row.sourceId, sourceName: row.sourceName,
      category: row.category || 'anime', detailUrl: row.detailUrl,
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
        detailUrl: item.detailUrl,
        status: 'watching',
      },
      true
    );
  };

  useEffect(() => {
    if (!enabled || !window.animeBox) {
      homeRequests.current.clear();
      setFeedsLoading(false);
      setCalendarLoading(false);
      setFeeds(null);
      setCalendar(null);
      setRuleCount(0);
      return;
    }
    if (!needsHome) return;
    loadCalendar(false);
    loadFeeds(feedsPage, false);
    return () => { generation.current++; };
  }, [enabled, needsHome]);

  return {
    calendar, calendarLoading, loadCalendar, feeds, feedsLoading, feedsPage, loadFeeds,
    ruleCount, setRuleCount, checkingUpdates, updateSummary, handleCheckUpdates,
    handleAddFavoriteQuick, handleOpenFavorite, handleResumeHistory,
  };
}
