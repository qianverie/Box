import React, { useEffect, useMemo } from 'react';
import { usePageState } from '../core/ViewFrame.jsx';
import { failedSource, sourceReason } from '../core/navigation.mjs';
import { sortItemsByRelevance } from '../utils/animeGrouping.js';
import AnimeCard from './AnimeCard.jsx';

export function useSearchSource(results, loading) {
  const [saved, select] = usePageState('selectedSourceId', 'ALL');
  // A fast result from site B must never replace a choice of site A. Only
  // discard a saved filter when a completed, nonempty source list omits it.
  const selected = loading || !results.length || results.some(g => g.sourceId === saved) ? saved : 'ALL';
  useEffect(() => {
    if (saved !== selected) select('ALL');
  }, [saved, selected, select]);
  return [selected, select];
}

export function SourceFilter({ results, selected, select, count, label = '全部' }) {
  // Keep the current filter visible even when that source failed on refresh.
  // Other failed sources are listed in the disclosure below the search box.
  const choices = results.filter(group => group.items?.length || group.sourceId === selected);
  if (!choices.length || (choices.length < 2 && selected === 'ALL')) return null;
  return <div className="il-source-filter" role="group" aria-label="筛选来源">
    <button aria-pressed={selected === 'ALL'} onClick={() => select('ALL')}>{label} <span>{count}</span></button>
    {selected !== 'ALL' && !choices.some(g => g.sourceId === selected) &&
      <button disabled aria-pressed="true">等待所选来源</button>}
    {choices.map(group => <button key={group.sourceId} aria-pressed={selected === group.sourceId}
      onClick={() => select(group.sourceId)}>
      {group.sourceName} <span>{group.items.length}</span>
    </button>)}
  </div>;
}

export function NoMatches({ results, loading, query, kind, selected = 'ALL' }) {
  if (loading || !query || results.every(failedSource)) return null;
  const source = results.find(g => g.sourceId === selected);
  const noun = {影视:'片源', 小说:'书源', 漫画:'漫源'}[kind];
  return <div className="il-empty" role="status">
    {source ? '该' + noun + (failedSource(source) ? sourceReason(source) : '暂无结果')
      : results.some(failedSource) ? '可用来源中未找到匹配结果' : '没有找到匹配的' + kind}
  </div>;
}

export function ReadingSearchResults({ query, loading, results, sources, kind, open }) {
  const [selected, select] = useSearchSource(results, loading);
  const all = useMemo(() => {
    const priority = new Map(sources.map((s, i) => [s.id, s.priority ?? i + 1]));
    const items = results.flatMap(g => (g.items || []).map(item =>
      item.sourceId ? item : { ...item, sourceId:g.sourceId }));
    return sortItemsByRelevance(items, query, priority);
  }, [query, results, sources]);
  const visible = selected === 'ALL' ? all : all.filter(item => item.sourceId === selected);
  return <div className="max-w-7xl mx-auto px-6 sm:px-10 py-8 space-y-6 pb-16">
    <SourceFilter results={results} selected={selected} select={select} count={all.length}/>
    {visible.length > 0 ? (
      <div className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
        {visible.map(item => {
          const key = JSON.stringify([item.sourceId, item.detailUrl]);
          return <AnimeCard key={key} viewKey={key}
            title={item.title} subtitle={item.author || item.remarks || item.sourceName}
            cover={item.cover} badge={item.sourceName} onClick={() => open(item)}/>;
        })}
      </div>
    ) : <NoMatches results={results} loading={loading} query={query} kind={kind} selected={selected}/>}
  </div>;
}
