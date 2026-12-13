import React, { useEffect, useState } from 'react';
import { BookText, Loader2, Plus, Search, Trash2, CheckCircle2, XCircle } from 'lucide-react';
import AnimeCard from './AnimeCard.jsx';
import { sortItemsByRelevance } from '../utils/animeGrouping.js';

export default function NovelView({
  subPage, // 'discover' | 'search' | 'library' | 'sources'
  settings,
  searchQuery,
  searchLoading,
  searchResults,
  favorites,
  history,
  onOpenNovel,
  onRemoveFavorite,
  onRemoveHistory,
}) {
  const [discoverItems, setDiscoverItems] = useState([]);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [sources, setSources] = useState([]);
  const [selectedSourceId, setSelectedSourceId] = useState('ALL');
  const [libTab, setLibTab] = useState('history');

  const [legadoOpen, setLegadoOpen] = useState(false);
  const [legadoJson, setLegadoJson] = useState('');
  const [legadoMsg, setLegadoMsg] = useState('');

  useEffect(() => {
    window.animeBox?.novel.sourcesList().then((s) => setSources(s || []));
  }, []);

  useEffect(() => {
    if (subPage !== 'discover') return;
    setDiscoverLoading(true);
    window.animeBox?.novel
      .discover()
      .then((res) => setDiscoverItems(res?.items || []))
      .finally(() => setDiscoverLoading(false));
  }, [subPage]);

  const novelFavs = favorites.filter((f) => f.mediaType === 'novel');
  const novelHist = history.filter((h) => h.mediaType === 'novel');

  if (subPage === 'discover') {
    return (
      <div className="max-w-7xl mx-auto px-6 sm:px-10 py-8 space-y-8 pb-16">
        <div>
          <p className="text-[11px] text-zinc-500 uppercase tracking-widest mb-1">Light Novel & Fiction</p>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2.5 tracking-tight">
            <BookText className="w-5 h-5 text-zinc-300" />
            精选小说与轻小说推荐
          </h1>
        </div>

        {discoverLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="aspect-[2/3] rounded-2xl bg-white/[0.04] animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {discoverItems.map((item, idx) => (
              <AnimeCard
                key={`${item.sourceId}-${item.detailUrl}-${idx}`}
                title={item.title}
                subtitle={item.remarks || item.sourceName}
                cover={item.cover}
                badge={item.sourceName}
                onClick={() => onOpenNovel(item)}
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
        <div>
          <p className="text-[11px] text-zinc-500 uppercase tracking-widest mb-1">Novel Search</p>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2.5">
            <Search className="w-5 h-5 text-zinc-300" />
            {searchQuery ? `“${searchQuery}” 的书源搜索结果` : '多源小说检索'}
          </h1>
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
            <span className="text-xs">正在检索书源...</span>
          </div>
        ) : visibleItems.length > 0 ? (
          <div className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {visibleItems.map((item, idx) => (
              <AnimeCard
                key={`${item.sourceId}-${item.detailUrl}-${idx}`}
                title={item.title}
                subtitle={item.author || item.remarks || item.sourceName}
                cover={item.cover}
                badge={item.sourceName}
                onClick={() => onOpenNovel(item)}
              />
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-14 text-center text-sm text-zinc-500">
            在顶部搜索框输入书名（如“诡秘”、“苗疆”）开始检索。
          </div>
        )}
      </div>
    );
  }

  if (subPage === 'library') {
    const list = libTab === 'history' ? novelHist : novelFavs;
    return (
      <div className="max-w-7xl mx-auto px-6 sm:px-10 py-8 space-y-6 pb-16">
        <div className="flex items-end justify-between">
          <div>
            <p className="text-[11px] text-zinc-500 uppercase tracking-widest mb-1">Novel Shelf</p>
            <h1 className="text-2xl font-bold text-white">小说书架与阅读进度</h1>
          </div>
          <div className="inline-flex p-1 rounded-xl bg-white/[0.03] border border-white/[0.06]">
            {[
              { id: 'history', label: `最近阅读 (${novelHist.length})` },
              { id: 'fav', label: `书架收藏 (${novelFavs.length})` },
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
                progressText={libTab === 'history' ? item.episodeName : undefined}
                progressPercent={
                  libTab === 'history' && item.duration > 0
                    ? Math.round((item.currentTime / item.duration) * 100)
                    : undefined
                }
                onClick={() =>
                  onOpenNovel(item, libTab === 'history' ? { chapterIndex: item.chapterIndex } : null)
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
            书架为空，去发现或搜一本书开始阅读吧。
          </div>
        )}
      </div>
    );
  }

  // Novel Sources + Legado Import
  return (
    <div className="max-w-6xl mx-auto px-6 sm:px-10 py-8 space-y-6 pb-16">
      <div className="flex items-end justify-between">
        <div>
          <p className="text-[11px] text-zinc-500 uppercase tracking-widest mb-1">Legado Compatible</p>
          <h1 className="text-2xl font-bold text-white">小说书源管理与 Legado JSON 导入</h1>
        </div>
        <button
          onClick={() => setLegadoOpen((v) => !v)}
          className="px-4 py-2 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          导入 Legado 书源 JSON
        </button>
      </div>

      {legadoOpen && (
        <div className="rounded-2xl border border-white/[0.1] bg-[#111218] p-5 space-y-3 text-xs">
          <div className="text-zinc-300 font-semibold">
            粘贴开源阅读 (Legado) BookSource JSON（支持单个对象或数组）
          </div>
          <textarea
            value={legadoJson}
            onChange={(e) => setLegadoJson(e.target.value)}
            rows={5}
            placeholder='[{"bookSourceName":"示例书源","bookSourceUrl":"https://...","searchUrl":"/search?q={{key}}","ruleSearch":{"bookList":"...","name":"...","bookUrl":"..."},"ruleToc":{...},"ruleContent":{...}}]'
            className="w-full rounded-xl bg-[#07080c] border border-white/[0.08] p-3 font-mono text-zinc-200 focus:outline-none"
          />
          {legadoMsg && <div className="text-amber-300">{legadoMsg}</div>}
          <div className="flex justify-end gap-2">
            <button onClick={() => setLegadoOpen(false)} className="px-3 py-1.5 rounded-lg bg-white/[0.06] text-zinc-300 cursor-pointer">取消</button>
            <button
              onClick={async () => {
                setLegadoMsg('');
                try {
                  const res = await window.animeBox.novel.importLegado(legadoJson);
                  setSources(res.sources || []);
                  setLegadoJson('');
                  setLegadoOpen(false);
                } catch (err) {
                  setLegadoMsg(err.message || '导入失败');
                }
              }}
              className="px-4 py-1.5 rounded-lg bg-white text-black font-semibold cursor-pointer"
            >
              确认解析导入
            </button>
          </div>
        </div>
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
                  setSources(await window.animeBox.novel.sourcesSave(next));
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
