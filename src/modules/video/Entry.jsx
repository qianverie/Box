import React from 'react';
import DiscoverView from '../../components/DiscoverView.jsx';
import IndexView from '../../components/IndexView.jsx';
import ScheduleView from '../../components/ScheduleView.jsx';
import SearchView from '../../components/SearchView.jsx';
import LibraryView from '../../components/LibraryView.jsx';
import SourcesView from '../../components/SourcesView.jsx';
import PlayerDetailView from '../../components/PlayerDetailView.jsx';

export default function VideoEntry({
  navigation: { subPage, detail, closeDetail, runSearchForDomain, renderDownloadsCenter, openDetail },
  library: { onMigrate, settings, favorites, history, setFavorites, setHistory, handleToggleFavorite, handleSaveHistory, handleUpdateSettings },
  video: { calendar, calendarLoading, loadCalendar, feeds, feedsLoading, feedsPage, loadFeeds, sources, setSources, setRuleCount, checkingUpdates, updateSummary, handleCheckUpdates, handleAddFavoriteQuick, handleOpenFavorite, handleResumeHistory },
  player: { pauseGlobalAudio },
  search: { submittedQuery, searchScope, searchLoading, searchResults, setSearchScope, clearSearch },
}) {
  return (
    detail?.item ? (
      <PlayerDetailView
        key={JSON.stringify([detail.item.sourceId, detail.item.detailUrl])}
        animeItem={detail?.item}
        initialPlayContext={detail?.context}
        favorites={favorites}
        settings={settings}
        onBack={closeDetail}
        onToggleFavorite={handleToggleFavorite}
        onSaveHistory={handleSaveHistory}
        onSwitchAnimeSource={(alt, ctx = null) => openDetail(alt, ctx)}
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
        onOpenDirectItem={openDetail}
        onRefreshFeeds={() => loadFeeds(feedsPage >= 5 ? 1 : feedsPage + 1, true)}
        onRetryFeeds={() => loadFeeds(feedsPage, true)}
        onAddFavoriteQuick={handleAddFavoriteQuick}
        onPlaybackStarted={pauseGlobalAudio}
      />
    ) : subPage === 'index' ? (
      <IndexView
        settings={settings}
        onOpenDirectItem={(item) => openDetail(item, null)}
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
        results={searchResults}
        sources={sources}
        onSelectAnime={(item) => openDetail(item, null)}
      />
    ) : subPage === 'library' ? (
      <LibraryView
        onMigrate={onMigrate}
        favorites={favorites}
        history={history}
        checkingUpdates={checkingUpdates}
        updateSummary={updateSummary}
        onCheckUpdates={handleCheckUpdates}
        onOpenFavorite={handleOpenFavorite}
        onRemoveFavorite={async (k) => setFavorites(await window.animeBox.favorites.remove(k))}
        onResumeHistory={handleResumeHistory}
        onRemoveHistory={async (k) => setHistory(await window.animeBox.history.remove(k))}
        onClearHistory={async () => setHistory(await window.animeBox.history.clear('video'))}
      />
    ) : subPage === 'downloads' ? (
      renderDownloadsCenter()
    ) : (
      <SourcesView
        onUpdateSettings={handleUpdateSettings}
        onRulesChanged={next => {
          setSources(next);
          setRuleCount(0);
          clearSearch('video');
          loadFeeds(feedsPage, true);
        }}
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
  );
}
