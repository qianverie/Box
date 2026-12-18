import React, { useMemo } from 'react';
import {WorkResults} from './SearchResults.jsx';
import { groupSearchResults } from '../utils/animeGrouping.js';

export default function SearchView({
  query,
  scope,
  onScopeChange,
  settings,
  results,
  loading,
  sources,
  onSelectAnime,
}) {
  const works = useMemo(() => {
    const priority = new Map(sources.map((s, i) => [s.id, s.priority ?? i + 1]));
    return groupSearchResults(results, priority, query);
  }, [results, sources, query]);

  const rows=works.map(work=>({...work,subtitle:[work.primaryItem.year,work.primaryItem.typeName].filter(Boolean).join(' · ')}));
  return <WorkResults query={query} loading={loading} rows={rows} open={group=>onSelectAnime({
    ...group.primaryItem,cover:group.cover||group.primaryItem.cover,matchedSources:group.matchedSources,
  })}>
    {(settings?.enableMovieSources !== false || scope === 'movie') &&
      <div role="group" aria-label="搜索范围">
        {[['all','全部'],['anime','动漫'],['movie','影视']].map(([id,label]) => (
          <button key={id} aria-pressed={scope === id}
            disabled={id === 'movie' && settings?.enableMovieSources === false}
            onClick={() => { if (id !== scope) onScopeChange?.(id); }}>{label}</button>
        ))}
      </div>}
  </WorkResults>;
}
