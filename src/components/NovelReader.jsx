import { fonts, readingLayout } from '../modules/novel/readingLayout.mjs';
import { useHandoff } from '../core/useWorkspace';
import { loadReadingDirectory, locateReadingChapter, readingMetadata, readingVersion } from '../core/readingWorks.mjs';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookText,
  Headphones,
  Loader2,
  Square,
  AlertTriangle,
  List,
  Type,
} from 'lucide-react';
import CrossMediaBar from './CrossMediaBar.jsx';
import ChapterTickRail from './ChapterTickRail.jsx';

const READER_THEMES = [
  { id: 'obsidian', label: '黑曜石', bg: 'bg-[#0b0c12]', text: 'text-zinc-200', border: 'border-white/[0.08]' },
  { id: 'forest', label: '墨绿护眼', bg: 'bg-[#0e1914]', text: 'text-[#cce3d0]', border: 'border-emerald-900/40' },
  { id: 'paper', label: '暖调纸感', bg: 'bg-[#f4ecd8]', text: 'text-[#2b241d]', border: 'border-amber-900/20' },
];

export default function NovelReader({
  novelItem,
  moreCandidates,
  initialContext,
  favorites,
  settings,
  onBack,
  onToggleFavorite,
  onSaveHistory,
  onUpdateSettings,
  onJumpCrossMedia,
  onAudioPlaybackStarted,
}) {
  const [detail, setDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(true);
  const [detailError, setDetailError] = useState('');
  const [chapterIndex, setChapterIndex] = useState(initialContext?.chapterIndex || 0);

  const [chapterText, setChapterText] = useState('');
  const [loadingText, setLoadingText] = useState(false);
  const [textError, setTextError] = useState('');
  const [tocOpen, setTocOpen] = useState(false);
  const [tocQuery, setTocQuery] = useState('');
  const [tocReverse, setTocReverse] = useState(false);
  const [tocRangeIdx, setTocRangeIdx] = useState(0);
  const [typOpen, setTypOpen] = useState(false);
  const [exportMsg, setExportMsg] = useState('');

  const [attempt, setAttempt] = useState(null);
  const [cacheState, setCacheState] = useState('');
  const [cacheTick, setCacheTick] = useState(0);
  const [available, setAvailable] = useState(new Set());
  const [cacheNote, setCacheNote] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const cacheGeneration = useRef(0);

  const snapshot = () => {
    const article = articleRef.current;
    const main = article?.closest('main');
    let scrollRatio = loaded?.scrollRatio || 0;
    if (article && main && article.offsetHeight > main.clientHeight) {
      const distance = main.getBoundingClientRect().top - article.getBoundingClientRect().top;
      scrollRatio = Math.max(0, Math.min(1, distance / (article.offsetHeight - main.clientHeight)));
    }
    return {
      context:currentChapter ? { chapterIndex, episodeName:currentChapter.name, scrollRatio,
        readingVersion:readingVersion(novelItem, detail) } : initialContext,
      detail, text:loaded?.chapterIndex === chapterIndex ? chapterText : '', theme, fontSize, lineHeight,
      cacheState, layout,
    };
  };
  const transferred = useHandoff(snapshot);
  const [theme, setTheme] = useState(transferred?.theme || settings?.readerTheme || 'obsidian');
  const [fontSize, setFontSize] = useState(transferred?.fontSize || settings?.readerFontSize || 18);
  const [lineHeight, setLineHeight] = useState(transferred?.lineHeight || settings?.readerLineHeight || 1.85);

  const [layout, setLayout] = useState(() => readingLayout(transferred?.layout || settings?.readerLayout));
  const changeLayout = patch => {
    const next = readingLayout({...layout,...patch});
    setLayout(next);
    onUpdateSettings?.({ readerLayout:next });
  };

  // TTS Audiobook state
  const [voices, setVoices] = useState([]);
  const [ttsVoice, setTtsVoice] = useState(settings?.ttsVoice || 'zh-CN-XiaoxiaoNeural');
  const [ttsRate, setTtsRate] = useState(settings?.ttsRate || '+0%');
  const [ttsSpeaking, setTtsSpeaking] = useState(false);
  const [activeParaIdx, setActiveParaIdx] = useState(-1);

  const speechRun = useRef(0);
  const finishSegment = useRef(null);
  const ttsAudioRef = useRef(null);
  const prefetchRef = useRef(new Map());
  const prefetchEnabled = useRef(false);
  useEffect(() => {
    const api = window.animeBox.cache;
    if (!api) { prefetchEnabled.current = true; return; }
    let initial = true;
    const off = api.onChanged(({cleared, updated, enabled}) => {
      if (updated === 'novel') { initial = false; prefetchEnabled.current = enabled; }
      const reset = cleared?.includes('novel');
      if (!reset && !(updated === 'novel' && !enabled)) return;
      cacheGeneration.current++;
      prefetchRef.current.clear();
      if (!reset) return;
      setAvailable(new Set());
      setConfirmClear(false);
      setCacheNote('');
      setCacheState('');
      setDetail(prev => prev ? {...prev,cacheState:''} : prev);
      setCacheTick(n => n + 1);
    });
    api.enabled('novel').then(value => { if (initial) prefetchEnabled.current = value; }).catch(()=>{});
    return () => { initial = false; off(); };
  }, []);
  const [loaded, setLoaded] = useState(null);
  const articleRef = useRef(null);
  const historyWriter = useRef(onSaveHistory);
  useEffect(() => { historyWriter.current = onSaveHistory; }, [onSaveHistory]);
  const firstLoad = useRef(true);
  const topRef = useRef(null);

  const novelKey = `novel::${novelItem.sourceId}::${novelItem.detailUrl}`;
  const isFav = favorites.some((f) => f.key === novelKey);
  const activeTheme = READER_THEMES.find((t) => t.id === theme) || READER_THEMES[0];

  useEffect(() => {
    window.animeBox?.tts.voices().then((v) => setVoices(v || []));
    const unsubBoss = window.animeBox?.appEvents.onBossHide(() => stopTts());
    return () => {
      unsubBoss?.();
      stopTts();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoadingDetail(true);
    setDetailError('');
    setDetail(null);

    setLoaded(null);
    setAvailable(new Set());
    setTextError('');
    setChapterText('');
    setCacheState('');
    firstLoad.current = true;
    const generation = cacheGeneration.current;
    (!attempt && transferred?.detail ? Promise.resolve(transferred.detail)
      : loadReadingDirectory(window.animeBox.novel, novelItem, !!attempt, () => cancelled, moreCandidates))
      .then((res) => {
        if (cancelled) return;
        if (!res?.chapters?.length) throw Error('目录暂不可用');
        setDetail(generation === cacheGeneration.current ? res : {...res,cacheState:''});
        const index = locateReadingChapter(novelItem, res, attempt?.context || initialContext);
        setChapterIndex(index);
        if (index < 0) {
          firstLoad.current = false;
          setDetailError('未能确认上次进度，请在目录中选择章节');
          setTocOpen(true);
        }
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
  }, [novelItem.sourceId, novelItem.detailUrl, attempt]);

  const chapters = detail?.chapters || [];
  const currentChapter = chapters[chapterIndex] || null;
  const contentSource = detail?.resolvedSourceId || novelItem.sourceId;
  const contentUrl = detail?.resolvedDetailUrl || novelItem.detailUrl;
  const metadata = useMemo(() => readingMetadata(novelItem, detail), [novelItem, detail]);
  useEffect(() => {
    if (!tocOpen || !detail) return;
    let active = true;
    window.animeBox.novel.cachedChapters(contentSource, contentUrl, detail.chapters)
      .then(indexes => { if (active) setAvailable(new Set(indexes)); })
      .catch(() => { if (active) setCacheNote('本机缓存暂不可用'); });
    return () => { active = false; };
  }, [tocOpen, detail, cacheTick, contentSource, contentUrl]);

  const refreshBook = () => {
    stopTts();
    setAttempt({context:currentChapter ? snapshot().context : (attempt?.context || initialContext)});
    setCacheNote('');
    setConfirmClear(false);
    prefetchRef.current.clear();
  };

  const clearBook = async () => {
    cacheGeneration.current++;
    prefetchRef.current.clear();
    setConfirmClear(false);
    try {
      await window.animeBox.novel.clearCache(contentSource, contentUrl);
      setAvailable(new Set());
      setCacheState('');
      setDetail(prev => prev ? {...prev,cacheState:''} : prev);
      setCacheNote('本书缓存已清除，阅读进度已保留');
    } catch { setCacheNote('未能清除全部缓存，请重试'); }
    setCacheTick(n => n + 1);
  };

  const paragraphs = useMemo(
    () =>
      chapterText
        .split(/\n+/)
        .map((p) => p.trim())
        .filter(Boolean),
    [chapterText]
  );

  useEffect(() => {
    if (!currentChapter) return undefined;
    let cancelled = false;

    const loadChapter = async () => {
      setLoaded(null);
      setLoadingText(true);
      setTextError('');
      const generation = cacheGeneration.current;
      const key = `${contentSource}::${contentUrl}::${currentChapter.url}::${currentChapter.name}`;
      try {
        let res = !attempt && firstLoad.current && transferred?.text && chapterIndex === transferred.context?.chapterIndex
          ? {ok:true, text:transferred.text, cacheState:transferred.cacheState} : prefetchRef.current.get(key);
        if (!res) {
          res = await window.animeBox.novel.chapterContent(contentSource, currentChapter, contentUrl);
        }
        if (cancelled) return;
        if (!res?.ok || !res.text) {
          setChapterText('');
          setTextError('本章暂不可用，请重试或选择其他章节');
        } else {
          setChapterText(res.text);
          setCacheState(generation === cacheGeneration.current ? res.cacheState : '');
          setCacheTick(n => n + 1);
          const record = {
            key: novelKey,
            mediaType: 'novel',
            title: detail?.title || novelItem.title,
            cover: novelItem.cover || detail?.cover,
            ...metadata,
            sourceId: novelItem.sourceId,
            sourceName: novelItem.sourceName,
            category: novelItem.category || 'novel',
            detailUrl: novelItem.detailUrl,
            chapterIndex,
            episodeName: currentChapter.name,
            currentTime: chapterIndex + 1,
            duration: chapters.length || 1,
            scrollRatio: firstLoad.current ? (attempt?.context || initialContext)?.scrollRatio || 0 : 0,
          };
          firstLoad.current = false;
          setLoaded(record);
          // Prefetch next chapter
          const nextCh = chapters[chapterIndex + 1];
          if (nextCh && prefetchEnabled.current && generation === cacheGeneration.current) {
            const nextKey = `${contentSource}::${contentUrl}::${nextCh.url}::${nextCh.name}`;
            if (!prefetchRef.current.has(nextKey)) {
              window.animeBox.novel
                .chapterContent(contentSource, nextCh, contentUrl)
                .then(nres => {
                  if (cancelled || generation !== cacheGeneration.current || !nres?.ok || !nres.text) return;
                  const cache = prefetchRef.current;
                  cache.set(nextKey, nres);
                  setCacheTick(n => n + 1);
                  while (cache.size > 3) cache.delete(cache.keys().next().value);
                })
                .catch(() => {});
            }
          }
        }
      } catch (err) {
        if (!cancelled) {
          setChapterText('');
          setTextError('本章加载失败，可重试或从目录选择已缓存的章节。');
        }
      } finally {
        if (!cancelled) setLoadingText(false);
      }
    };

    loadChapter();
    return () => {
      cancelled = true;
    };
  }, [novelKey, contentSource, contentUrl, currentChapter?.url, currentChapter?.name, chapterIndex]);

  useEffect(() => {
    if (!loaded || loaded.key !== novelKey || loaded.chapterIndex !== chapterIndex) return;
    const article = articleRef.current;
    const main = article?.closest('main');
    const top = () => main.scrollTop + article.getBoundingClientRect().top - main.getBoundingClientRect().top;
    const span = () => Math.max(1, article.offsetHeight - main.clientHeight);
    if (main && loaded.scrollRatio > 0) main.scrollTop = top() + loaded.scrollRatio * span();
    let timer, position = loaded.scrollRatio, latest;
    const flush = async () => {
      clearTimeout(timer);
      if (latest?.position === position && latest.state !== 'failed') return;
      // A late reply can only update its own attempt, never a newer scroll position.
      const attempt = latest = { position, state: 'pending' };
      try {
        const ok = await historyWriter.current?.({ ...loaded, scrollRatio: position });
        attempt.state = ok === false ? 'failed' : 'saved';
      } catch {
        attempt.state = 'failed';
      }
    };
    const track = () => {
      if (article.offsetHeight <= main.clientHeight) return;
      position = Math.max(0, Math.min(1, (main.scrollTop - top()) / span()));
      clearTimeout(timer);
      timer = setTimeout(flush, 500);
    };
    void flush();
    main?.addEventListener('scroll', track);
    window.addEventListener('pagehide', flush);
    return () => {
      main?.removeEventListener('scroll', track);
      window.removeEventListener('pagehide', flush);
      void flush();
    };
  }, [loaded, chapterIndex, novelKey]);

  const interruptSpeech = () => {
    speechRun.current++;
    finishSegment.current?.();
    finishSegment.current = null;
    if (ttsAudioRef.current) {
      ttsAudioRef.current.onended = null;
      ttsAudioRef.current.onerror = null;
      ttsAudioRef.current.pause();
      ttsAudioRef.current.removeAttribute('src');
    }
    try {
      window.speechSynthesis?.cancel();
    } catch {}
  };

  const stopTts = () => {
    interruptSpeech();
    setTtsSpeaking(false);
    setActiveParaIdx(-1);
  };

  const playParagraphLoop = async (startIdx, paras) => {
    interruptSpeech();
    const run = speechRun.current;
    setTtsSpeaking(true);
    onAudioPlaybackStarted?.();

    for (let i = startIdx; i < paras.length; i += 1) {
      if (run !== speechRun.current) return;
      setActiveParaIdx(i);
      const text = paras[i];
      try {
        const res = await window.animeBox.tts.synthesize({ text, voice: ttsVoice, rate: ttsRate });
        if (run !== speechRun.current) return;

        if (res?.ok && res?.dataUrl) {
          await new Promise((resolve) => {
            finishSegment.current = resolve;
            const audio = ttsAudioRef.current || new Audio();
            ttsAudioRef.current = audio;
            audio.src = res.dataUrl;
            audio.onended = resolve;
            audio.onerror = resolve;
            audio.play().catch(resolve);
          });
        } else if (res?.fallbackWebSpeech && window.speechSynthesis) {
          await new Promise((resolve) => {
            finishSegment.current = resolve;
            const u = new SpeechSynthesisUtterance(text);
            u.lang = 'zh-CN';
            u.onend = resolve;
            u.onerror = resolve;
            window.speechSynthesis.speak(u);
          });
        } else {
          stopTts();
          return;
        }
      } catch {
        if (run === speechRun.current) stopTts();
        return;
      }
    }

    if (run === speechRun.current) {
      if (chapterIndex + 1 < chapters.length) {
        setActiveParaIdx(-1);
        setChapterIndex((idx) => idx + 1);
      } else {
        stopTts();
      }
    }
  };

  useEffect(() => {
    interruptSpeech();
    setActiveParaIdx(-1);
  }, [chapterIndex]);

  // Only speak when this exact chapter has committed. Prefetched chapters can
  // swap without a loading transition and often have the same paragraph count.
  useEffect(() => {
    if (!ttsSpeaking || loadingText) return;
    if (textError) { stopTts(); return; }
    if (loaded?.chapterIndex === chapterIndex && paragraphs.length && activeParaIdx === -1) {
      playParagraphLoop(0, paragraphs);
    }
  }, [loaded, chapterIndex, loadingText, textError, ttsSpeaking, activeParaIdx]);

  const handleToggleTts = () => {
    if (ttsSpeaking) {
      stopTts();
    } else if (paragraphs.length > 0) {
      playParagraphLoop(0, paragraphs);
    }
  };

  const handleExport = async (format) => {
    if (!chapters.length) return;
    await window.animeBox?.downloads.novelExport({
      novelTitle: detail?.title || novelItem.title,
      author: detail?.author || novelItem.author || '未知',
      chapters,
      sourceId: contentSource,
      format,
    });
    setExportMsg(`已加入 ${format.toUpperCase()} 打包任务`);
    setTimeout(() => setExportMsg(''), 2600);
  };

  return (
    <div ref={topRef} className="max-w-5xl mx-auto px-6 py-6 space-y-6 pb-16">
      {/* Toolbar */}
      <div className="sticky top-0 z-30 rounded-2xl border border-white/[0.08] bg-[#0b0c12]/90 backdrop-blur-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={() => {
              stopTts();
              onBack();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-zinc-200 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            返回
          </button>
          <div className="min-w-0">
            <h1 className="text-sm font-bold text-white truncate">{detail?.title || novelItem.title}</h1>
            <p className="text-[11px] text-zinc-400 truncate">
              {currentChapter?.name || (loadingDetail ? '加载目录...' : '目录')}
              {detail?.cacheState === 'fallback' ? ' · 沿用本机目录'
                : detail?.cacheState === 'incomplete' ? ' · 新目录缺章，沿用本机目录'
                : cacheState === 'local' ? ' · 本机缓存' : ''}
              {(cacheState === 'unsaved' || detail?.cacheState === 'unsaved') && ' · 离线缓存未写入'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => { setTocOpen(v => !v); setConfirmClear(false); }}
            className="px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
          >
            <List className="w-3.5 h-3.5" />
            目录 ({chapters.length})
          </button>

          <button
            onClick={() => setTypOpen((v) => !v)}
            className="px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
          >
            <Type className="w-3.5 h-3.5" />
            阅读设置
          </button>

          <button
            onClick={handleToggleTts}
            disabled={loadingText || loadingDetail || !paragraphs.length}
            className={`px-3 py-1.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 ${
              ttsSpeaking
                ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                : 'bg-white/[0.06] hover:bg-white/[0.12] border-white/[0.08] text-white'
            }`}
          >
            {ttsSpeaking ? <Square className="w-3 h-3 fill-current" /> : <Headphones className="w-3.5 h-3.5" />}
            {ttsSpeaking ? '停止听书' : '听书'}
          </button>

          <select className="px-2 py-1.5 text-xs bg-transparent cursor-pointer" aria-label="导出小说"
            value="" disabled={!chapters.length} onChange={e => { if (e.target.value) handleExport(e.target.value); }}>
            <option className="bg-zinc-900" disabled value="">{exportMsg || '导出'}</option>
            <option className="bg-zinc-900" value="epub">EPUB</option>
            <option className="bg-zinc-900" value="txt">TXT</option>
          </select>

          <button
            onClick={() =>
              onToggleFavorite({
                key: novelKey,
                mediaType: 'novel',
                title: detail?.title || novelItem.title,
                cover: novelItem.cover || detail?.cover,
                ...metadata,
                sourceId: novelItem.sourceId,
                sourceName: novelItem.sourceName,
                category: novelItem.category || 'novel',
                detailUrl: novelItem.detailUrl,
                latestEpisode: chapters[chapters.length - 1]?.name || '',
              })
            }
            className={`px-3 py-1.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
              isFav
                ? 'bg-emerald-500/20 border-emerald-500/35 text-emerald-200'
                : 'bg-white text-black hover:bg-zinc-200 border-transparent'
            }`}
          >
            <Bookmark className="w-3.5 h-3.5" />
            {isFav ? '在书架' : '加书架'}
          </button>
        </div>
      </div>

      {/* Typography & TTS Drawer */}
      {typOpen && (
        <div className="rounded-2xl border border-white/[0.1] bg-[#111218] p-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="space-y-2.5">
            <div className="text-zinc-400 font-semibold">阅读主题与字号</div>
            <div className="flex flex-wrap gap-2">
              {READER_THEMES.map((t) => (
                <button
                  key={t.id}
                  onClick={() => {
                    setTheme(t.id);
                    onUpdateSettings?.({ readerTheme: t.id });
                  }}
                  className={`px-3 py-1.5 rounded-xl border cursor-pointer ${
                    theme === t.id
                      ? 'bg-white text-black border-white font-semibold'
                      : 'bg-white/[0.04] border-white/[0.08] text-zinc-300'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-3">
              <span className="text-zinc-400">字号 {fontSize}px</span>
              <input
                type="range"
                aria-label="字号"
                aria-valuetext={`${fontSize} 像素`}
                style={{ '--il-position': (fontSize - 14) / (28 - 14) }}
                min={14}
                max={28}
                value={fontSize}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setFontSize(v);
                  onUpdateSettings?.({ readerFontSize: v });
                }}
                className="il-slider flex-1"
              />
            </div>
            <div className="flex items-center gap-3">
              <span className="text-zinc-400">行距 {lineHeight}</span>
              <input
                type="range"
                aria-label="行距"
                aria-valuetext={`${lineHeight} 倍`}
                style={{ '--il-position': (lineHeight - 1.4) / (2.4 - 1.4) }}
                min={1.4}
                max={2.4}
                step={0.05}
                value={lineHeight}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setLineHeight(v);
                  onUpdateSettings?.({ readerLineHeight: v });
                }}
                className="il-slider flex-1"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[
                ['字体','family',Object.entries(fonts).map(([k,[name]]) => [k,name])],
                ['段距','para',[0,8,16,24].map(n => [n,n + ' px'])],
                ['页宽','width',[[0,'自适应'], ...[520,660,760,880].map(n => [n,n + ' px'])]],
              ].map(([label,key,options]) => (
                <label className="space-y-1 text-zinc-400" key={key}>
                  <span>{label}</span>
                  <select value={layout[key]} aria-label={label}
                    className="block h-8 w-full rounded-lg bg-[#07080c] border border-white/[0.08] px-1 text-white"
                    onChange={e => changeLayout({[key]:key === 'family' ? e.target.value : Number(e.target.value)})}>
                    {options.map(([value,text]) => <option key={value} value={value}>{text}</option>)}
                  </select>
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="text-zinc-400 font-semibold">听书音色与语速</div>
            <div className="flex flex-wrap gap-2">
              <select
                aria-label="听书音色"
                value={ttsVoice}
                onChange={(e) => {
                  setTtsVoice(e.target.value);
                  onUpdateSettings?.({ ttsVoice: e.target.value });
                }}
                className="flex-1 h-9 px-3 rounded-xl bg-[#07080c] border border-white/[0.08] text-white"
              >
                {voices.map((v) => (
                  <option key={v.id} value={v.id}>{v.label}</option>
                ))}
              </select>
              <select
                aria-label="听书语速"
                value={ttsRate}
                onChange={(e) => {
                  setTtsRate(e.target.value);
                  onUpdateSettings?.({ ttsRate: e.target.value });
                }}
                className="w-28 h-9 px-2.5 rounded-xl bg-[#07080c] border border-white/[0.08] text-white"
              >
                <option value="-10%">0.9x</option>
                <option value="+0%">1.0x</option>
                <option value="+20%">1.2x</option>
                <option value="+45%">1.5x</option>
              </select>
            </div>
          </div>
        </div>
      )}

      {/* TOC Drawer */}
      {tocOpen && (() => {
        const CHUNK = 200;
        const indexed = chapters.map((ch, idx) => ({ ch, idx }));
        const q = tocQuery.trim().toLowerCase();
        const filtered = q
          ? indexed.filter(({ ch, idx }) => (ch.name || '').toLowerCase().includes(q) || String(idx + 1) === q)
          : indexed;
        const ordered = tocReverse ? [...filtered].reverse() : filtered;
        const rangeCount = Math.max(1, Math.ceil(ordered.length / CHUNK));
        const safeRange = Math.min(tocRangeIdx, rangeCount - 1);
        const visible = q ? ordered.slice(0, 200) : ordered.slice(safeRange * CHUNK, (safeRange + 1) * CHUNK);

        return (
          <div className="rounded-2xl border border-white/[0.1] bg-[#111218] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <input
                type="text"
                value={tocQuery}
                onChange={(e) => {
                  setTocQuery(e.target.value);
                  setTocRangeIdx(0);
                }}
                placeholder="筛选章节名或输入章号..."
                className="h-8 w-56 px-3 rounded-xl bg-[#07080c] border border-white/[0.08] text-xs text-white focus:outline-none focus:border-white/25"
              />
              <div className="flex items-center gap-2 text-xs">
                <button
                  onClick={() => {
                    setTocReverse((r) => !r);
                    setTocRangeIdx(0);
                  }}
                  className="px-3 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 cursor-pointer"
                >
                  {tocReverse ? '倒序排列' : '正序排列'}
                </button>
                <span className="text-zinc-500 font-mono">共 {chapters.length} 章</span>
              </div>
            </div>

            <div className="flex flex-wrap gap-3 items-center text-xs text-zinc-400">
              <span title="自动保留读过和预取的章节，空间不足时淘汰旧缓存">已缓存 {available.size} 章</span>
              <button type="button" disabled={loadingText || loadingDetail} onClick={refreshBook}
                className="cursor-pointer text-emerald-400 hover:underline disabled:opacity-50">刷新目录</button>
              {confirmClear ? <>
                <button type="button" className="cursor-pointer text-amber-400" onClick={clearBook}>确认清除本书缓存</button>
                <button type="button" className="cursor-pointer" onClick={() => setConfirmClear(false)}>取消</button>
              </> : <button type="button" className="cursor-pointer hover:underline disabled:opacity-50"
                disabled={loadingText || loadingDetail} onClick={() => setConfirmClear(true)}>清除本书缓存</button>}
              <span role="status">{cacheNote}</span>
            </div>
            {!q && rangeCount > 1 && (
              <div className="flex flex-wrap gap-1.5">
                {Array.from({ length: rangeCount }).map((_, ri) => (
                  <button
                    key={ri}
                    onClick={() => setTocRangeIdx(ri)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-mono cursor-pointer ${
                      safeRange === ri
                        ? 'bg-white text-black font-semibold'
                        : 'bg-white/[0.04] text-zinc-400 hover:text-white'
                    }`}
                  >
                    {ri * CHUNK + 1}-{Math.min((ri + 1) * CHUNK, ordered.length)}
                  </button>
                ))}
              </div>
            )}

            <div className="max-h-72 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 pr-1">
              {visible.map(({ ch, idx }) => (
                <button
                  key={`${ch.url}-${idx}`}
                  onClick={() => {
                    if (ttsSpeaking) setActiveParaIdx(-1);
                    setDetailError('');
                    setChapterIndex(idx);
                    setTocOpen(false);
                    topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                  className={`px-3 py-2 rounded-xl text-left text-xs truncate border cursor-pointer ${
                    idx === chapterIndex
                      ? 'bg-white text-black border-white font-semibold'
                      : 'bg-white/[0.03] border-white/[0.07] text-zinc-300 hover:bg-white/[0.08]'
                  }`}
                  title={ch.name + (available.has(idx) ? ' · 已缓存' : '')}
                >
                  {available.has(idx) && <span className="text-emerald-500 mr-1" aria-label="已缓存">●</span>}{ch.name}
                </button>
              ))}
            </div>
          </div>
        );
      })()}

      {/* Reading Canvas */}
      {loadingDetail || loadingText ? (
        <div className="rounded-3xl border border-white/[0.06] bg-[#111218] py-28 flex flex-col items-center gap-3 text-zinc-400">
          <Loader2 className="w-7 h-7 animate-spin text-white" />
          <span role="status" className="text-xs">{loadingDetail ? '正在加载目录' : '正在加载正文'}</span>
        </div>
      ) : detailError || textError ? (
        <div className="rounded-3xl border border-white/[0.06] bg-[#111218] py-20 px-6 flex flex-col items-center gap-3 text-center">
          <AlertTriangle className="w-8 h-8 text-amber-400" />
          <p role="alert" className="text-sm text-zinc-200">{detailError || textError}</p>
          <button onClick={refreshBook} className="text-sm text-emerald-400 hover:underline cursor-pointer">重新加载</button>
        </div>
      ) : (
        <article ref={articleRef} style={{maxWidth:layout.width || '100%',marginInline:'auto'}}
          className={`rounded-3xl border p-6 sm:p-12 shadow-2xl transition-colors ${activeTheme.bg} ${activeTheme.text} ${activeTheme.border}`}
        >
          <h2 className="text-xl sm:text-2xl font-bold mb-8 pb-4 border-b border-current/10">
            {currentChapter?.name}
          </h2>
          <div style={{fontSize:`${fontSize}px`,lineHeight,fontFamily:fonts[layout.family][1],gap:layout.para}} className="flex flex-col">
            {paragraphs.map((p, idx) => (
              <p
                key={idx}
                onClick={() => ttsSpeaking && playParagraphLoop(idx, paragraphs)}
                style={{ textIndent: '2em' }}
                className={`rounded-lg px-2 py-1 transition-colors ${
                  idx === activeParaIdx
                    ? 'bg-emerald-500/20 ring-1 ring-emerald-400/40'
                    : ttsSpeaking
                    ? 'hover:bg-white/5 cursor-pointer'
                    : ''
                }`}
              >
                {p}
              </p>
            ))}
          </div>

          <div className="mt-12 pt-6 border-t border-current/10 flex items-center justify-between text-xs">
            <button
              onClick={() => {
                if (chapterIndex <= 0) return;
                if (ttsSpeaking) setActiveParaIdx(-1);
                setChapterIndex(chapterIndex - 1);
                topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              disabled={chapterIndex <= 0}
              className="px-5 py-2.5 rounded-xl bg-black/15 hover:bg-black/25 border border-current/15 disabled:opacity-40 cursor-pointer"
            >
              上一章
            </button>
            <span className="opacity-60 font-mono">
              {chapterIndex + 1} / {chapters.length}
            </span>
            <button
              onClick={() => {
                if (chapterIndex + 1 >= chapters.length) return;
                if (ttsSpeaking) setActiveParaIdx(-1);
                setChapterIndex(chapterIndex + 1);
                topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              disabled={chapterIndex + 1 >= chapters.length}
              className="px-5 py-2.5 rounded-xl bg-white text-black hover:bg-zinc-200 font-semibold disabled:opacity-40 cursor-pointer"
            >
              下一章
            </button>
          </div>
        </article>
      )}

      <CrossMediaBar
        title={detail?.title || novelItem.title}
        currentDomain="novel"
        onJump={(dom, kw) => {
          stopTts();
          onJumpCrossMedia?.(dom, kw);
        }}
      />

      {currentChapter && <ChapterTickRail
        chapters={chapters}
        chapterIndex={chapterIndex}
        unitLabel="章"
        onSelectChapter={(idx) => {
          if (ttsSpeaking) setActiveParaIdx(-1);
          setDetailError('');
          setChapterIndex(idx);
          topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }}
      />}
    </div>
  );
}
