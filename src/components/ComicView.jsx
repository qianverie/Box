import React, { useEffect, useState } from 'react';
import { BookOpen, Loader2, Plus, Search, Trash2, CheckCircle2, XCircle } from 'lucide-react';
import AnimeCard from './AnimeCard.jsx';
import { sortItemsByRelevance } from '../utils/animeGrouping.js';

export default function ComicView({
  subPage, // 'discover' | 'search' | 'library' | 'sources'
  searchQuery,
  searchLoading,
  searchResults,
  favorites,
  history,
  onOpenComic,
  onRemoveFavorite,
  onRemoveHistory,
}) {
  const [discover, setDiscover] = useState({ items: [] });
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [sources, setSources] = useState([]);
  const [selectedSourceId, setSelectedSourceId] = useState('ALL');
  const [libTab, setLibTab] = useState('history');

  const [ruleOpen, setRuleOpen] = useState(false);
  const [ruleDraft, setRuleDraft] = useState({ name: '', baseURL: '', searchURL: '', searchList: '', chapterSelector: '', imageSelector: '' });

  useEffect(() => {
    window.animeBox?.comic.sourcesList().then((s) => setSources(s || []));
  }, []);

  useEffect(() => {
    if (subPage !== 'discover') return;
    setDiscoverLoading(true);
    window.animeBox?.comic
      .discover()
      .then((res) => res && setDiscover(res))
      .finally(() => setDiscoverLoading(false));
  }, [subPage]);

  const comicFavs = favorites.filter((f) => f.mediaType === 'comic');
  const comicHist = history.filter((h) => h.mediaType === 'comic');

  if (subPage === 'discover') {
    return (
      <div className="max-w-7xl mx-auto px-6 sm:px-10 py-8 space-y-10 pb-16">
        <div className="flex items-end justify-between">
          <div>
            <p className="text-[11px] text-zinc-500 uppercase tracking-widest mb-1">Comic Library</p>
            <h1 className="text-2xl font-bold text-white flex items-center gap-2.5 tracking-tight">
              <BookOpen className="w-5 h-5 text-zinc-300" />
              热门漫画推荐
            </h1>
          </div>
        </div>

        {discoverLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="aspect-[2/3] rounded-2xl bg-white/[0.04] animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {discover.items.map((item, idx) => (
              <AnimeCard
                key={`${item.sourceId}-${item.detailUrl}-${idx}`}
                title={item.title}
                subtitle={item.remarks || item.sourceName}
                cover={item.cover}
                badge={item.sourceName}
                onClick={() => onOpenComic(item)}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  if (subPage === 'search') {
    const priorityMap = new Map();
    sources.forEach((s, idx) => priorityMap.set(s.id, s.priority ?? idx + 1));
    const allItems = sortItemsByRelevance(
      searchResults.flatMap((g) =>
        (g.items || []).map((item) => (item.sourceId ? item : { ...item, sourceId: g.sourceId }))
      ),
      searchQuery,
      priorityMap
    );
    const visibleItems =
      selectedSourceId === 'ALL'
        ? allItems
        : sortItemsByRelevance(
            searchResults.find((g) => g.sourceId === selectedSourceId)?.items || [],
            searchQuery,
            priorityMap
          );

    return (
      <div className="max-w-7xl mx-auto px-6 sm:px-10 py-8 space-y-6 pb-16">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="text-[11px] text-zinc-500 uppercase tracking-widest mb-1">Comic Search</p>
            <h1 className="text-2xl font-bold text-white flex items-center gap-2.5">
              <Search className="w-5 h-5 text-zinc-300" />
              {searchQuery ? `“${searchQuery}” 的漫画搜索结果` : '漫画聚合搜索'}
            </h1>
          </div>
        </div>

        {searchResults.length > 0 && (
          <div className="p-3 rounded-2xl bg-[#111218]/90 border border-white/[0.06] flex flex-wrap gap-1.5">
            <button
              onClick={() => setSelectedSourceId('ALL')}
              className={`px-3 py-1.5 rounded-lg text-xs border cursor-pointer ${
                selectedSourceId === 'ALL'
                  ? 'bg-white/[0.13] border-white/20 text-white font-medium'
                  : 'bg-white/[0.03] border-white/[0.06] text-zinc-400'
              }`}
            >
              全部 ({allItems.length})
            </button>
            {searchResults.map((grp) => (
              <button
                key={grp.sourceId}
                onClick={() => setSelectedSourceId(grp.sourceId)}
                className={`px-3 py-1.5 rounded-lg text-xs border inline-flex items-center gap-1.5 cursor-pointer ${
                  selectedSourceId === grp.sourceId
                    ? 'bg-white/[0.13] border-white/20 text-white'
                    : 'bg-white/[0.03] border-white/[0.06] text-zinc-400'
                }`}
              >
                {grp.error ? (
                  <XCircle className="w-3.5 h-3.5 text-rose-400" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                )}
                <span>{grp.sourceName}</span>
                <span className="opacity-60">({grp.items?.length || 0})</span>
              </button>
            ))}
          </div>
        )}

        {searchLoading ? (
          <div className="py-24 flex flex-col items-center gap-3 text-zinc-400">
            <Loader2 className="w-7 h-7 animate-spin text-white" />
            <span className="text-xs">正在检索全部启用漫画源...</span>
          </div>
        ) : visibleItems.length > 0 ? (
          <div className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {visibleItems.map((item, idx) => (
              <AnimeCard
                key={`${item.sourceId}-${item.detailUrl}-${idx}`}
                title={item.title}
                subtitle={item.remarks || item.sourceName}
                cover={item.cover}
                badge={item.sourceName}
                onClick={() => onOpenComic(item)}
              />
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-14 text-center text-sm text-zinc-500">
            在顶部搜索框输入漫画名称（如“葬送的芙莉莲”或“海贼王”）即可跨源搜索。
          </div>
        )}
      </div>
    );
  }

  if (subPage === 'library') {
    const list = libTab === 'history' ? comicHist : comicFavs;
    return (
      <div className="max-w-7xl mx-auto px-6 sm:px-10 py-8 space-y-6 pb-16">
        <div className="flex items-end justify-between">
          <div>
            <p className="text-[11px] text-zinc-500 uppercase tracking-widest mb-1">Comic Shelf</p>
            <h1 className="text-2xl font-bold text-white">漫画书架与阅读记录</h1>
          </div>
          <div className="inline-flex p-1 rounded-xl bg-white/[0.03] border border-white/[0.06]">
            {[
              { id: 'history', label: `最近阅读 (${comicHist.length})` },
              { id: 'fav', label: `追漫收藏 (${comicFavs.length})` },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setLibTab(t.id)}
                className={`px-3.5 py-1.5 rounded-lg text-xs cursor-pointer ${
                  libTab === t.id ? 'bg-white/[0.12] text-white font-medium' : 'text-zinc-400'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {list.length > 0 ? (
          <div key={libTab} className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {list.map((item) => (
              <AnimeCard
                key={item.key}
                title={item.title}
                subtitle={`${item.sourceName} · ${item.episodeName || ''}`}
                cover={item.cover}
                badge={item.sourceName}
                progressText={
                  libTab === 'history'
                    ? `${item.episodeName || ''} · 第 ${(item.pageIndex || 0) + 1} 页`
                    : undefined
                }
                progressPercent={
                  libTab === 'history' && item.duration > 0
                    ? Math.round(((item.pageIndex + 1) / item.duration) * 100)
                    : undefined
                }
                onClick={() =>
                  onOpenComic(item, libTab === 'history' ? { chapterIndex: item.chapterIndex, pageIndex: item.pageIndex } : null)
                }
                actionSlot={
                  <button
                    onClick={() => (libTab === 'history' ? onRemoveHistory(item.key) : onRemoveFavorite(item.key))}
                    className="p-1.5 rounded-lg bg-black/70 hover:bg-rose-500/85 text-zinc-200 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                }
              />
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-14 text-center text-sm text-zinc-500">
            {libTab === 'history' ? '还没有漫画阅读记录' : '书架里还没有收藏漫画'}
          </div>
        )}
      </div>
    );
  }

  // Sources manager
  return (
    <div className="max-w-6xl mx-auto px-6 sm:px-10 py-8 space-y-6 pb-16">
      <div className="flex items-end justify-between">
        <div>
          <p className="text-[11px] text-zinc-500 uppercase tracking-widest mb-1">Comic Sources</p>
          <h1 className="text-2xl font-bold text-white">漫画源管理与规则导入</h1>
        </div>
        <button
          onClick={() => setRuleOpen((v) => !v)}
          className="px-4 py-2 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          新增自定义图源
        </button>
      </div>

      {ruleOpen && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!ruleDraft.name || !ruleDraft.baseURL || !ruleDraft.searchURL) return;
            const custom = {
              id: `comic-custom-${Date.now()}`,
              ...ruleDraft,
              tag: '自定义图源',
              category: 'comic',
              mode: 'custom',
              enabled: true,
              priority: 50 + sources.length,
            };
            const next = await window.animeBox.comic.sourcesSave([...sources, custom]);
            setSources(next);
            setRuleOpen(false);
          }}
          className="rounded-2xl border border-white/[0.1] bg-[#111218] p-5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs"
        >
          <input
            value={ruleDraft.name}
            onChange={(e) => setRuleDraft((d) => ({ ...d, name: e.target.value }))}
            placeholder="源名称"
            className="h-9 px-3 rounded-xl bg-[#07080c] border border-white/[0.08] text-white"
          />
          <input
            value={ruleDraft.baseURL}
            onChange={(e) => setRuleDraft((d) => ({ ...d, baseURL: e.target.value }))}
            placeholder="站点根网址 https://..."
            className="h-9 px-3 rounded-xl bg-[#07080c] border border-white/[0.08] text-white"
          />
          <input
            value={ruleDraft.searchURL}
            onChange={(e) => setRuleDraft((d) => ({ ...d, searchURL: e.target.value }))}
            placeholder="搜索 URL（用 @keyword 占位）"
            className="h-9 px-3 rounded-xl bg-[#07080c] border border-white/[0.08] text-white sm:col-span-2"
          />
          <input
            value={ruleDraft.searchList}
            onChange={(e) => setRuleDraft((d) => ({ ...d, searchList: e.target.value }))}
            placeholder="列表选择器（如 .mh-item）"
            className="h-9 px-3 rounded-xl bg-[#07080c] border border-white/[0.08] text-white"
          />
          <input
            value={ruleDraft.chapterSelector}
            onChange={(e) => setRuleDraft((d) => ({ ...d, chapterSelector: e.target.value }))}
            placeholder="章节链接选择器（如 #chapters a）"
            className="h-9 px-3 rounded-xl bg-[#07080c] border border-white/[0.08] text-white"
          />
          <input
            value={ruleDraft.imageSelector}
            onChange={(e) => setRuleDraft((d) => ({ ...d, imageSelector: e.target.value }))}
            placeholder="漫画图片选择器（如 .comic-img img）"
            className="h-9 px-3 rounded-xl bg-[#07080c] border border-white/[0.08] text-white sm:col-span-2"
          />
          <div className="sm:col-span-2 flex justify-end gap-2">
            <button type="button" onClick={() => setRuleOpen(false)} className="px-3 py-1.5 rounded-lg bg-white/[0.06] text-zinc-300 cursor-pointer">取消</button>
            <button type="submit" className="px-4 py-1.5 rounded-lg bg-white text-black font-semibold cursor-pointer">保存规则</button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {sources.map((src) => {
          const enabled = src.enabled !== false;
          return (
            <div
              key={src.id}
              className={`rounded-2xl border p-4 flex items-center justify-between gap-4 ${
                enabled ? 'border-white/[0.08] bg-[#111218]/90' : 'border-white/[0.04] bg-[#111218]/40 opacity-60'
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-white">{src.name}</span>
                  <span className="px-2 py-0.5 rounded bg-white/[0.06] text-[10px] text-zinc-300">{src.tag}</span>
                </div>
                <div className="text-xs text-zinc-500 font-mono truncate mt-1">{src.baseURL}</div>
              </div>
              <button
                onClick={async () => {
                  const next = sources.map((s) => (s.id === src.id ? { ...s, enabled: !enabled } : s));
                  setSources(await window.animeBox.comic.sourcesSave(next));
                }}
                className={`w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer ${
                  enabled ? 'bg-emerald-500' : 'bg-white/[0.14]'
                }`}
              >
                <div className={`w-5 h-5 rounded-full bg-white transition-transform ${enabled ? 'translate-x-5' : 'translate-x-0'}`} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
