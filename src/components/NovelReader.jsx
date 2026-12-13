import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookText,
  Download,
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

  const [theme, setTheme] = useState(settings?.readerTheme || 'obsidian');
  const [fontSize, setFontSize] = useState(settings?.readerFontSize || 18);
  const [lineHeight, setLineHeight] = useState(settings?.readerLineHeight || 1.85);

  // TTS Audiobook state
  const [voices, setVoices] = useState([]);
  const [ttsVoice, setTtsVoice] = useState(settings?.ttsVoice || 'zh-CN-XiaoxiaoNeural');
  const [ttsRate, setTtsRate] = useState(settings?.ttsRate || '+0%');
  const [ttsSpeaking, setTtsSpeaking] = useState(false);
  const [activeParaIdx, setActiveParaIdx] = useState(-1);

  const ttsAbortRef = useRef(false);
  const ttsAudioRef = useRef(null);
  const prefetchRef = useRef(new Map());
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

    window.animeBox?.novel
      .details(novelItem.sourceId, novelItem)
      .then((res) => {
        if (cancelled) return;
        setDetail(res);
        if (typeof initialContext?.chapterIndex === 'number' && res?.chapters?.[initialContext.chapterIndex]) {
          setChapterIndex(initialContext.chapterIndex);
        } else {
          setChapterIndex(0);
        }
      })
      .catch((err) => {
        if (!cancelled) setDetailError(err.message || '书籍目录加载失败');
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });

    return () => {
      cancelled = true;
    };
  }, [novelItem.sourceId, novelItem.detailUrl]);

  const chapters = detail?.chapters || [];
  const currentChapter = chapters[chapterIndex] || null;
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
      setLoadingText(true);
      setTextError('');
      const key = `${novelItem.sourceId}::${currentChapter.url}`;
      try {
        let res = prefetchRef.current.get(key);
        if (!res) {
          res = await window.animeBox.novel.chapterContent(novelItem.sourceId, currentChapter);
        }
        if (cancelled) return;
        if (!res?.ok || !res.text) {
          setChapterText('');
          setTextError('章节正文抓取为空，请切换其他书源重试');
        } else {
          setChapterText(res.text);
          onSaveHistory?.({
            key: novelKey,
            mediaType: 'novel',
            title: detail?.title || novelItem.title,
            cover: detail?.cover || novelItem.cover,
            sourceId: novelItem.sourceId,
            sourceName: novelItem.sourceName,
            category: novelItem.category || 'novel',
            detailUrl: novelItem.detailUrl,
            chapterIndex,
            episodeName: currentChapter.name,
            currentTime: chapterIndex + 1,
            duration: chapters.length || 1,
          });
          // Prefetch next chapter
          const nextCh = chapters[chapterIndex + 1];
          if (nextCh) {
            const nextKey = `${novelItem.sourceId}::${nextCh.url}`;
            if (!prefetchRef.current.has(nextKey)) {
              window.animeBox.novel
                .chapterContent(novelItem.sourceId, nextCh)
                .then((nres) => nres?.ok && prefetchRef.current.set(nextKey, nres))
                .catch(() => {});
            }
          }
        }
      } catch (err) {
        if (!cancelled) setTextError(err.message || '章节正文加载失败');
      } finally {
        if (!cancelled) setLoadingText(false);
      }
    };

    loadChapter();
    return () => {
      cancelled = true;
    };
  }, [novelItem.sourceId, currentChapter?.url]);

  const stopTts = () => {
    ttsAbortRef.current = true;
    setTtsSpeaking(false);
    setActiveParaIdx(-1);
    if (ttsAudioRef.current) {
      ttsAudioRef.current.pause();
      ttsAudioRef.current.removeAttribute('src');
    }
    try {
      window.speechSynthesis?.cancel();
    } catch {}
  };

  const playParagraphLoop = async (startIdx, paras) => {
    ttsAbortRef.current = false;
    setTtsSpeaking(true);
    onAudioPlaybackStarted?.();

    for (let i = startIdx; i < paras.length; i += 1) {
      if (ttsAbortRef.current) return;
      setActiveParaIdx(i);
      const text = paras[i];
      try {
        const res = await window.animeBox.tts.synthesize({ text, voice: ttsVoice, rate: ttsRate });
        if (ttsAbortRef.current) return;

        if (res?.ok && res?.dataUrl) {
          await new Promise((resolve) => {
            const audio = ttsAudioRef.current || new Audio();
            ttsAudioRef.current = audio;
            audio.src = res.dataUrl;
            audio.onended = resolve;
            audio.onerror = resolve;
            audio.play().catch(resolve);
          });
        } else if (res?.fallbackWebSpeech && window.speechSynthesis) {
          await new Promise((resolve) => {
            const u = new SpeechSynthesisUtterance(text);
            u.lang = 'zh-CN';
            u.onend = resolve;
            u.onerror = resolve;
            window.speechSynthesis.speak(u);
          });
        }
      } catch {
        // skip paragraph errors gracefully
      }
    }

    if (!ttsAbortRef.current) {
      if (chapterIndex + 1 < chapters.length) {
        setChapterIndex((idx) => idx + 1);
      } else {
        stopTts();
      }
    }
  };

  // Continue TTS seamlessly when chapter flips while ttsSpeaking
  useEffect(() => {
    if (ttsSpeaking && !loadingText && paragraphs.length > 0 && activeParaIdx === -1) {
      playParagraphLoop(0, paragraphs);
    }
  }, [loadingText, paragraphs.length]);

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
      sourceId: novelItem.sourceId,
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
              {novelItem.sourceName} · {currentChapter?.name || '加载目录...'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => setTocOpen((v) => !v)}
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
            排版与听书设置
          </button>

          <button
            onClick={handleToggleTts}
            disabled={!paragraphs.length}
            className={`px-3 py-1.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 ${
              ttsSpeaking
                ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                : 'bg-white/[0.06] hover:bg-white/[0.12] border-white/[0.08] text-white'
            }`}
          >
            {ttsSpeaking ? <Square className="w-3 h-3 fill-current" /> : <Headphones className="w-3.5 h-3.5" />}
            {ttsSpeaking ? '停止听书' : '听书'}
          </button>

          <button
            onClick={() => handleExport('epub')}
            disabled={!chapters.length}
            className="px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            {exportMsg || '导出 EPUB'}
          </button>
          <button
            onClick={() => handleExport('txt')}
            disabled={!chapters.length}
            className="px-2.5 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-zinc-300 cursor-pointer"
          >
            TXT
          </button>

          <button
            onClick={() =>
              onToggleFavorite({
                key: novelKey,
                mediaType: 'novel',
                title: detail?.title || novelItem.title,
                cover: detail?.cover || novelItem.cover,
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
                min={14}
                max={28}
                value={fontSize}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setFontSize(v);
                  onUpdateSettings?.({ readerFontSize: v });
                }}
                className="flex-1 accent-white"
              />
            </div>
            <div className="flex items-center gap-3">
              <span className="text-zinc-400">行距 {lineHeight}</span>
              <input
                type="range"
                min={1.4}
                max={2.4}
                step={0.05}
                value={lineHeight}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setLineHeight(v);
                  onUpdateSettings?.({ readerLineHeight: v });
                }}
                className="flex-1 accent-white"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="text-zinc-400 font-semibold">听书音色与语速（Edge Neural / 系统语音）</div>
            <div className="flex flex-wrap gap-2">
              <select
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
            <p className="text-[11px] text-zinc-500">
              点击任意正文段落即可从该段开始连续朗读，播完本章自动翻至下一章。
            </p>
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
                    setChapterIndex(idx);
                    setTocOpen(false);
                    topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                  className={`px-3 py-2 rounded-xl text-left text-xs truncate border cursor-pointer ${
                    idx === chapterIndex
                      ? 'bg-white text-black border-white font-semibold'
                      : 'bg-white/[0.03] border-white/[0.07] text-zinc-300 hover:bg-white/[0.08]'
                  }`}
                  title={ch.name}
                >
                  {ch.name}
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
          <span className="text-xs">正在净化排版并加载章节正文...</span>
        </div>
      ) : detailError || textError ? (
        <div className="rounded-3xl border border-white/[0.06] bg-[#111218] py-20 px-6 flex flex-col items-center gap-3 text-center">
          <AlertTriangle className="w-8 h-8 text-amber-400" />
          <p className="text-sm text-zinc-200">{detailError || textError}</p>
        </div>
      ) : (
        <article
          className={`rounded-3xl border p-6 sm:p-12 shadow-2xl transition-colors ${activeTheme.bg} ${activeTheme.text} ${activeTheme.border}`}
        >
          <h2 className="text-xl sm:text-2xl font-bold mb-8 pb-4 border-b border-current/10">
            {currentChapter?.name}
          </h2>
          <div style={{ fontSize: `${fontSize}px`, lineHeight }} className="space-y-4">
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

      <ChapterTickRail
        chapters={chapters}
        chapterIndex={chapterIndex}
        unitLabel="章"
        onSelectChapter={(idx) => {
          if (ttsSpeaking) setActiveParaIdx(-1);
          setChapterIndex(idx);
          topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }}
      />
    </div>
  );
}
