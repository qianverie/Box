import React, { useMemo } from 'react';
import { useSearchSource, SourceFilter, NoMatches } from './SearchResults.jsx';
import AnimeCard from './AnimeCard.jsx';
import { buildAnimeGroupInfo, groupSearchResults, sortItemsByRelevance } from '../utils/animeGrouping.js';

export default function SearchView({
  query,
  scope,
  onScopeChange,
  settings,
  loading,
  results,
  sources,
  onSelectAnime,
}) {
  const [selectedSourceId, setSelectedSourceId] = useSearchSource(results, loading);
  const priorityMap = useMemo(
    () => new Map(sources.map((s, i) => [s.id, s.priority ?? i + 1])),
    [sources]
  );

  const groupedAll = useMemo(
    () => groupSearchResults(results, priorityMap, query),
    [results, priorityMap, query]
  );

  const groupByKeyMap = useMemo(() => {
    const map = new Map();
    groupedAll.forEach((g) => map.set(g.groupKey, g));
    return map;
  }, [groupedAll]);

  const singleSourceItems = useMemo(() => {
    if (selectedSourceId === 'ALL') return [];
    const group = results.find((r) => r.sourceId === selectedSourceId);
    return sortItemsByRelevance(group?.items || [], query, priorityMap);
  }, [results, selectedSourceId, query, priorityMap]);

  const totalHits = useMemo(
    () => results.reduce((acc, g) => acc + (g.items?.length || 0), 0),
    [results]
  );

  return (
    <div className="max-w-7xl mx-auto px-6 sm:px-10 py-8 space-y-6 pb-16">
      {/* Header */}
      <div className="il-search-meta">
        {(settings?.enableMovieSources !== false || scope === 'movie') &&
          <div role="group" aria-label="搜索范围">
            {[['all','全部'],['anime','动漫'],['movie','影视']].map(([id,label]) => (
              <button key={id} aria-pressed={scope === id}
                disabled={id === 'movie' && settings?.enableMovieSources === false}
                onClick={() => {
                  if (id === scope) return;
                  setSelectedSourceId('ALL');
                  onScopeChange?.(id);
                }}>{label}</button>
            ))}
          </div>}
        {totalHits > 0 && <span>{groupedAll.length} 部 · {totalHits} 条结果</span>}
      </div>

      <SourceFilter results={results} selected={selectedSourceId} select={setSelectedSourceId}
        label="去重聚合" count={groupedAll.length}/>

      {selectedSourceId === 'ALL' ? (
        groupedAll.length > 0 ? (
          <div className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
            {groupedAll.map((group) => {
              const uniqueNames = Array.from(
                new Set(group.matchedSources.map((m) => m.sourceName))
              );
              const badgeText =
                uniqueNames.length > 1
                  ? `${uniqueNames.length} 个片源`
                  : uniqueNames[0] || group.primaryItem.sourceName;
              const subtitleText =
                uniqueNames.length > 1
                  ? uniqueNames.join(' · ')
                  : group.remarks || group.primaryItem.sourceName;

              return (
                <AnimeCard
                  key={group.groupKey}
                  viewKey={group.groupKey}
                  title={group.title}
                  subtitle={subtitleText}
                  cover={group.cover}
                  badge={badgeText}
                  onClick={() =>
                    onSelectAnime({
                      ...group.primaryItem,
                      cover: group.cover || group.primaryItem.cover,
                      matchedSources: group.matchedSources,
                    })
                  }
                />
              );
            })}
          </div>
        ) : <NoMatches results={results} query={query} loading={loading} kind="影视"/>
      ) : singleSourceItems.length > 0 ? (
        <div className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
          {singleSourceItems.map((item, idx) => {
            const { key } = buildAnimeGroupInfo(item.title);
            const matchedGroup = groupByKeyMap.get(key);
            return (
              <AnimeCard
                key={`${item.sourceId}-${item.detailUrl}-${idx}`}
                viewKey={JSON.stringify([item.sourceId,item.detailUrl])}
                title={item.title}
                subtitle={item.remarks || item.sourceName}
                cover={item.cover}
                badge={item.sourceName}
                onClick={() =>
                  onSelectAnime({
                    ...item,
                    matchedSources: matchedGroup?.matchedSources || [item],
                  })
                }
              />
            );
          })}
        </div>
      ) : <NoMatches results={results} query={query} loading={loading} kind="影视" selected={selectedSourceId}/>}
    </div>
  );
}
