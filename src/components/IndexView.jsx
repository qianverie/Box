import { usePageState } from '../core/ViewFrame.jsx';
import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import AnimeCard from './AnimeCard.jsx';

const INDEX_GENRES = {
  anime: [
    'all',
    '日韩动漫',
    '国产动漫',
    '欧美动漫',
    '奇幻',
    '冒险',
    '战斗',
    '恋爱',
    '日常',
    '搞笑',
    '校园',
    '科幻',
    '悬疑',
    '治愈',
  ],
  movie: [
    'all',
    '动作片',
    '喜剧片',
    '爱情片',
    '科幻片',
    '悬疑片',
    '惊悚片',
    '恐怖片',
    '犯罪片',
    '剧情片',
    '战争片',
    '动画片',
    '记录片',
  ],
  series: ['all', '国产剧', '日剧', '韩剧', '欧美剧', '港剧', '台剧', '泰剧'],
  variety: ['all', '大陆综艺', '日韩综艺', '港台综艺', '欧美综艺'],
};

const INDEX_YEARS = [
  'all',
  '2026',
  '2025',
  '2024',
  '2023',
  '2022',
  '2021',
  '2020',
  '2019',
  '2018',
  '2017',
  '2016',
  '2015',
];

export default function IndexView({ settings, onOpenDirectItem }) {
  const [idxChannel, setIdxChannel] = usePageState('idxChannel', 'anime');
  const [idxGenre, setIdxGenre] = usePageState('idxGenre', 'all');
  const [idxYear, setIdxYear] = usePageState('idxYear', 'all');
  const [idxSort, setIdxSort] = usePageState('idxSort', 'latest');
  const [idxPage, setIdxPage] = usePageState('idxPage', 1);
  const [idxLoading, setIdxLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retry, reset] = useState(0);
  const [idxResult, setIdxResult] = useState({ items: [], total: 0, page: 1, pageCount: 1 });

  useEffect(() => {
    if (
      settings?.enableMovieSources === false &&
      ['movie', 'series', 'variety'].includes(idxChannel)
    ) {
      setIdxChannel('anime');
      setIdxGenre('all');
      setIdxPage(1);
    }
  }, [settings?.enableMovieSources]);

  useEffect(() => {
    let cancelled = false;
    setIdxLoading(true);
    setFailed(false);
    window.animeBox?.discover
      .index({
        channel: idxChannel,
        genre: idxGenre,
        year: idxYear,
        sort: idxSort,
        page: idxPage,
      })
      .then((res) => {
        if (cancelled) return;
        if (!Array.isArray(res?.items) || res.error) throw Error('索引读取失败');
        setIdxResult(res);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setIdxLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    retry,
    idxChannel,
    idxGenre,
    idxYear,
    idxSort,
    idxPage,
    settings?.enableMovieSources,
  ]);

  const channelOptions = [
    { id: 'anime', label: '动漫番剧' },
    ...(settings?.enableMovieSources !== false
      ? [
          { id: 'movie', label: '电影' },
          { id: 'series', label: '电视剧' },
          { id: 'variety', label: '综艺' },
        ]
      : []),
  ];

  const genreOptions = INDEX_GENRES[idxChannel] || ['all'];

  return (
    <div className="max-w-7xl mx-auto px-6 sm:px-10 py-8 space-y-6 pb-14">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">片库索引</h1>
        </div>
        <span className="text-xs text-zinc-400 font-mono">
          {idxLoading ? '索引查询中...' : failed ? '' : `共找到 ${idxResult.total || idxResult.items.length} 部`}
        </span>
      </div>

      {/* Filter Matrix */}
      <div className="il-filters rounded-2xl bg-white/[0.025] border border-white/[0.07] p-4 space-y-2.5 text-xs">
        <div className="flex items-start gap-3">
          <span className="text-zinc-500 w-9 shrink-0 py-1">频道</span>
          <div className="flex flex-wrap gap-1.5">
            {channelOptions.map((c) => (
              <button
                key={c.id}
                onClick={() => {
                  setIdxChannel(c.id);
                  setIdxGenre('all');
                  setIdxPage(1);
                }}
                className={`px-3 py-1 rounded-lg transition-colors cursor-pointer active:scale-[0.97] ${
                  idxChannel === c.id
                    ? 'bg-white/14 text-white border border-white/15 font-medium'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.05] border border-transparent'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-start gap-3">
          <span className="text-zinc-500 w-9 shrink-0 py-1">类型</span>
          <div className="flex flex-wrap gap-1.5">
            {genreOptions.map((g) => (
              <button
                key={g}
                onClick={() => {
                  setIdxGenre(g);
                  setIdxPage(1);
                }}
                className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer active:scale-[0.97] ${
                  idxGenre === g
                    ? 'bg-white/12 text-white border border-white/15 font-medium'
                    : 'text-zinc-400 hover:text-white hover:bg-white/[0.05] border border-transparent'
                }`}
              >
                {g === 'all' ? '全部' : g}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-start gap-3">
          <span className="text-zinc-500 w-9 shrink-0 py-1">年份</span>
          <div className="flex flex-wrap gap-1.5">
            {INDEX_YEARS.map((y) => (
              <button
                key={y}
                onClick={() => {
                  setIdxYear(y);
                  setIdxPage(1);
                }}
                className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer active:scale-[0.97] ${
                  idxYear === y
                    ? 'bg-white/12 text-white border border-white/15 font-medium'
                    : 'text-zinc-400 hover:text-white hover:bg-white/[0.05] border border-transparent'
                }`}
              >
                {y === 'all' ? '全部' : y}
              </button>
            ))}
          </div>
        </div>

        {idxChannel === 'anime' && (
          <div className="flex items-start gap-3">
            <span className="text-zinc-500 w-9 shrink-0 py-1">排序</span>
            <div className="flex flex-wrap gap-1.5">
              {[
                { id: 'latest', label: '最近更新' },
                { id: 'hits', label: '最多播放' },
              ].map((s) => (
                <button
                  key={s.id}
                  onClick={() => {
                    setIdxSort(s.id);
                    setIdxPage(1);
                  }}
                  className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer active:scale-[0.97] ${
                    idxSort === s.id
                      ? 'bg-white/12 text-white border border-white/15 font-medium'
                      : 'text-zinc-400 hover:text-white hover:bg-white/[0.05] border border-transparent'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Results */}
      {idxLoading ? (
        <div className="py-20 flex flex-col items-center justify-center gap-3 text-zinc-400">
          <Loader2 className="w-7 h-7 animate-spin text-zinc-300" />
          <span className="text-xs">正在按条件索引片库...</span>
        </div>
      ) : failed || (idxResult.partial && !idxResult.items?.length) ? (
        <div role="status" className="il-retry">片库暂时无法加载<button onClick={() => reset(n => n+1)}>重试</button></div>
      ) : idxResult.items?.length > 0 ? (
        <>
          <div className="anim-stagger grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {idxResult.items.map((item, idx) => (
              <AnimeCard
                key={`${item.sourceId}-${item.detailUrl}-${idx}`}
                viewKey={JSON.stringify([item.sourceId,item.detailUrl])}
                title={item.title}
                subtitle={item.remarks || item.sourceName}
                cover={item.cover}
                badge={item.sourceName}
                onClick={() => onOpenDirectItem(item)}
              />
            ))}
          </div>

          {idxResult.partial && <div role="status" className="il-retry">
            部分分类未能加载<button onClick={() => reset(n => n+1)}>重试</button>
          </div>}
          <div className="flex items-center justify-center gap-3 pt-4">
            <button
              disabled={idxPage <= 1 || idxLoading}
              onClick={() => setIdxPage((p) => Math.max(1, p - 1))}
              className="px-3.5 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-zinc-200 inline-flex items-center gap-1 disabled:opacity-35 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              上一页
            </button>
            <span className="text-xs text-zinc-400 font-mono">
              {idxPage} / {idxResult.pageCount || 1}
            </span>
            <button
              disabled={idxPage >= (idxResult.pageCount || 1) || idxLoading}
              onClick={() => setIdxPage((p) => p + 1)}
              className="px-3.5 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-zinc-200 inline-flex items-center gap-1 disabled:opacity-35 cursor-pointer"
            >
              下一页
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </>
      ) : (
        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-12 text-center text-xs text-zinc-400">
          没有符合条件的作品
        </div>
      )}
    </div>
  );
}
