import React from 'react';
import NovelView from '../../components/NovelView.jsx';
import NovelReader from '../../components/NovelReader.jsx';
import { useReadingCandidates } from '../../core/useReadingCandidates.js';

export default function NovelEntry({
  navigation: { subPage, detail, closeDetail, runSearchForDomain, renderDownloadsCenter, openDetail },
  library: { onMigrate, settings, favorites, history, setFavorites, setHistory, handleToggleFavorite, handleSaveHistory, handleUpdateSettings },
  player: { pauseGlobalAudio },
  search: { submittedQuery, searchLoading, searchResults },
}) {
  const {work, more} = useReadingCandidates(detail?.item, subPage === 'search' ? searchResults : null,
    subPage === 'search' && searchLoading);
  return (
    detail?.item ? (
      <NovelReader
        key={JSON.stringify([detail.item.sourceId, detail.item.detailUrl])}
        novelItem={work}
        moreCandidates={more}
        initialContext={detail?.context}
        favorites={favorites}
        settings={settings}
        onBack={closeDetail}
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
        onMigrate={onMigrate}
        subPage={subPage}
        settings={settings}
        searchQuery={submittedQuery}
        searchLoading={searchLoading}
        searchResults={searchResults}
        favorites={favorites}
        history={history}
        onOpenNovel={openDetail}
        onRemoveFavorite={async (k) => setFavorites(await window.animeBox.favorites.remove(k))}
        onRemoveHistory={async (k) => setHistory(await window.animeBox.history.remove(k))}
      />
    )
  );
}
