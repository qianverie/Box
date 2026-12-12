import React, { useEffect, useState } from 'react';
import TitleBar from './components/TitleBar.jsx';
import DiscoverView from './components/DiscoverView.jsx';
import IndexView from './components/IndexView.jsx';
import ScheduleView from './components/ScheduleView.jsx';
import SearchView from './components/SearchView.jsx';
import LibraryView from './components/LibraryView.jsx';
import SourcesView from './components/SourcesView.jsx';
import DownloadsView from './components/DownloadsView.jsx';
import PlayerDetailView from './components/PlayerDetailView.jsx';
import SettingsModal from './components/SettingsModal.jsx';
import AdBlockModal from './components/AdBlockModal.jsx';

export default function App() {
  const [page, setPage] = useState('discover');
  const [prevPage, setPrevPage] = useState('discover');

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
  });
  const [adblockStats, setAdblockStats] = useState({ blockedCount: 0, recentBlocked: [] });
  const [adblockOpen, setAdblockOpen] = useState(false);

  const [calendar, setCalendar] = useState(null);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [feeds, setFeeds] = useState(null);
  const [feedsPage, setFeedsPage] = useState(1);
  const [feedsLoading, setFeedsLoading] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [searchScope, setSearchScope] = useState('all');
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchResults, setSearchResults] = useState([]);

  const [activeAnime, setActiveAnime] = useState(null);
  const [playContext, setPlayContext] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [downloads, setDownloads] = useState([]);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updateSummary, setUpdateSummary] = useState('');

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
        if (cfg) setSettings(cfg);
        if (stats) setAdblockStats(stats);
        setDownloads(dls || []);
      })
      .catch(() => {});
  };

  useEffect(() => {
    const api = window.animeBox;
    if (!api) return;

    reloadAllState();
    loadCalendar(false);
    loadFeeds(1, false);

    const unsubDl = api.downloads.onUpdated((tasks) => {
      setDownloads(tasks || []);
    });

    const unsubNav = api.appEvents?.onNavigate((nextPage) => {
      setActiveAnime(null);
      setPage(nextPage);
    });

    const unsubHidden = api.appEvents?.onHiddenToTray(() => {
      document.querySelectorAll('video').forEach((v) => {
        try {
          v.pause();
        } catch {
          // ignore
        }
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
      clearInterval(timer);
      unsubDl?.();
      unsubNav?.();
      unsubHidden?.();
      unsubCfg?.();
    };
  }, []);

  const loadCalendar = async (force = false) => {
    setCalendarLoading(true);
    try {
      const data = await window.animeBox?.bangumi.calendar(force);
      if (data) setCalendar(data);
    } catch {
      // ignore offline calendar error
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

  const runSearch = async (rawQuery, nextScope = searchScope) => {
    const q = (rawQuery || '').trim();
    if (!q) return;
    setSearchScope(nextScope);
    setSearchQuery(q);
    setSubmittedQuery(q);
    setActiveAnime(null);
    setPage('search');
    setSearchLoading(true);
    setSearchResults([]);

    try {
      const res = await window.animeBox.anime.searchAll(q, nextScope);
      setSearchResults(res || []);
    } catch {
      setSearchResults([]);
    } finally {
      setSearchLoading(false);
    }
  };

  const openAnimeDetail = (animeItem, initialCtx = null) => {
    setPrevPage(page);
    setPlayContext(initialCtx);
    setActiveAnime(animeItem);
  };

  const handleResumeHistory = (histItem) => {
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

  const activeDownloadsCount = downloads.filter(
    (d) => d.status === 'downloading' || d.status === 'resolving'
  ).length;
  const newUpdatesCount = favorites.filter((f) => f.hasNewEpisode).length;

  const handleAddFavoriteQuick = (item) => {
    if (!item?.detailUrl) return;
    const key = `${item.sourceId}::${item.detailUrl}`;
    handleToggleFavorite(
      {
        key,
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

  return (
    <div className="h-screen w-screen flex flex-col bg-[#07080c] text-zinc-100 overflow-hidden select-none">
      <TitleBar
        activePage={page}
        isPlayingView={Boolean(activeAnime)}
        onNavigate={(nextPage) => {
          setActiveAnime(null);
          setPage(nextPage);
        }}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        onSearchSubmit={runSearch}
        blockedCount={adblockStats.blockedCount || 0}
        newUpdatesCount={newUpdatesCount}
        activeDownloadsCount={activeDownloadsCount}
        onOpenAdBlock={() => setAdblockOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      {/* Main Content Viewport */}
      <main className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
        <div key={activeAnime ? `player-${activeAnime.detailUrl}` : page} className="anim-page">
          {activeAnime ? (
            <PlayerDetailView
              animeItem={activeAnime}
              initialPlayContext={playContext}
              favorites={favorites}
              settings={settings}
              onBack={() => {
                setActiveAnime(null);
                setPage(prevPage);
              }}
              onToggleFavorite={handleToggleFavorite}
              onSaveHistory={handleSaveHistory}
              onSwitchAnimeSource={(alt, ctx = null) => openAnimeDetail(alt, ctx)}
            />
          ) : page === 'discover' ? (
            <DiscoverView
              calendar={calendar}
              feeds={feeds}
              feedsLoading={feedsLoading}
              settings={settings}
              sources={sources}
              favorites={favorites}
              onQuickSearch={runSearch}
              onOpenDirectItem={(item) => openAnimeDetail(item, null)}
              onRefreshFeeds={() => loadFeeds(feedsPage >= 5 ? 1 : feedsPage + 1, true)}
              onAddFavoriteQuick={handleAddFavoriteQuick}
              onGoIndex={() => setPage('index')}
              onGoSchedule={() => setPage('schedule')}
              onGoSources={() => setPage('sources')}
            />
          ) : page === 'index' ? (
            <IndexView
              settings={settings}
              onOpenDirectItem={(item) => openAnimeDetail(item, null)}
            />
          ) : page === 'schedule' ? (
            <ScheduleView
              calendar={calendar}
              loading={calendarLoading}
              onRefresh={() => loadCalendar(true)}
              onSelectAnime={runSearch}
            />
          ) : page === 'search' ? (
            <SearchView
              query={submittedQuery}
              scope={searchScope}
              onScopeChange={(nextScope) => {
                setSearchScope(nextScope);
                if (submittedQuery) runSearch(submittedQuery, nextScope);
              }}
              settings={settings}
              loading={searchLoading}
              results={searchResults}
              sources={sources}
              onSelectAnime={(item) => openAnimeDetail(item, null)}
              onRetrySearch={runSearch}
            />
          ) : page === 'library' ? (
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
          ) : page === 'downloads' ? (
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
          )}
        </div>
      </main>

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        blockedCount={adblockStats.blockedCount || 0}
        onUpdate={handleUpdateSettings}
        onBackupImported={reloadAllState}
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
