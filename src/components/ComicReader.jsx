import { useHandoff } from '../core/useWorkspace';
import { loadReadingDirectory, locateReadingChapter, readingMetadata, readingVersion } from '../core/readingWorks.mjs';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Columns,
  Download,
  Loader2,
  Rows,
  ArrowUpDown,
  Maximize2,
  AlertTriangle,
} from 'lucide-react';
import CrossMediaBar from './CrossMediaBar.jsx';
import ChapterTickRail from './ChapterTickRail.jsx';

function pageErrorMessage(result) {
  const counts = String(result?.errorReason || '').match(/(\d{1,6})\s*\/\s*(\d{1,6})\s*页/);
  return counts ? `本话图片不完整，已加载 ${counts[1]} / ${counts[2]} 页，请重试` : '本话图片加载失败，请重试';
}

function hasCompletePages(result) {
  return result?.ok && result.pages?.length > 0 &&
    (result.expectedPages == null || result.pages.length === result.expectedPages);
}

export default function ComicReader({
  comicItem,
  moreCandidates,
  initialContext,
  favorites,
  settings,
  onBack,
  onToggleFavorite,
  onSaveHistory,
  onUpdateSettings,
  onJumpCrossMedia,
}) {
  const [detail, setDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(true);
  const [detailError, setDetailError] = useState('');
  const [detailAttempt, setDetailAttempt] = useState(0);
  const [chapterIndex, setChapterIndex] = useState(initialContext?.chapterIndex || 0);
  const [pageIndex, setPageIndex] = useState(initialContext?.pageIndex || 0);

  const [pages, setPages] = useState([]);
  const [loadingPages, setLoadingPages] = useState(false);
  const [pageError, setPageError] = useState('');
  const [pageAttempt, setPageAttempt] = useState(0);
  const [reverseOrder, setReverseOrder] = useState(false);
  const [tocQuery, setTocQuery] = useState('');
  const [tocRangeIdx, setTocRangeIdx] = useState(0);
  const [dlToast, setDlToast] = useState('');

  const transferred = useHandoff(() => ({
    context:currentChapter ? { chapterIndex, pageIndex, episodeName:currentChapter.name,
      readingVersion:readingVersion(comicItem, detail) } : initialContext,
    detail, pages:loadedChapter.current?.url === currentChapter?.url && loadedChapter.current?.pages === pages ? pages : null,
    readMode, doublePage, rtlFlip, widthPx,
  }));
  const [readMode, setReadMode] = useState(transferred?.readMode || settings?.comicReadMode || 'strip'); // strip | page
  const [doublePage, setDoublePage] = useState(transferred?.doublePage ?? Boolean(settings?.comicDoublePage));
  const [rtlFlip, setRtlFlip] = useState(transferred?.rtlFlip ?? true);
  const [widthPx, setWidthPx] = useState(transferred?.widthPx ?? 820);

  const prefetchCacheRef = useRef(new Map());
  const prefetchEnabled = useRef(false);
  useEffect(() => {
    const api = window.animeBox.cache;
    if (!api) { prefetchEnabled.current = true; return; }
    let initial = true;
    const off = api.onChanged(({cleared, updated, enabled}) => {
      if (updated === 'comic') { initial = false; prefetchEnabled.current = enabled; }
      if (cleared?.includes('comic') || !prefetchEnabled.current) prefetchCacheRef.current = new Map();
    });
    api.enabled('comic').then(value => { if (initial) prefetchEnabled.current = value; }).catch(()=>{});
    return () => { initial = false; off(); };
  }, []);
  const stripRef = useRef(null);
  const loadedChapter = useRef(null);
  const readerTopRef = useRef(null);
  const latestWrite = useRef(null);
  const historyWriter = useRef(onSaveHistory);
  useEffect(() => { historyWriter.current = onSaveHistory; }, [onSaveHistory]);

  const comicKey = `comic::${comicItem.sourceId}::${comicItem.detailUrl}`;
  const isFav = favorites.some((f) => f.key === comicKey);

  useEffect(() => {
    let cancelled = false;
    setLoadingDetail(true);
    setDetailError('');
    setDetail(null);

    (!detailAttempt && transferred?.detail ? Promise.resolve(transferred.detail)
      : loadReadingDirectory(window.animeBox.comic, comicItem, !!detailAttempt, () => cancelled, moreCandidates))
      .then((res) => {
        if (cancelled) return;
        if (!res?.chapters?.length) throw Error('目录暂不可用');
        setDetail(res);
        setTocQuery('');
        const index = locateReadingChapter(comicItem, res, initialContext);
        setChapterIndex(index);
        setPageIndex(index < 0 ? 0 : initialContext?.pageIndex || 0);
        setTocRangeIdx(Math.floor(Math.max(index, 0) / 200));
        if (index < 0) setDetailError('未能确认上次进度，请在目录中选择章节');
      })
      .catch(() => {
        if (!cancelled) setDetailError('目录暂不可用，请重试');
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });

    return () => {
      cancelled = true;
    };
  }, [comicItem.sourceId, comicItem.detailUrl, detailAttempt]);

  const chapters = detail?.chapters || [];
  const currentChapter = chapters[chapterIndex] || null;
  const metadata = useMemo(() => readingMetadata(comicItem, detail), [comicItem, detail]);

  const TOC_CHUNK = 200;
  const totalTocRanges = Math.max(1, Math.ceil(chapters.length / TOC_CHUNK));

  const displayedChapters = useMemo(() => {
    const q = tocQuery.trim().toLowerCase();
    const indexed = chapters.map((ch, idx) => ({ ch, idx }));
    if (q) {
      const matched = indexed.filter(({ ch }) => (ch.name || '').toLowerCase().includes(q));
      return reverseOrder ? [...matched].reverse() : matched;
    }
    const base = reverseOrder ? [...indexed].reverse() : indexed;
    if (base.length <= TOC_CHUNK) return base;
    const safeRange = Math.min(tocRangeIdx, Math.max(0, Math.ceil(base.length / TOC_CHUNK) - 1));
    return base.slice(safeRange * TOC_CHUNK, (safeRange + 1) * TOC_CHUNK);
  }, [chapters, reverseOrder, tocQuery, tocRangeIdx]);

  useEffect(() => {
    if (!currentChapter) return undefined;
    let cancelled = false;

    const load = async () => {
      loadedChapter.current = null;
      setPages([]);
      setLoadingPages(true);
      setPageError('');
      const pageSourceId = currentChapter.sourceId || detail?.resolvedSourceId || comicItem.sourceId;
      const cacheKey = `${pageSourceId}::${currentChapter.url}`;
      const prefetch = prefetchCacheRef.current;
      try {
        let res = !pageAttempt && transferred?.pages && chapterIndex === transferred.context?.chapterIndex
          ? {ok:true, pages:transferred.pages} : prefetchCacheRef.current.get(cacheKey);
        if (!res) {
          res = await window.animeBox.comic.pages(pageSourceId, currentChapter);
        }
        if (cancelled) return;
        if (!hasCompletePages(res)) {
          prefetchCacheRef.current.delete(cacheKey);
          setPages([]);
          setPageError(pageErrorMessage(res));
        } else {
          loadedChapter.current = { url: currentChapter.url, pages: res.pages };
          setPages(res.pages);
          setPageIndex(prev => Math.min(prev, res.pages.length - 1));
          // Silently prefetch next chapter pages
          const nextCh = chapters[chapterIndex + 1];
          if (nextCh && prefetchEnabled.current && prefetchCacheRef.current === prefetch) {
            const nextSrcId = nextCh.sourceId || pageSourceId;
            const nextKey = `${nextSrcId}::${nextCh.url}`;
            if (!prefetchCacheRef.current.has(nextKey)) {
              window.animeBox.comic
                .pages(nextSrcId, nextCh)
                .then((nres) => {
                  if (!cancelled && prefetchCacheRef.current === prefetch && hasCompletePages(nres)) {
                    const cache = prefetchCacheRef.current;
                    cache.set(nextKey, nres);
                    while (cache.size > 3) cache.delete(cache.keys().next().value);
                    nres.pages.slice(0, 3).forEach((p) => {
                      const img = new Image();
                      img.src = p.url;
                    });
                  }
                })
                .catch(() => {});
            }
          }
        }
      } catch {
        if (!cancelled) setPageError('本话图片加载失败，请重试');
      } finally {
        if (!cancelled) setLoadingPages(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [comicItem.sourceId, detail?.resolvedSourceId, currentChapter?.sourceId, currentChapter?.url, pageAttempt]);

  const savePosition = async record => {
    // Older page requests can settle after the latest one. Retry only the latest failure.
    const attempt = latestWrite.current = { record, failed: false };
    try {
      attempt.failed = (await historyWriter.current?.(record)) === false;
    } catch {
      attempt.failed = true;
    }
  };

  useEffect(() => {
    const retry = () => {
      const last = latestWrite.current;
      if (last?.failed && last.record.key === comicKey) void savePosition(last.record);
    };
    window.addEventListener('pagehide', retry);
    return () => {
      window.removeEventListener('pagehide', retry);
      retry();
    };
  }, [comicKey]);

  // Preload next 5 images around current pageIndex
  useEffect(() => {
    if (!pages.length || loadedChapter.current?.url !== currentChapter?.url || loadedChapter.current?.pages !== pages) return;
    pages.slice(pageIndex + 1, pageIndex + 6).forEach((p) => {
      const img = new Image();
      img.src = p.url;
    });

    if (currentChapter) {
      void savePosition({
        key: comicKey,
        mediaType: 'comic',
        title: detail?.title || comicItem.title,
        cover: comicItem.cover || detail?.cover,
        ...metadata,
        sourceId: comicItem.sourceId,
        sourceName: comicItem.sourceName,
        category: comicItem.category || 'comic',
        detailUrl: comicItem.detailUrl,
        chapterIndex,
        episodeName: currentChapter.name,
        pageIndex,
        currentTime: pageIndex + 1,
        duration: pages.length || 1,
      });
    }
  }, [pageIndex, pages, chapterIndex]);

  useEffect(() => {
    const strip = stripRef.current;
    const main = strip?.closest('main');
    if (!main || !pages.length || readMode !== 'strip') return;
    const images = [...strip.children];
    if (pageIndex > 0) images[pageIndex]?.scrollIntoView({block: 'start'});
    let frame;
    const track = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const line = main.getBoundingClientRect().top + main.clientHeight * 0.3;
        const visible = images.findIndex(img => img.getBoundingClientRect().bottom > line);
        if (visible >= 0) setPageIndex(visible);
      });
    };
    main.addEventListener('scroll', track);
    return () => { main.removeEventListener('scroll', track); cancelAnimationFrame(frame); };
  }, [pages, readMode]);

  const stepPage = (delta) => {
    const stride = doublePage ? 2 : 1;
    const next = pageIndex + delta * stride;
    if (next >= 0 && next < pages.length) {
      setPageIndex(next);
      readerTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (next >= pages.length && chapterIndex + 1 < chapters.length) {
      setChapterIndex(chapterIndex + 1);
      setPageIndex(0);
    } else if (next < 0 && chapterIndex > 0) {
      setChapterIndex(chapterIndex - 1);
      setPageIndex(0);
    }
  };

  useEffect(() => {
    if (readMode !== 'page' || !pages.length) return undefined;
    const onKey = (e) => {
      if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepPage(rtlFlip ? -1 : 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepPage(rtlFlip ? 1 : -1);
      } else if (e.key === ' ') {
        e.preventDefault();
        stepPage(1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [readMode, pageIndex, pages.length, doublePage, rtlFlip, chapterIndex, chapters.length]);

  const visibleSpread = useMemo(() => {
    if (!pages.length) return [];
    if (!doublePage) return [pages[pageIndex]].filter(Boolean);
    const pair = [pages[pageIndex], pages[pageIndex + 1]].filter(Boolean);
    return rtlFlip && pair.length === 2 ? [pair[1], pair[0]] : pair;
  }, [pages, pageIndex, doublePage, rtlFlip]);

  const handleDownloadChapter = async (format = 'cbz') => {
    if (!currentChapter) return;
    await window.animeBox?.downloads.comicChapter({
      comicTitle: detail?.title || comicItem.title,
      chapter: currentChapter,
      sourceId: currentChapter.sourceId || detail?.resolvedSourceId || comicItem.sourceId,
      format,
    });
    setDlToast(`已加入${format.toUpperCase()}缓存队列`);
    setTimeout(() => setDlToast(''), 2500);
  };

  return (
    <div ref={readerTopRef} className="max-w-6xl mx-auto px-6 py-6 space-y-6 pb-16">
      {/* Sticky Reader Toolbar */}
      <div className="sticky top-0 z-30 rounded-2xl border border-white/[0.08] bg-[#0b0c12]/90 backdrop-blur-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-zinc-200 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            返回
          </button>
          <div className="min-w-0">
            <h1 className="text-sm font-bold text-white truncate">{detail?.title || comicItem.title}</h1>
            <p className="text-[11px] text-zinc-400 truncate">
              {currentChapter?.name || (loadingDetail ? '加载中' : '目录')}
              {pages.length > 0 && readMode === 'page' ? ` (${pageIndex + 1} / ${pages.length})` : ''}
              {pages.length > 0 && readMode === 'strip' ? ` (共 ${pages.length} 页)` : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Mode Switch */}
          <div className="inline-flex items-center gap-0.5 p-0.5 rounded-xl bg-white/[0.04] border border-white/[0.07] text-xs">
            <button
              onClick={() => {
                setReadMode('strip');
                onUpdateSettings?.({ comicReadMode: 'strip' });
              }}
              className={`px-2.5 py-1 rounded-lg inline-flex items-center gap-1 cursor-pointer ${
                readMode === 'strip' ? 'bg-white text-black font-semibold' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Rows className="w-3.5 h-3.5" />
              条漫滚动
            </button>
            <button
              onClick={() => {
                setReadMode('page');
                onUpdateSettings?.({ comicReadMode: 'page' });
              }}
              className={`px-2.5 py-1 rounded-lg inline-flex items-center gap-1 cursor-pointer ${
                readMode === 'page' ? 'bg-white text-black font-semibold' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Columns className="w-3.5 h-3.5" />
              翻页模式
            </button>
          </div>

          {readMode === 'page' && (
            <>
              <button
                onClick={() => {
                  const next = !doublePage;
                  setDoublePage(next);
                  onUpdateSettings?.({ comicDoublePage: next });
                }}
                className={`px-2.5 py-1.5 rounded-xl border text-xs cursor-pointer ${
                  doublePage
                    ? 'bg-white/[0.14] border-white/25 text-white'
                    : 'bg-white/[0.04] border-white/[0.07] text-zinc-400'
                }`}
              >
                {doublePage ? '双页对开' : '单页'}
              </button>
              <button
                onClick={() => setRtlFlip((r) => !r)}
                className="px-2.5 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.07] text-xs text-zinc-300 cursor-pointer"
                title="切换日漫右开/国漫左开方向"
              >
                {rtlFlip ? '右→左 (日漫)' : '左→右'}
              </button>
            </>
          )}

          {readMode === 'strip' && (
            <button
              onClick={() => setWidthPx((w) => (w === 820 ? 1040 : w === 1040 ? 640 : 820))}
              className="px-2.5 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.07] text-xs text-zinc-300 inline-flex items-center gap-1 cursor-pointer"
            >
              <Maximize2 className="w-3 h-3" />
              宽度 {widthPx}px
            </button>
          )}

          <button
            onClick={() => handleDownloadChapter('cbz')}
            disabled={!pages.length}
            className="px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-zinc-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-default"
          >
            <Download className="w-3.5 h-3.5" />
            {dlToast || '缓存 CBZ'}
          </button>

          <button
            onClick={() =>
              onToggleFavorite({
                key: comicKey,
                mediaType: 'comic',
                title: detail?.title || comicItem.title,
                cover: comicItem.cover || detail?.cover,
                ...metadata,
                sourceId: comicItem.sourceId,
                sourceName: comicItem.sourceName,
                category: comicItem.category || 'comic',
                detailUrl: comicItem.detailUrl,
                latestEpisode: chapters[chapters.length - 1]?.name || '',
                totalEpisodes: chapters.length,
              })
            }
            className={`px-3 py-1.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
              isFav
                ? 'bg-emerald-500/20 border-emerald-500/35 text-emerald-200'
                : 'bg-white text-black hover:bg-zinc-200 border-transparent'
            }`}
          >
            <Bookmark className="w-3.5 h-3.5" />
            {isFav ? '已追漫' : '加入书架'}
          </button>
        </div>
      </div>

      {/* Main Reader Stage */}
      {loadingDetail || loadingPages ? (
        <div className="rounded-3xl border border-white/[0.06] bg-[#111218] py-28 flex flex-col items-center gap-3 text-zinc-400">
          <Loader2 className="w-7 h-7 animate-spin text-white" />
          <span role="status" className="text-xs">{loadingDetail ? '正在加载目录' : '正在加载图片'}</span>
        </div>
      ) : detailError || pageError ? (
        <div className="rounded-3xl border border-white/[0.06] bg-[#111218] py-20 px-6 flex flex-col items-center gap-4 text-center">
          <AlertTriangle className="w-8 h-8 text-amber-400" />
          <p role="alert" className="text-sm text-zinc-200 max-w-lg leading-relaxed">{detailError || pageError}</p>
          <div className="flex items-center gap-2.5">
            {detailError && !chapters.length && (
              <button onClick={() => setDetailAttempt(value => value + 1)}
                className="px-4 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-zinc-200 cursor-pointer">
                重新加载
              </button>
            )}
            {pageError && currentChapter && (
              <button
                onClick={() => setPageAttempt(attempt => attempt + 1)}
                className="px-4 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-zinc-200 cursor-pointer"
              >
                重试本话
              </button>
            )}
            <button
              onClick={onBack}
              className="px-4 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-zinc-200 cursor-pointer"
            >
              返回上一页
            </button>
            <button
              onClick={() => onJumpCrossMedia?.('comic', comicItem.title)}
              className="px-4 py-2 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer"
            >
              重新搜索「{comicItem.title}」
            </button>
          </div>
        </div>
      ) : readMode === 'strip' ? (
        <div className="flex flex-col items-center space-y-0">
          <div ref={stripRef} style={{ maxWidth: `${widthPx}px` }} className="w-full rounded-2xl overflow-hidden bg-black shadow-2xl">
            {pages.map((pg) => (
              <img
                key={pg.index}
                src={pg.url}
                alt={`P${pg.index + 1}`}
                loading="lazy" style={{ aspectRatio: 'auto 2 / 3' }}
                className="w-full h-auto block select-none"
              />
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="relative min-h-[560px] rounded-3xl border border-white/[0.08] bg-black flex items-center justify-center p-4 overflow-hidden">
            <div className={`flex items-center justify-center gap-2 max-h-[80vh] ${doublePage ? 'w-full' : ''}`}>
              {visibleSpread.map((pg) => (
                <img
                  key={pg.index}
                  src={pg.url}
                  alt={`P${pg.index + 1}`}
                  className="max-h-[78vh] w-auto object-contain rounded-lg select-none"
                />
              ))}
            </div>

            <button
              onClick={() => stepPage(rtlFlip ? 1 : -1)}
              className="absolute inset-y-0 left-0 w-1/3 cursor-pointer opacity-0 hover:opacity-100 flex items-center pl-4 bg-gradient-to-r from-black/40 to-transparent transition-opacity"
            >
              <span className="p-2.5 rounded-full bg-black/70 text-white">
                <ChevronLeft className="w-5 h-5" />
              </span>
            </button>
            <button
              onClick={() => stepPage(rtlFlip ? -1 : 1)}
              className="absolute inset-y-0 right-0 w-1/3 cursor-pointer opacity-0 hover:opacity-100 flex items-center justify-end pr-4 bg-gradient-to-l from-black/40 to-transparent transition-opacity"
            >
              <span className="p-2.5 rounded-full bg-black/70 text-white">
                <ChevronRight className="w-5 h-5" />
              </span>
            </button>
          </div>

          <div className="flex items-center justify-center gap-4 text-xs text-zinc-400">
            <button
              onClick={() => stepPage(-1)}
              className="px-4 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 cursor-pointer"
            >
              上一页
            </button>
            <span className="font-mono">
              第 {pageIndex + 1} / {pages.length} 页
            </span>
            <button
              onClick={() => stepPage(1)}
              className="px-4 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 cursor-pointer"
            >
              下一页
            </button>
          </div>
        </div>
      )}

      {/* Chapter Navigation Bar */}
      {chapters.length > 0 && (
        <div className="rounded-3xl border border-white/[0.08] bg-[#111218]/90 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-zinc-400" />
              <span className="text-sm font-bold text-white">章节目录 ({chapters.length})</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => { setChapterIndex(chapterIndex - 1); setPageIndex(0); }}
                disabled={chapterIndex <= 0}
                className="px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.12] text-xs text-zinc-200 disabled:opacity-40 cursor-pointer"
              >
                上一话
              </button>
              <button
                onClick={() => { setDetailError(''); setChapterIndex(chapterIndex + 1); setPageIndex(0); }}
                disabled={chapterIndex < 0 || chapterIndex + 1 >= chapters.length}
                className="px-3 py-1.5 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold disabled:opacity-40 cursor-pointer"
              >
                下一话
              </button>
              <button
                onClick={() => {
                  setReverseOrder((r) => !r);
                  setTocRangeIdx(0);
                }}
                className="px-2.5 py-1.5 rounded-xl bg-white/[0.05] text-xs text-zinc-300 inline-flex items-center gap-1 cursor-pointer"
              >
                <ArrowUpDown className="w-3.5 h-3.5" />
                {reverseOrder ? '倒序' : '正序'}
              </button>
            </div>
          </div>

          {chapters.length > 24 && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={tocQuery}
                onChange={(e) => setTocQuery(e.target.value)}
                placeholder="筛选话数/卷名（如 第100話）..."
                className="flex-1 min-w-[180px] max-w-xs h-8 px-3 rounded-xl bg-black/40 border border-white/[0.08] text-xs text-white placeholder-zinc-500 outline-none focus:border-white/30"
              />
              {!tocQuery.trim() && totalTocRanges > 1 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {Array.from({ length: totalTocRanges }, (_, i) => {
                    const startNum = i * TOC_CHUNK + 1;
                    const endNum = Math.min(chapters.length, (i + 1) * TOC_CHUNK);
                    const label = reverseOrder
                      ? `${chapters.length - i * TOC_CHUNK}-${Math.max(1, chapters.length - (i + 1) * TOC_CHUNK + 1)}`
                      : `${startNum}-${endNum}`;
                    return (
                      <button
                        key={i}
                        onClick={() => setTocRangeIdx(i)}
                        className={`px-2 py-1 rounded-lg text-[11px] border cursor-pointer transition-colors ${
                          tocRangeIdx === i
                            ? 'bg-white text-black border-white font-semibold'
                            : 'bg-white/[0.03] border-white/[0.07] text-zinc-400 hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 gap-2 max-h-60 overflow-y-auto pr-1">
            {displayedChapters.map(({ ch, idx }) => (
              <button
                key={`${ch.url}-${idx}`}
                onClick={() => {
                  setDetailError('');
                  setChapterIndex(idx);
                  setPageIndex(0);
                  readerTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                className={`px-2.5 py-2 rounded-xl text-xs truncate border cursor-pointer transition-colors ${
                  idx === chapterIndex
                    ? 'bg-white text-black border-white font-semibold'
                    : 'bg-white/[0.03] border-white/[0.07] text-zinc-300 hover:bg-white/[0.09]'
                }`}
                title={ch.name}
              >
                {ch.name}
              </button>
            ))}
          </div>
        </div>
      )}

      <CrossMediaBar
        title={detail?.title || comicItem.title}
        currentDomain="comic"
        onJump={onJumpCrossMedia}
      />

      {currentChapter && <ChapterTickRail
        chapters={chapters}
        chapterIndex={chapterIndex}
        unitLabel="话"
        onSelectChapter={(idx) => {
          setDetailError('');
          setChapterIndex(idx);
          setPageIndex(0);
          readerTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }}
      />}
    </div>
  );
}
