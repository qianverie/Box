import { usePageState } from '../core/ViewFrame.jsx';
import React, { useEffect, useMemo } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  XCircle,
} from 'lucide-react';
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
  const [savedSourceId, setSelectedSourceId] = usePageState('selectedSourceId', 'ALL');
  const selectedSourceId = results.some(g => g.sourceId === savedSourceId) ? savedSourceId : 'ALL';
  const hasSourceList = !loading && results.length > 0;
  useEffect(() => {
    if (hasSourceList && savedSourceId !== selectedSourceId) setSelectedSourceId('ALL');
  }, [hasSourceList, savedSourceId, selectedSourceId, setSelectedSourceId]);

  const { sourceMap, priorityMap } = useMemo(() => {
    const sMap = new Map();
    const pMap = new Map();
    sources.forEach((s, idx) => {
      sMap.set(s.id, s);
      pMap.set(s.id, s.priority ?? idx + 1);
    });
    return { sourceMap: sMap, priorityMap: pMap };
  }, [sources]);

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
        {!loading && query && <span>{groupedAll.length} 部 · {results.length} 个片源 · {totalHits} 条结果</span>}
      </div>

      {/* Source Status Bar */}
      {results.length > 0 && (
        <div className="p-3 rounded-2xl bg-[#111218]/90 border border-white/[0.06] flex flex-wrap gap-1.5">
          <button
            onClick={() => setSelectedSourceId('ALL')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
              selectedSourceId === 'ALL'
                ? 'bg-white/[0.13] border-white/20 text-white'
                : 'bg-white/[0.03] border-white/[0.06] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.07]'
            }`}
          >
            去重聚合 ({groupedAll.length})
          </button>

          {results.map((group) => {
            const srcMeta = sourceMap.get(group.sourceId);
            const active = selectedSourceId === group.sourceId;
            return (
              <div
                key={group.sourceId}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs border transition-colors ${
                  active
                    ? 'bg-white/[0.13] border-white/20 text-white'
                    : 'bg-white/[0.02] border-white/[0.06] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <button
                  onClick={() => setSelectedSourceId(group.sourceId)}
                  className="inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {group.blocked ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                  ) : group.error ? (
                    <XCircle className="w-3.5 h-3.5 text-rose-400" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  )}
                  <span>{group.sourceName}</span>
                  <span className="opacity-60">({group.items?.length || 0})</span>
                </button>

                {(group.blocked || group.error) && srcMeta && (
                  <button
                    onClick={() =>
                      window.animeBox?.browser.openSiteWindow(
                        srcMeta.searchURL
                          ? srcMeta.searchURL.replace('@keyword', encodeURIComponent(query))
                          : srcMeta.baseURL,
                        `${group.sourceName} - 原站验证/访问`
                      )
                    }
                    className="ml-1 px-1.5 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/30 text-amber-300 text-[10px] inline-flex items-center gap-1 cursor-pointer"
                    title={group.error || '打开原站'}
                  >
                    <ExternalLink className="w-2.5 h-2.5" />
                    原站
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Results */}
      {loading ? (
        <div className="flex flex-col items-center justify-center py-24 gap-3 text-zinc-400">
          <Loader2 className="w-7 h-7 animate-spin text-zinc-200" />
          <p className="text-sm">正在搜索…</p>
        </div>
      ) : selectedSourceId === 'ALL' ? (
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
        ) : query && !results.every(r => r.error || r.blocked) ? (
          <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-14 text-center space-y-2">
            <p className="text-zinc-200 font-medium">{results.some(r => r.error || r.blocked) ? '可用片源中未找到匹配结果' : '没有找到匹配的影视'}</p>
          </div>
        ) : null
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
      ) : (
        <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-14 text-center text-sm text-zinc-500">
          {results.find(r => r.sourceId === selectedSourceId)?.blocked ? '该片源需要验证' :
            results.find(r => r.sourceId === selectedSourceId)?.error ? '该片源暂时不可用' : '该片源暂无结果'}
        </div>
      )}
    </div>
  );
}
