import { usePageState } from '../core/ViewFrame.jsx';
import React, { useMemo } from 'react';
import { Bookmark, Clock, Trash2, RefreshCw, Sparkles } from 'lucide-react';
import AnimeCard from './AnimeCard.jsx';

const STATUS_TABS = [
  { id: 'history', label: '观看历史' },
  { id: 'all', label: '全部收藏' },
  { id: 'watching', label: '正在追' },
  { id: 'unconfirmed', label: '未确认' },
  { id: 'wish', label: '想看' },
  { id: 'completed', label: '已看完' },
];

const STATUS_LABEL = {
  watching: '在看',
  wish: '想看',
  completed: '已看完',
};

function formatTime(sec) {
  if (!sec || !Number.isFinite(sec)) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function LibraryView({
  favorites: rawFavorites,
  history: rawHistory,
  checkingUpdates,
  updateSummary,
  onCheckUpdates,
  onOpenFavorite,
  onRemoveFavorite,
  onResumeHistory,
  onRemoveHistory,
  onMigrate,
  onClearHistory,
}) {
  const [tab, setTab] = usePageState('tab', 'history');

  const favorites = useMemo(
    () => (rawFavorites || []).filter((f) => !f.mediaType || f.mediaType === 'video'),
    [rawFavorites]
  );
  const history = useMemo(
    () => (rawHistory || []).filter((h) => !h.mediaType || h.mediaType === 'video'),
    [rawHistory]
  );

  const filteredFavorites = useMemo(() => {
    if (tab === 'all') return favorites;
    if (tab === 'unconfirmed') return favorites.filter(f => f.checkError && (f.status || 'watching') === 'watching');
    return favorites.filter((f) => (f.status || 'watching') === tab);
  }, [favorites, tab]);

  const newUpdatesCount = useMemo(
    () => favorites.filter((f) => f.hasNewEpisode).length,
    [favorites]
  );

  return (
    <div className="max-w-7xl mx-auto px-6 sm:px-10 py-8 space-y-6 pb-16">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2.5 tracking-tight">
            {tab === 'history' ? (
              <Clock className="w-5 h-5 text-zinc-300" />
            ) : (
              <Bookmark className="w-5 h-5 text-zinc-300" />
            )}
            追番架与观看历史
          </h1>
          <p className="text-xs text-zinc-400 mt-1.5">
            收藏追番 {favorites.length} 部
            {newUpdatesCount > 0 && (
              <span className="text-rose-400 font-medium">（有新集 {newUpdatesCount} 部）</span>
            )}
            · 观看记录 {history.length} 条
            {updateSummary ? ` · ${updateSummary}` : ''}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {favorites.length > 0 && (
            <button
              onClick={onCheckUpdates}
              disabled={checkingUpdates}
              className="h-9 inline-flex items-center gap-1.5 px-4 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdates ? 'animate-spin' : ''}`} />
              {checkingUpdates ? '检测更新中...' : '检查在追更新'}
            </button>
          )}

          {tab === 'history' && history.length > 0 && (
            <button
              onClick={onClearHistory}
              className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-xs font-medium text-rose-300 cursor-pointer transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              清空影视历史
            </button>
          )}
        </div>
      </div>

      {/* Tabs - Segmented Control */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-white/[0.03] border border-white/[0.06]">
        {STATUS_TABS.map((t) => {
          const count =
            t.id === 'history'
              ? history.length
              : t.id === 'all'
              ? favorites.length
              : t.id === 'unconfirmed' ? favorites.filter(f => f.checkError && (f.status || 'watching') === 'watching').length
              : favorites.filter((f) => (f.status || 'watching') === t.id).length;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                tab === t.id
                  ? 'bg-white/[0.12] text-white shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]'
              }`}
            >
              {t.label} <span className="opacity-60">({count})</span>
            </button>
          );
        })}
      </div>

      {/* Content */}
      {tab === 'history' ? (
        history.length > 0 ? (
          <div className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
            {history.map((item) => {
              const pct =
                item.duration > 0 ? Math.round((item.currentTime / item.duration) * 100) : 10;
              return (
                <AnimeCard
                  key={item.key}
                  viewKey={item.key}
                  title={item.title}
                  subtitle={`${item.sourceName} · ${item.roadName || '默认线路'}`}
                  cover={item.cover}
                  badge={item.sourceName}
                  progressText={`${item.episodeName} · ${formatTime(item.currentTime)}`}
                  progressPercent={pct}
                  onClick={() => onResumeHistory(item)}
                  actionSlot={
                    <div className="flex gap-1 items-center">
                      <button className="bg-black/80 text-white rounded-lg px-2 py-1 text-xs hover:bg-emerald-700 cursor-pointer" onClick={() => onMigrate(item)}>换源</button>
                      <button
                        onClick={() => onRemoveHistory(item.key)}
                        className="p-1.5 rounded-lg bg-black/70 hover:bg-rose-500/85 text-zinc-200 hover:text-white transition-colors cursor-pointer"
                        title="删除此记录"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  }
                />
              );
            })}
          </div>
        ) : (
          <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-14 text-center text-sm text-zinc-500">
            暂无观看记录
          </div>
        )
      ) : filteredFavorites.length > 0 ? (
        <div className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
          {filteredFavorites.map((item) => (
            <AnimeCard
              key={item.key}
              viewKey={item.key}
              title={item.title}
              subtitle={
                item.checkError ? <span className="text-amber-300" title={item.checkError}>{item.checkError}</span> : item.latestEpisode
                  ? `${item.updateVia ? '备用 · ' + item.updateVia : item.sourceName} · 更新至 ${item.latestEpisode}`
                  : `${item.sourceName} · ${STATUS_LABEL[item.status] || '在看'}`
              }
              cover={item.cover}
              badge={
                item.hasNewEpisode ? (
                  <span className="inline-flex items-center gap-1 text-rose-300 font-semibold">
                    <Sparkles className="w-3 h-3 text-rose-400" />
                    有新集
                  </span>
                ) : (
                  item.sourceName
                )
              }
              onClick={() => onOpenFavorite(item)}
              actionSlot={
                <div className="flex gap-1 items-center">
                  <button className="bg-black/80 text-white rounded-lg px-2 py-1 text-xs hover:bg-emerald-700 cursor-pointer" onClick={() => onMigrate(item)}>换源</button>
                  <button
                    onClick={() => onRemoveFavorite(item.key)}
                    className="p-1.5 rounded-lg bg-black/70 hover:bg-rose-500/85 text-zinc-200 hover:text-white transition-colors cursor-pointer"
                    title="移出追番架"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              }
            />
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-14 text-center text-sm text-zinc-500">
          当前分组暂无收藏条目。
        </div>
      )}
    </div>
  );
}
