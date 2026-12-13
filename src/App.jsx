import React, { useCallback, useEffect, useRef, useState } from 'react';
import TitleBar, { DOMAIN_SUB_TABS } from './components/TitleBar.jsx';
import WelcomeView from './components/WelcomeView.jsx';
import DiscoverView from './components/DiscoverView.jsx';
import IndexView from './components/IndexView.jsx';
import ScheduleView from './components/ScheduleView.jsx';
import SearchView from './components/SearchView.jsx';
import LibraryView from './components/LibraryView.jsx';
import SourcesView from './components/SourcesView.jsx';
import DownloadsView from './components/DownloadsView.jsx';
import PlayerDetailView from './components/PlayerDetailView.jsx';
import ComicView from './components/ComicView.jsx';
import ComicReader from './components/ComicReader.jsx';
import NovelView from './components/NovelView.jsx';
import NovelReader from './components/NovelReader.jsx';
import MusicView from './components/MusicView.jsx';
import PlatformsView from './components/PlatformsView.jsx';
import GlobalAudioBar from './components/GlobalAudioBar.jsx';
import SettingsModal from './components/SettingsModal.jsx';
import AdBlockModal from './components/AdBlockModal.jsx';

export default function App() {
  const [domain, setDomain] = useState('welcome'); // welcome | video | comic | novel | music | platforms
  const [subPage, setSubPage] = useState('discover');
  const [prevSubPage, setPrevSubPage] = useState('discover');
  const [usageStats, setUsageStats] = useState(null);
  const [sessionSeconds, setSessionSeconds] = useState(0);
  const initialBootHandledRef = useRef(false);

  const [sources, setSources] = useState([]);
  const [favorites, setFavorites] = useState([]);
  const [history, setHistory] = useState([]);
  const [settings, setSettings] = useState({
    adBlockEnabled: true,
    filterM3u8Ads: true,
    useStreamProxy: true,
    defaultSpeed: 1.0,
    autoPlayNext: true,
    skipIntroSec: 0,
    skipOutroSec: 0,
    customBlockDomains: [],
    enableMovieSources: true,
    autoSelectBestSource: true,
    minimizeToTray: true,
    bossKeyEnabled: true,
    showWelcomeOnStartup: true,
  });
  const [adblockStats, setAdblockStats] = useState({ blockedCount: 0, recentBlocked: [] });
  const [adblockOpen, setAdblockOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Video Feeds & Schedule
  const [calendar, setCalendar] = useState(null);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [feeds, setFeeds] = useState(null);
  const [feedsPage, setFeedsPage] = useState(1);
  const [feedsLoading, setFeedsLoading] = useState(false);

  // Search States (per domain)
  const [searchQuery, setSearchQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [searchScope, setSearchScope] = useState('all');
  const [searchLoading, setSearchLoading] = useState(false);
  const [videoSearchResults, setVideoSearchResults] = useState([]);
  const [comicSearchResults, setComicSearchResults] = useState([]);
  const [novelSearchResults, setNovelSearchResults] = useState([]);
  const [musicSearchResults, setMusicSearchResults] = useState([]);

  // Active Detail Readers / Players
  const [activeAnime, setActiveAnime] = useState(null);
  const [playContext, setPlayContext] = useState(null);
  const [activeComic, setActiveComic] = useState(null);
  const [comicContext, setComicContext] = useState(null);
  const [activeNovel, setActiveNovel] = useState(null);
  const [novelContext, setNovelContext] = useState(null);
  const [musicStageOpen, setMusicStageOpen] = useState(false);

  // Shared Global Audio Player State
  const [audioQueue, setAudioQueue] = useState([]);
  const [audioIndex, setAudioIndex] = useState(0);
  const [resolvedTrack, setResolvedTrack] = useState(null);
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);
  const [audioPauseSignal, setAudioPauseSignal] = useState(0);

  const [downloads, setDownloads] = useState([]);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updateSummary, setUpdateSummary] = useState('');

  const pauseGlobalAudio = useCallback(() => {
    setAudioPauseSignal(Date.now());
  }, []);

  const reloadAllState = () => {
    const api = window.animeBox;
    if (!api) return;
    Promise.all([
      api.sources.list(),
      api.favorites.list(),
      api.history.list(),
      api.settings.get(),
      api.settings.adblockStats(),
      api.downloads.list(),
    ])
      .then(([srcs, favs, hist, cfg, stats, dls]) => {
        setSources(srcs || []);
        setFavorites(favs || []);
        setHistory(hist || []);
        if (cfg) {
          setSettings(cfg);
          if (!initialBootHandledRef.current) {
            initialBootHandledRef.current = true;
            if (cfg.showWelcomeOnStartup === false) {
              setDomain((d) => (d === 'welcome' ? 'video' : d));
            }
          }
        }
        if (stats) setAdblockStats(stats);
        setDownloads(dls || []);
      })
      .catch(() => {});
  };

  const domainRef = useRef(domain);
  const hasActiveAudioRef = useRef(false);
  useEffect(() => {
    domainRef.current = domain;
  }, [domain]);
  useEffect(() => {
    hasActiveAudioRef.current = audioQueue.length > 0 && Boolean(resolvedTrack?.playUrl);
  }, [audioQueue.length, resolvedTrack?.playUrl]);

  useEffect(() => {
    const api = window.animeBox;
    if (!api) return;

    reloadAllState();
    loadCalendar(false);
    const feedBootTimer = setTimeout(() => loadFeeds(1, false), 700);
    api.usage?.sessionStart?.().then((st) => st && setUsageStats(st)).catch(() => {});

    const secTimer = setInterval(() => {
      if (!document.hidden) setSessionSeconds((s) => s + 1);
    }, 1000);

    const usageTickTimer = setInterval(() => {
      if (document.hidden) return;
      api.usage
        ?.tick?.({
          domain: domainRef.current,
          deltaSec: 15,
          musicPlaying: hasActiveAudioRef.current,
        })
        .then((st) => st && setUsageStats(st))
        .catch(() => {});
    }, 15000);

    const unsubDl = api.downloads.onUpdated((tasks) => {
      setDownloads(tasks || []);
    });

    const unsubNav = api.appEvents?.onNavigate((nextPage) => {
      setActiveAnime(null);
      setActiveComic(null);
      setActiveNovel(null);
      setMusicStageOpen(false);
      setDomain('video');
      setSubPage(nextPage || 'discover');
    });

    const unsubHidden = api.appEvents?.onHiddenToTray(() => {
      document.querySelectorAll('video').forEach((v) => {
        try { v.pause(); } catch {}
      });
    });

    const unsubBoss = api.appEvents?.onBossHide(() => {
      document.querySelectorAll('video, audio').forEach((m) => {
        try { m.pause(); } catch {}
      });
    });

    const unsubCfg = api.settings?.onUpdated((cfg) => {
      if (cfg) setSettings(cfg);
    });

    const timer = setInterval(() => {
      api.settings
        .adblockStats()
        .then((s) => s && setAdblockStats(s))
        .catch(() => {});
    }, 3000);

    return () => {
      clearTimeout(feedBootTimer);
      clearInterval(timer);
      clearInterval(secTimer);
      clearInterval(usageTickTimer);
      unsubDl?.();
      unsubNav?.();
      unsubHidden?.();
      unsubBoss?.();
      unsubCfg?.();
    };
  }, []);

  const loadCalendar = async (force = false) => {
    setCalendarLoading(true);
    try {
      const data = await window.animeBox?.bangumi.calendar(force);
      if (data) setCalendar(data);
    } catch {
      // ignore offline error
    } finally {
      setCalendarLoading(false);
    }
  };

  const loadFeeds = async (nextPage = 1, force = false) => {
    setFeedsLoading(true);
    try {
      const data = await window.animeBox?.discover.feeds(nextPage, force);
      if (data) {
        setFeeds(data);
        setFeedsPage(nextPage);
      }
    } catch {
      // ignore offline error
    } finally {
      setFeedsLoading(false);
    }
  };

  const handleDomainChange = (nextDomain, nextSubPage = null) => {
    setActiveAnime(null);
    setActiveComic(null);
    setActiveNovel(null);
    setMusicStageOpen(false);
    setDomain(nextDomain);
    if (nextDomain === 'welcome') return;
    const tabs = DOMAIN_SUB_TABS[nextDomain] || [];
    if (nextSubPage && tabs.some((t) => t.id === nextSubPage)) {
      setSubPage(nextSubPage);
    } else if (!tabs.some((t) => t.id === subPage)) {
      setSubPage(tabs[0]?.id || 'discover');
    }
  };

  const runSearchForDomain = async (targetDomain, rawQuery, nextScope = searchScope) => {
    const q = (rawQuery || '').trim();
    if (!q) return;

    const effectiveDomain =
      targetDomain === 'platforms' || targetDomain === 'welcome' ? 'video' : targetDomain;

    setDomain(effectiveDomain);
    setSubPage('search');
    setActiveAnime(null);
    setActiveComic(null);
    setActiveNovel(null);
    setMusicStageOpen(false);
    setSearchScope(nextScope);
    setSearchQuery(q);
    setSubmittedQuery(q);
    setSearchLoading(true);

    try {
      if (effectiveDomain === 'video') {
        setVideoSearchResults([]);
        const res = await window.animeBox.anime.searchAll(q, nextScope);
        setVideoSearchResults(res || []);
      } else if (effectiveDomain === 'comic') {
        setComicSearchResults([]);
        const res = await window.animeBox.comic.searchAll(q, nextScope);
        setComicSearchResults(res || []);
      } else if (effectiveDomain === 'novel') {
        setNovelSearchResults([]);
        const res = await window.animeBox.novel.searchAll(q, nextScope);
        setNovelSearchResults(res || []);
      } else if (effectiveDomain === 'music') {
        setMusicSearchResults([]);
        const res = await window.animeBox.music.searchAll(q);
        setMusicSearchResults(res || []);
      }
    } catch {
      // keep empty array
    } finally {
      setSearchLoading(false);
    }
  };

  // Detail Openers
  const openAnimeDetail = (animeItem, initialCtx = null) => {
    pauseGlobalAudio();
    setPrevSubPage(subPage);
    setDomain('video');
    setPlayContext(initialCtx);
    setActiveAnime(animeItem);
  };

  const openComicDetail = (comicItem, initialCtx = null) => {
    setPrevSubPage(subPage);
    setDomain('comic');
    setComicContext(initialCtx);
    setActiveComic(comicItem);
  };

  const openNovelDetail = (novelItem, initialCtx = null) => {
    setPrevSubPage(subPage);
    setDomain('novel');
    setNovelContext(initialCtx);
    setActiveNovel(novelItem);
  };

  const playMusicTrack = async (track, listQueue = null, idx = 0) => {
    const queue = listQueue?.length ? listQueue : [track];
    setAudioQueue(queue);
    setAudioIndex(idx);
    setResolvedTrack(null);
    try {
      const res = await window.animeBox.music.resolveTrack(track);
      if (res?.ok) {
        setResolvedTrack(res);
      } else {
        setResolvedTrack({ ok: false, reason: res?.reason || '暂无可播直链' });
      }
    } catch (err) {
      setResolvedTrack({ ok: false, reason: err.message });
    }
  };

  const stepAudioQueue = useCallback(
    (delta, loopMode = 'list') => {
      if (!audioQueue.length) return;
      let nextIdx = audioIndex + delta;
      if (loopMode === 'shuffle' && audioQueue.length > 1) {
        nextIdx = Math.floor(Math.random() * audioQueue.length);
      } else {
        nextIdx = (nextIdx + audioQueue.length) % audioQueue.length;
      }
      playMusicTrack(audioQueue[nextIdx], audioQueue, nextIdx);
    },
    [audioQueue, audioIndex]
  );

  const handleResumeHistory = (histItem) => {
    if (histItem.mediaType === 'comic') {
      openComicDetail(
        {
          title: histItem.title,
          cover: histItem.cover,
          sourceId: histItem.sourceId,
          sourceName: histItem.sourceName,
          category: 'comic',
          detailUrl: histItem.detailUrl,
        },
        {
          chapterIndex: histItem.chapterIndex || 0,
          pageIndex: histItem.pageIndex || 0,
        }
      );
      return;
    }
    if (histItem.mediaType === 'novel') {
      openNovelDetail(
        {
          title: histItem.title,
          cover: histItem.cover,
          sourceId: histItem.sourceId,
          sourceName: histItem.sourceName,
          category: 'novel',
          detailUrl: histItem.detailUrl,
        },
        {
          chapterIndex: histItem.chapterIndex || 0,
          scrollRatio: histItem.scrollRatio || 0,
        }
      );
      return;
    }
    openAnimeDetail(
      {
        title: histItem.title,
        cover: histItem.cover,
        sourceId: histItem.sourceId,
        sourceName: histItem.sourceName,
        category: histItem.category || 'anime',
        detailUrl: histItem.detailUrl,
      },
      {
        roadName: histItem.roadName,
        episodeIndex: histItem.episodeIndex,
        currentTime: histItem.currentTime,
      }
    );
  };

  const handleOpenFavorite = (favItem) => {
    const matchedHist = history.find((h) => h.key === favItem.key);
    openAnimeDetail(
      {
        title: favItem.title,
        cover: favItem.cover,
        sourceId: favItem.sourceId,
        sourceName: favItem.sourceName,
        category: favItem.category || 'anime',
        detailUrl: favItem.detailUrl,
      },
      matchedHist
        ? {
            roadName: matchedHist.roadName,
            episodeIndex: matchedHist.episodeIndex,
            currentTime: matchedHist.currentTime,
          }
        : null
    );
  };

  const handleToggleFavorite = async (item, forceUpsert = false) => {
    const exists = favorites.some((f) => f.key === item.key);
    if (exists && !forceUpsert) {
      const next = await window.animeBox.favorites.remove(item.key);
      setFavorites(next);
    } else {
      const next = await window.animeBox.favorites.upsert(item);
      setFavorites(next);
    }
  };

  const handleSaveHistory = async (item) => {
    const next = await window.animeBox.history.upsert(item);
    setHistory(next);
  };

  const handleUpdateSettings = async (patch) => {
    const next = await window.animeBox.settings.update(patch);
    setSettings(next);
    if ('enableMovieSources' in patch) {
      const [srcs, favs, hist] = await Promise.all([
        window.animeBox.sources.list(),
        window.animeBox.favorites.list(),
        window.animeBox.history.list(),
      ]);
      setSources(srcs || []);
      setFavorites(favs || []);
      setHistory(hist || []);
      loadFeeds(feedsPage, true);
    }
  };

  const handleCheckUpdates = async () => {
    if (checkingUpdates) return;
    setCheckingUpdates(true);
    setUpdateSummary('');
    try {
      const res = await window.animeBox.favorites.checkUpdates();
      if (res?.favorites) setFavorites(res.favorites);
      setUpdateSummary(`已检查 ${res.checkedCount || 0} 部在追作品，发现 ${res.newCount || 0} 部更新`);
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

  const activeDownloadsCount = downloads.filter(
    (d) => d.status === 'downloading' || d.status === 'resolving'
  ).length;
  const newUpdatesCount = favorites.filter(
    (f) => (!f.mediaType || f.mediaType === 'video') && f.hasNewEpisode
  ).length;

  const isDetailView = Boolean(
    activeAnime || activeComic || activeNovel || (domain === 'music' && musicStageOpen)
  );

  const renderDownloadsCenter = () => (
    <DownloadsView
      downloads={downloads}
      downloadDir={settings.downloadDir}
      onCancel={async (id) => setDownloads(await window.animeBox.downloads.cancel(id))}
      onRemove={async (id, del) => setDownloads(await window.animeBox.downloads.remove(id, del))}
      onShowInFolder={(p) => window.animeBox.downloads.showInFolder(p)}
      onChooseDir={async () => {
        const updated = await window.animeBox.downloads.chooseDir();
        if (updated) setSettings(updated);
      }}
    />
  );

  return (
    <div className="h-screen w-screen flex flex-col bg-[#07080c] text-zinc-100 overflow-hidden select-none">
      <TitleBar
        domain={domain}
        onDomainChange={handleDomainChange}
        onGoHome={() => handleDomainChange('welcome')}
        subPage={subPage}
        isDetailView={isDetailView}
        onSubPageChange={(next) => {
          setActiveAnime(null);
          setActiveComic(null);
          setActiveNovel(null);
          setMusicStageOpen(false);
          setSubPage(next);
        }}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        onSearchSubmit={(q) => runSearchForDomain(domain, q)}
        blockedCount={adblockStats.blockedCount || 0}
        newUpdatesCount={newUpdatesCount}
        activeDownloadsCount={activeDownloadsCount}
        onOpenAdBlock={() => setAdblockOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <main className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
        <div
          key={`${domain}-${subPage}-${activeAnime?.detailUrl || ''}-${activeComic?.detailUrl || ''}-${activeNovel?.detailUrl || ''}-${musicStageOpen}`}
          className="anim-page"
        >
          {domain === 'welcome' ? (
            <WelcomeView
              brandName="追番盒 · 视听中枢"
              personalMode={false}
              history={history}
              favorites={favorites}
              downloads={downloads}
              calendar={calendar}
              feeds={feeds}
              usageStats={usageStats}
              sessionSeconds={sessionSeconds}
              blockedCount={adblockStats.blockedCount || 0}
              activeTrack={audioQueue[audioIndex] || null}
              resolvedTrack={resolvedTrack}
              onNavigateDomain={(dom, sub) => handleDomainChange(dom, sub)}
              onQuickSearch={(dom, q) => runSearchForDomain(dom, q)}
              onResumeHistory={handleResumeHistory}
              onOpenDirectItem={(item) => openAnimeDetail(item, null)}
              onPlayTrack={playMusicTrack}
              onOpenMusicStage={() => {
                setDomain('music');
                setMusicStageOpen(true);
              }}
              onOpenAdBlock={() => setAdblockOpen(true)}
              onUsageMetaChange={(next) => setUsageStats(next)}
            />
          ) : domain === 'video' ? (
            activeAnime ? (
              <PlayerDetailView
                animeItem={activeAnime}
                initialPlayContext={playContext}
                favorites={favorites}
                settings={settings}
                onBack={() => {
                  setActiveAnime(null);
                  setSubPage(prevSubPage);
                }}
                onToggleFavorite={handleToggleFavorite}
                onSaveHistory={handleSaveHistory}
                onSwitchAnimeSource={(alt, ctx = null) => openAnimeDetail(alt, ctx)}
                onJumpCrossMedia={(targetDom, kw) => runSearchForDomain(targetDom, kw)}
                onPlaybackStarted={pauseGlobalAudio}
              />
            ) : subPage === 'discover' ? (
              <DiscoverView
                calendar={calendar}
                feeds={feeds}
                feedsLoading={feedsLoading}
                settings={settings}
                sources={sources}
                favorites={favorites}
                onQuickSearch={(q) => runSearchForDomain('video', q)}
                onOpenDirectItem={(item) => {
                  pauseGlobalAudio();
                  openAnimeDetail(item, null);
                }}
                onRefreshFeeds={() => loadFeeds(feedsPage >= 5 ? 1 : feedsPage + 1, true)}
                onAddFavoriteQuick={handleAddFavoriteQuick}
                onGoIndex={() => setSubPage('index')}
                onGoSchedule={() => setSubPage('schedule')}
                onGoSources={() => setSubPage('sources')}
                onPlaybackStarted={pauseGlobalAudio}
              />
            ) : subPage === 'index' ? (
              <IndexView
                settings={settings}
                onOpenDirectItem={(item) => openAnimeDetail(item, null)}
              />
            ) : subPage === 'schedule' ? (
              <ScheduleView
                calendar={calendar}
                loading={calendarLoading}
                onRefresh={() => loadCalendar(true)}
                onSelectAnime={(q) => runSearchForDomain('video', q)}
              />
            ) : subPage === 'search' ? (
              <SearchView
                query={submittedQuery}
                scope={searchScope}
                onScopeChange={(nextScope) => {
                  setSearchScope(nextScope);
                  if (submittedQuery) runSearchForDomain('video', submittedQuery, nextScope);
                }}
                settings={settings}
                loading={searchLoading}
                results={videoSearchResults}
                sources={sources}
                onSelectAnime={(item) => openAnimeDetail(item, null)}
                onRetrySearch={(q, sc) => runSearchForDomain('video', q, sc)}
              />
            ) : subPage === 'library' ? (
              <LibraryView
                favorites={favorites}
                history={history}
                checkingUpdates={checkingUpdates}
                updateSummary={updateSummary}
                onCheckUpdates={handleCheckUpdates}
                onOpenFavorite={handleOpenFavorite}
                onRemoveFavorite={async (k) => setFavorites(await window.animeBox.favorites.remove(k))}
                onResumeHistory={handleResumeHistory}
                onRemoveHistory={async (k) => setHistory(await window.animeBox.history.remove(k))}
                onClearHistory={async () => setHistory(await window.animeBox.history.clear())}
              />
            ) : subPage === 'downloads' ? (
              renderDownloadsCenter()
            ) : (
              <SourcesView
                sources={sources}
                settings={settings}
                onSaveSources={async (next) => setSources(await window.animeBox.sources.save(next))}
                onUpdateBaseUrl={async (id, url) =>
                  setSources(await window.animeBox.sources.updateBaseUrl(id, url))
                }
                onResetDefaults={async () => setSources(await window.animeBox.sources.reset())}
                onInstallKazumiRule={async (name) =>
                  setSources(await window.animeBox.sources.kazumiInstall(name))
                }
              />
            )
          ) : domain === 'comic' ? (
            activeComic ? (
              <ComicReader
                comicItem={activeComic}
                initialContext={comicContext}
                favorites={favorites}
                settings={settings}
                onBack={() => {
                  setActiveComic(null);
                  setSubPage(prevSubPage);
                }}
                onToggleFavorite={handleToggleFavorite}
                onSaveHistory={handleSaveHistory}
                onUpdateSettings={handleUpdateSettings}
                onJumpCrossMedia={(targetDom, kw) => runSearchForDomain(targetDom, kw)}
              />
            ) : subPage === 'downloads' ? (
              renderDownloadsCenter()
            ) : (
              <ComicView
                subPage={subPage}
                settings={settings}
                searchQuery={submittedQuery}
                searchScope={searchScope}
                onSearchScopeChange={setSearchScope}
                searchLoading={searchLoading}
                searchResults={comicSearchResults}
                onRetrySearch={(q, sc) => runSearchForDomain('comic', q, sc)}
                favorites={favorites}
                history={history}
                onOpenComic={openComicDetail}
                onRemoveFavorite={async (k) => setFavorites(await window.animeBox.favorites.remove(k))}
                onRemoveHistory={async (k) => setHistory(await window.animeBox.history.remove(k))}
              />
            )
          ) : domain === 'novel' ? (
            activeNovel ? (
              <NovelReader
                novelItem={activeNovel}
                initialContext={novelContext}
                favorites={favorites}
                settings={settings}
                onBack={() => {
                  setActiveNovel(null);
                  setSubPage(prevSubPage);
                }}
                onToggleFavorite={handleToggleFavorite}
                onSaveHistory={handleSaveHistory}
                onUpdateSettings={handleUpdateSettings}
                onJumpCrossMedia={(targetDom, kw) => runSearchForDomain(targetDom, kw)}
                onAudioPlaybackStarted={pauseGlobalAudio}
              />
            ) : subPage === 'downloads' ? (
              renderDownloadsCenter()
            ) : (
              <NovelView
                subPage={subPage}
                settings={settings}
                searchQuery={submittedQuery}
                searchLoading={searchLoading}
                searchResults={novelSearchResults}
                favorites={favorites}
                history={history}
                onOpenNovel={openNovelDetail}
                onRemoveFavorite={async (k) => setFavorites(await window.animeBox.favorites.remove(k))}
                onRemoveHistory={async (k) => setHistory(await window.animeBox.history.remove(k))}
              />
            )
          ) : domain === 'music' ? (
            subPage === 'downloads' && !musicStageOpen ? (
              renderDownloadsCenter()
            ) : (
              <MusicView
                subPage={musicStageOpen ? 'stage' : subPage}
                searchQuery={submittedQuery}
                searchLoading={searchLoading}
                searchResults={musicSearchResults}
                favorites={favorites}
                activeTrack={audioQueue[audioIndex] || null}
                resolvedTrack={resolvedTrack}
                audioCurrentTime={audioCurrentTime}
                onPlayTrack={playMusicTrack}
                onToggleFavorite={handleToggleFavorite}
                onOpenStage={() => setMusicStageOpen(true)}
                onBackFromStage={() => setMusicStageOpen(false)}
                onJumpCrossMedia={(targetDom, kw) => {
                  setMusicStageOpen(false);
                  runSearchForDomain(targetDom, kw);
                }}
              />
            )
          ) : (
            <PlatformsView
              mode={subPage === 'iptv' ? 'iptv' : 'webview'}
              onModeChange={(m) => setSubPage(m === 'iptv' ? 'iptv' : 'webview')}
              onJumpSearch={(targetDom, kw) => runSearchForDomain(targetDom, kw)}
              onPlaybackStarted={pauseGlobalAudio}
            />
          )}
        </div>
      </main>

      <GlobalAudioBar
        queue={audioQueue}
        currentIndex={audioIndex}
        resolvedTrack={resolvedTrack}
        isMusicDomain={domain === 'music'}
        onSelectIndex={(i) => audioQueue[i] && playMusicTrack(audioQueue[i], audioQueue, i)}
        onPrev={(loop) => stepAudioQueue(-1, loop)}
        onNext={(loop) => stepAudioQueue(1, loop)}
        onOpenFullMusic={() => {
          setDomain('music');
          setMusicStageOpen(true);
        }}
        externalPauseSignal={audioPauseSignal}
        onProgressTick={(t) => setAudioCurrentTime(t)}
      />

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        blockedCount={adblockStats.blockedCount || 0}
        onUpdate={handleUpdateSettings}
        onBackupImported={reloadAllState}
        onOpenSourceManager={(targetDomain) => {
          setActiveAnime(null);
          setActiveComic(null);
          setActiveNovel(null);
          setMusicStageOpen(false);
          setDomain(targetDomain);
          setSubPage('sources');
          setSettingsOpen(false);
        }}
        onClose={() => setSettingsOpen(false)}
      />

      <AdBlockModal
        open={adblockOpen}
        stats={adblockStats}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        onClearStats={async () => setAdblockStats(await window.animeBox.settings.adblockClear())}
        onClose={() => setAdblockOpen(false)}
      />
    </div>
  );
}
