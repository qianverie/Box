import React, { useMemo } from 'react';
import { sortItemsByRelevance } from '../utils/animeGrouping.js';
import { groupReadingWorks, readingCredit } from '../core/readingWorks.mjs';
import AnimeCard from './AnimeCard.jsx';

export function ReadingSearchResults({ query, results, sources, open }) {
  const works = useMemo(() => {
    const priority = new Map(sources.map((s, i) => [s.id, s.priority ?? i + 1]));
    const items = results.flatMap(group => (group.items || []).map(item => ({
      ...item,
      sourceId: group.sourceId || item.sourceId,
      sourceName: group.sourceName || item.sourceName,
    })));
    return groupReadingWorks(sortItemsByRelevance(items, query, priority));
  }, [query, results, sources]);
  if (!works.length) return null;
  return <div className="max-w-7xl mx-auto px-6 sm:px-10 py-8 pb-16">
    <div className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
      {works.map(({ key, item }) => (
        <AnimeCard key={key} viewKey={key} title={item.title} subtitle={readingCredit(item)}
          cover={item.cover} onClick={() => open(item)}/>
      ))}
    </div>
  </div>;
}
