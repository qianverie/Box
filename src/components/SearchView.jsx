import React, { useMemo } from 'react';
import AnimeCard from './AnimeCard.jsx';
import { groupSearchResults } from '../utils/animeGrouping.js';

export default function SearchView({
  query,
  scope,
  onScopeChange,
  settings,
  results,
  sources,
  onSelectAnime,
}) {
  const works = useMemo(() => {
    const priority = new Map(sources.map((s, i) => [s.id, s.priority ?? i + 1]));
    return groupSearchResults(results, priority, query);
  }, [results, sources, query]);

  return (
    <div className="max-w-7xl mx-auto px-6 sm:px-10 py-8 space-y-6 pb-16">
      {(settings?.enableMovieSources !== false || scope === 'movie') &&
        <div className="il-search-meta">
          <div role="group" aria-label="搜索范围">
            {[['all','全部'],['anime','动漫'],['movie','影视']].map(([id,label]) => (
              <button key={id} aria-pressed={scope === id}
                disabled={id === 'movie' && settings?.enableMovieSources === false}
                onClick={() => { if (id !== scope) onScopeChange?.(id); }}>{label}</button>
            ))}
          </div>
        </div>}
      {works.length > 0 &&
        <div className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
          {works.map(group => (
            <AnimeCard key={group.groupKey} viewKey={group.groupKey} title={group.title}
              cover={group.cover} onClick={() => onSelectAnime({
                ...group.primaryItem,
                cover: group.cover || group.primaryItem.cover,
                matchedSources: group.matchedSources,
              })}/>
          ))}
        </div>}
    </div>
  );
}
