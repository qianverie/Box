import React from 'react';
import ComicView from '../../components/ComicView.jsx';
import ComicReader from '../../components/ComicReader.jsx';

export default function ComicEntry({
  navigation: { subPage, detail, closeDetail, runSearchForDomain, renderDownloadsCenter, openDetail },
  library: { onMigrate, settings, favorites, history, setFavorites, setHistory, handleToggleFavorite, handleSaveHistory, handleUpdateSettings },
  search: { submittedQuery, searchScope, searchLoading, searchResults, setSearchScope },
}) {
  return (
    detail?.item ? (
      <ComicReader
        comicItem={detail?.item}
        initialContext={detail?.context}
        favorites={favorites}
        settings={settings}
        onBack={closeDetail}
        onToggleFavorite={handleToggleFavorite}
        onSaveHistory={handleSaveHistory}
        onUpdateSettings={handleUpdateSettings}
        onJumpCrossMedia={(targetDom, kw) => runSearchForDomain(targetDom, kw)}
      />
    ) : subPage === 'downloads' ? (
      renderDownloadsCenter()
    ) : (
      <ComicView
        onMigrate={onMigrate}
        subPage={subPage}
        settings={settings}
        searchQuery={submittedQuery}
        searchScope={searchScope}
        onSearchScopeChange={setSearchScope}
        searchLoading={searchLoading}
        searchResults={searchResults}
        onRetrySearch={(q, sc) => runSearchForDomain('comic', q, sc)}
        favorites={favorites}
        history={history}
        onOpenComic={openDetail}
        onRemoveFavorite={async (k) => setFavorites(await window.animeBox.favorites.remove(k))}
        onRemoveHistory={async (k) => setHistory(await window.animeBox.history.remove(k))}
      />
    )
  );
}
