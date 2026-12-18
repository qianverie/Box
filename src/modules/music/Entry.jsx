import React from 'react';
import MusicView from '../../components/MusicView.jsx';
import { prepareMusicPage } from './firstScreen.mjs';

export function prepare({page}) {
  prepareMusicPage({page});
}

export default function MusicEntry({
  navigation: { active = true, subPage, setSubPage, detail, closeDetail, runSearchForDomain, renderDownloadsCenter },
  library: { favorites, handleToggleFavorite },
  player: { transport, audioQueue, audioIndex, resolvedTrack, audioCurrentTime, playMusicTrack, playing, enqueueNext },
  search: { submittedQuery, searchDraft, searchLoading, searchResults },
}) {
  return (
    subPage === 'downloads' && !detail ? (
      renderDownloadsCenter()
    ) : (
      <MusicView
        active={active}
        subPage={detail && subPage !== 'flow' ? 'stage' : subPage}
        startFocused={!!detail?.stage}
        searchQuery={submittedQuery}
        searchDraft={searchDraft}
        searchLoading={searchLoading}
        searchResults={searchResults}
        favorites={favorites}
        transport={transport}
        audioQueue={audioQueue}
        audioIndex={audioIndex}
        onChangePage={setSubPage}
        activeTrack={audioQueue[audioIndex] || null}
        playing={playing}
        resolvedTrack={resolvedTrack}
        audioCurrentTime={audioCurrentTime}
        onPlayTrack={playMusicTrack}
        onQueueNext={enqueueNext}
        onToggleFavorite={handleToggleFavorite}
        onBackFromStage={closeDetail}
        onJumpCrossMedia={(targetDom, kw) => {
          runSearchForDomain(targetDom, kw);
        }}
      />
    )
  );
}
