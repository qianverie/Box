import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  Search,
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
  onRetrySearch,
}) {
  const [selectedSourceId, setSelectedSourceId] = useState('ALL');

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
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-[11px] text-zinc-500 uppercase tracking-widest mb-1">Federated Search</p>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2.5 tracking-tight">
            <Search className="w-5 h-5 text-zinc-300" />
            {query ? `“${query}” 的聚合搜索结果` : '全源聚合搜索'}
          </h1>
          <p className="text-xs text-zinc-400 mt-1.5">
            {loading
              ? '正在并发检索所有已启用片源并合并同名同季条目...'
              : `已合并为 ${groupedAll.length} 部条目（来自 ${results.length} 个片源共 ${totalHits} 条命中，进入播放页可自动测速或切换来源）`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-white/[0.03] border border-white/[0.06]">
            {[
              { id: 'all', label: '动漫+影视' },
              { id: 'anime', label: '只看动漫' },
              ...(settings?.enableMovieSources !== false ? [{ id: 'movie', label: '只看影视' }] : []),
            ].map((item) => (
              <button
                key={item.id}
                onClick={() => {
                  setSelectedSourceId('ALL');
                  onScopeChange?.(item.id);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  scope === item.id
                    ? 'bg-white/[0.12] text-white'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {query && (
            <button
              onClick={() => onRetrySearch(query, scope)}
              disabled={loading}
              className="h-9 px-3.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-zinc-200 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? '检索中' : '重新检索'}</span>
            </button>
          )}
        </div>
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
          <p className="text-sm">正在多线程并发检索各片源，请稍候...</p>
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
        ) : query ? (
          <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-14 text-center space-y-2">
            <p className="text-zinc-200 font-medium">当前筛选下暂无命中结果</p>
            <p className="text-xs text-zinc-500">
              如果部分站点提示需要验证，可点击上方片源栏里的「原站」完成验证后重搜，或切换至其他启用片源。
            </p>
          </div>
        ) : (
          <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-14 text-center text-sm text-zinc-500">
            在顶部搜索栏输入作品名称（按 Ctrl+K 聚焦）即可开始多源聚合搜索。
          </div>
        )
      ) : singleSourceItems.length > 0 ? (
        <div className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
          {singleSourceItems.map((item, idx) => {
            const { key } = buildAnimeGroupInfo(item.title);
            const matchedGroup = groupByKeyMap.get(key);
            return (
              <AnimeCard
                key={`${item.sourceId}-${item.detailUrl}-${idx}`}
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
          该片源下暂无命中条目，请切换回「去重聚合」查看其他片源。
        </div>
      )}
    </div>
  );
}
