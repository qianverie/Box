import { useHandoff } from '../core/useWorkspace';
import { loadReadingDirectory, locateReadingChapter, readingMetadata, readingVersion } from '../core/readingWorks.mjs';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
  SlidersHorizontal,
  Maximize2,
  AlertTriangle,
} from 'lucide-react';
import CrossMediaBar from './CrossMediaBar.jsx';
import { ChapterPanel, ReaderPanel, matchesReaderSnapshot, useReadingAnchor } from './ReaderPanel.jsx';
import ChapterTickRail from './ChapterTickRail.jsx';

function pageErrorMessage(result) {
  const counts = String(result?.errorReason || '').match(/(\d{1,6})\s*\/\s*(\d{1,6})\s*页/);
  return counts ? `本话图片不完整，已加载 ${counts[1]} / ${counts[2]} 页，请重试` : '本话图片加载失败，请重试';
}

function hasCompletePages(result) {
  return result?.ok && result.pages?.length > 0 &&
    (result.expectedPages == null || result.pages.length === result.expectedPages);
}

// Read the actual line on departure. The last scroll may still be waiting for its frame.
function stripPosition(strip, previousRatios) {
  const main = strip?.closest('main');
  if (!main) return null;
  const line = main.getBoundingClientRect().top + main.clientHeight * .3;
  const images = [...strip.children];
  const visible = images.findIndex(img => img.getBoundingClientRect().bottom > line);
  const index = visible < 0 ? images.length - 1 : visible;
  const rect = images[index]?.getBoundingClientRect();
  if (!rect?.height) return null;
  // Reuse the decoded sizes on the very first layout. Otherwise the generic
  // 2:3 placeholders move the reading line until Chromium decodes the images.
  const ratios = images.map((img,i) => img.naturalWidth && img.naturalHeight
    ? img.naturalWidth / img.naturalHeight : previousRatios?.[i] ?? null);
  return { index, part:(line - rect.top) / rect.height, top:main.scrollTop, ratios };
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
  const [panel,setPanel] = useState(null);
  const togglePanel = kind => setPanel(prev => prev === kind ? null : kind);
  const [dlToast, setDlToast] = useState('');

  const comicKey = `comic::${comicItem.sourceId}::${comicItem.detailUrl}`;
  const handoff = useHandoff(() => {
    const ready = loadedChapter.current?.chapter === currentChapter && loadedChapter.current?.pages === pages;
    const position = ready && readMode === 'strip' ? stripPosition(stripRef.current, ratios) : null;
    return {
      key:comicKey, chapterUrl:currentChapter?.url,
      context:currentChapter ? { chapterIndex, pageIndex:position?.index ?? pageIndex, episodeName:currentChapter.name,
        readingVersion:readingVersion(comicItem, detail) } : initialContext,
      detail, pages:ready ? pages : null, position,
      readMode, doublePage, rtlFlip, widthPx,
    };
  });
  const transferred = handoff?.key === comicKey ? handoff : null;
  const [resume] = useState(() => transferred?.pages?.length &&
    matchesReaderSnapshot(transferred, initialContext, readingVersion(comicItem, transferred.detail)) ? transferred : null);
  const ratios = resume?.pages === pages ? resume.position?.ratios : null;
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
  const pendingPosition = useRef(null);
  const rememberPage = useReadingAnchor(stripRef, 'img');
  const loadedChapter = useRef(null);
  const readerTopRef = useRef(null);
  const latestWrite = useRef(null);
  const historyWriter = useRef(onSaveHistory);
  useEffect(() => { historyWriter.current = onSaveHistory; }, [onSaveHistory]);

  const isFav = favorites.some((f) => f.key === comicKey);

  useLayoutEffect(() => {
    if (!resume) return;
    loadedChapter.current = {chapter:resume.detail.chapters[chapterIndex], pages:resume.pages};
    pendingPosition.current = resume.position;
    setDetail(resume.detail);
    setLoadingDetail(false);
    setPages(resume.pages);
    setPageIndex(Math.min(resume.context.pageIndex, resume.pages.length - 1));
  }, []);

  useEffect(() => {
    if (!detailAttempt && resume) return;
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
        const index = locateReadingChapter(comicItem, res, initialContext);
        setChapterIndex(index);
        setPageIndex(index < 0 ? 0 : initialContext?.pageIndex || 0);
        if (index < 0) setPanel('directory');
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

  const chooseChapter = idx => {
    setPanel(null);
    if (idx === chapterIndex || idx < 0 || idx >= chapters.length) return;
    // Keep the ruler focused for successive key presses, but leave the old chapter's controls.
    if (!document.activeElement?.closest('[data-chapter-rail]')) readerTopRef.current?.focus({preventScroll:true});
    setDetailError('');
    setChapterIndex(idx);
    setPageIndex(0);
    const main = readerTopRef.current?.closest('main');
    if (main) main.scrollTop = 0;
  };

  useEffect(() => {
    if (!currentChapter || (loadedChapter.current?.chapter === currentChapter && loadedChapter.current.pages === pages)) return;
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
        let res = prefetchCacheRef.current.get(cacheKey);
        if (!res) {
          res = await window.animeBox.comic.pages(pageSourceId, currentChapter);
        }
        if (cancelled) return;
        if (!hasCompletePages(res)) {
          prefetchCacheRef.current.delete(cacheKey);
          setPages([]);
          setPageError(pageErrorMessage(res));
        } else {
          loadedChapter.current = { chapter:currentChapter, pages:res.pages };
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
  }, [comicItem.sourceId, detail?.resolvedSourceId, currentChapter, pageAttempt]);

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
    if (!pages.length || loadedChapter.current?.chapter !== currentChapter || loadedChapter.current?.pages !== pages) return;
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

  useLayoutEffect(() => {
    const strip = stripRef.current;
    const main = strip?.closest('main');
    if (!main || !pages.length || readMode !== 'strip') return;
    const images = [...strip.children];
    const saved = pendingPosition.current;
    pendingPosition.current = null;
    let cancel;
    if (saved && images[saved.index]) {
      const place = () => {
        const rect = images[saved.index].getBoundingClientRect();
        const line = main.getBoundingClientRect().top + main.clientHeight * .3;
        const target = saved.top && rect.height
          ? main.scrollTop + rect.top + rect.height * saved.part - line : saved.top;
        if (Math.abs(main.scrollTop - target) > .5) main.scrollTop = Math.abs(target - saved.top) < .5 ? saved.top : target;
      };
      place();
      // Correct lazy image placeholders until the reader takes over.
      if (saved.top && window.ResizeObserver && images.slice(0,saved.index+1).some(img => !img.complete)) {
        const observer = new window.ResizeObserver(place);
        observer.observe(strip);
        const inputs = ['wheel','pointerdown','keydown'];
        const timer = setTimeout(() => cancel(), 4000);
        cancel = () => {
          observer.disconnect();
          clearTimeout(timer);
          for (const event of inputs) main.removeEventListener(event, cancel);
        };
        for (const event of inputs) main.addEventListener(event, cancel, {passive:true});
      }
    } else if (pageIndex > 0) images[pageIndex]?.scrollIntoView({block: 'start'});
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
    return () => {
      cancel?.();
      main.removeEventListener('scroll', track);
      if (frame != null) cancelAnimationFrame(frame);
    };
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
    if (readMode !== 'page' || !pages.length || panel) return undefined;
    const onKey = (e) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.isComposing || e.metaKey ||
          document.querySelector('dialog[open],[role=dialog]') ||
          document.activeElement?.closest('input,textarea,select,[role=slider]') ||
          (e.key === ' ' && document.activeElement?.closest('button,[role=button]'))) return;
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
  }, [panel, readMode, pageIndex, pages.length, doublePage, rtlFlip, chapterIndex, chapters.length]);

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
    <div ref={readerTopRef} tabIndex={-1} className="max-w-6xl mx-auto px-6 py-6 space-y-6 pb-16">
      {/* Sticky Reader Toolbar */}
      <div data-reader-toolbar className="sticky top-0 z-30 rounded-2xl border border-white/[0.08] bg-[#0b0c12]/90 backdrop-blur-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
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
          <button data-reader-trigger aria-expanded={panel === 'directory'} aria-haspopup="dialog"
            onClick={() => togglePanel('directory')}>
            <BookOpen size={15}/>目录 ({chapters.length})
          </button>
          <button data-reader-trigger aria-expanded={panel === 'settings'} aria-haspopup="dialog"
            onClick={() => togglePanel('settings')}>
            <SlidersHorizontal size={15}/>阅读设置
          </button>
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

      {panel === 'settings' && <ReaderPanel title="阅读设置" kind="settings" close={() => setPanel(null)}>
        <div className="il-reader-options">
          <div className="inline-flex items-center gap-0.5 p-0.5 rounded-xl bg-white/[0.04] border border-white/[0.07] text-xs">
            <button
              aria-pressed={readMode === 'strip'} onClick={() => {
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
              aria-pressed={readMode === 'page'} onClick={() => {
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
                aria-pressed={doublePage} onClick={() => {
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
                aria-pressed={rtlFlip} onClick={() => setRtlFlip((r) => !r)}
                className="px-2.5 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.07] text-xs text-zinc-300 cursor-pointer"
                title="切换日漫右开/国漫左开方向"
              >
                {rtlFlip ? '右→左 (日漫)' : '左→右'}
              </button>
            </>
          )}

          {readMode === 'strip' && (
            <button
              onClick={() => { rememberPage(); setWidthPx(w => w===820 ? 1040 : w===1040 ? 640 : 820); }}
              className="px-2.5 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.07] text-xs text-zinc-300 inline-flex items-center gap-1 cursor-pointer"
            >
              <Maximize2 className="w-3 h-3" />
              宽度 {widthPx}px
            </button>
          )}
        </div>
      </ReaderPanel>}
      {panel === 'directory' && <ChapterPanel chapters={chapters} current={chapterIndex} unit="话"
        onSelect={chooseChapter} close={() => setPanel(null)}/>}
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
            {pages.map((pg,i) => (
              <img
                key={pg.index}
                src={pg.url}
                alt={`P${pg.index + 1}`}
                loading="lazy" style={{ aspectRatio: 'auto ' + (ratios?.[i] ?? '2 / 3') }}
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
              data-page-edge aria-label={rtlFlip ? '下一页' : '上一页'} onClick={() => stepPage(rtlFlip ? 1 : -1)}
              className="absolute inset-y-0 left-0 w-1/3 cursor-pointer opacity-0 hover:opacity-100 flex items-center pl-4 bg-gradient-to-r from-black/40 to-transparent transition-opacity"
            >
              <span className="p-2.5 rounded-full bg-black/70 text-white">
                <ChevronLeft className="w-5 h-5" />
              </span>
            </button>
            <button
              data-page-edge aria-label={rtlFlip ? '上一页' : '下一页'} onClick={() => stepPage(rtlFlip ? -1 : 1)}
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

      {chapters.length > 0 && <div className="flex justify-between items-center">
        <button onClick={() => chooseChapter(chapterIndex-1)} disabled={chapterIndex<=0}>上一话</button>
        <button data-reader-trigger aria-expanded={panel==='directory'} aria-haspopup="dialog"
          onClick={() => togglePanel('directory')}>章节目录</button>
        <button onClick={() => chooseChapter(chapterIndex+1)}
          disabled={chapterIndex < 0 || chapterIndex+1 >= chapters.length}>下一话</button>
      </div>}

      <CrossMediaBar
        title={detail?.title || comicItem.title}
        currentDomain="comic"
        onJump={onJumpCrossMedia}
      />

      {currentChapter && <ChapterTickRail
        chapters={chapters}
        chapterIndex={chapterIndex}
        unitLabel="话"
        onSelectChapter={chooseChapter} onDirectory={() => togglePanel('directory')} drawerOpen={panel === 'directory'}
      />}
    </div>
  );
}
