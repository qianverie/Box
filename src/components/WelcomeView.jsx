import { useModules } from '../modules';
import { quickPlayList } from '../modules/music/discovery.mjs';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CalendarDays,
  Clock,
  Coffee,
  Crown,
  Dice5,
  Disc3,
  FileText,
  Film,
  Flame,
  Loader2,
  NotebookPen,
  Play,
  User,
} from 'lucide-react';

const FALLBACK_GRADIENTS = [
  'from-indigo-900/70 via-[#151824] to-[#0b0c12]',
  'from-rose-900/60 via-[#1b151e] to-[#0b0c12]',
  'from-sky-900/65 via-[#131b24] to-[#0b0c12]',
  'from-amber-900/55 via-[#1d1812] to-[#0b0c12]',
];

function PosterImg({ src, alt, className = '', fallbackLabel = '', icon: Icon = Film }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    const grad = FALLBACK_GRADIENTS[(alt || fallbackLabel || '').length % FALLBACK_GRADIENTS.length];
    return (
      <div className={`bg-gradient-to-br ${grad} flex flex-col items-center justify-center p-2 text-center ${className}`}>
        <Icon className="w-5 h-5 text-white/40 mb-1 shrink-0" />
        {(fallbackLabel || alt) && (
          <span className="text-[10px] font-medium text-white/70 line-clamp-2 leading-tight">
            {fallbackLabel || alt}
          </span>
        )}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt || ''}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

function formatDuration(totalSec) {
  const s = Math.max(0, Math.floor(Number(totalSec || 0)));
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} 分钟`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return remM > 0 ? `${h}h ${remM}m` : `${h} 小时`;
}

function SessionDuration({ clock }) {
  const read = () => {
    const running = clock?.started != null ? performance.now() - clock.started : 0;
    return formatDuration(((clock?.total || 0) + running) / 1000);
  };
  const [text, setText] = useState(read);
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) setText(read()); }, 1000);
    return () => clearInterval(timer);
  }, [clock]);
  return text;
}

function getTimeContext(personalMode) {
  const now = new Date();
  const h = now.getHours();
  const hh = String(h).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const weeks = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const dateLabel = `${now.getMonth() + 1}/${now.getDate()} ${weeks[now.getDay()]}`;

  let greeting = '欢迎回来';
  if (h >= 0 && h < 5) {
    greeting = personalMode ? '深夜好，前辈' : '夜深了';
  } else if (h >= 5 && h < 11) {
    greeting = personalMode ? '早安，前辈' : '早安';
  } else if (h >= 11 && h < 14) {
    greeting = personalMode ? '午安，前辈' : '午安';
  } else if (h >= 14 && h < 18) {
    greeting = personalMode ? '下午好，前辈' : '下午好';
  } else {
    greeting = personalMode ? '晚上好，前辈' : '晚上好';
  }
  return { clock: `${hh}:${mm}`, dateLabel, greeting };
}

export default function WelcomeView({
  personalMode = false,
  history = [],
  calendar = null,
  feeds = null,
  usageStats = null,
  sessionClock,
  activeTrack = null,
  resolvedTrack = null,
  onNavigateDomain,
  onQuickSearch,
  onResumeHistory,
  onOpenDirectItem,
  onPlayTrack, onResumeTrack, playing,
  onOpenMusicStage,
  onUsageMetaChange,
}) {
  const [tick, setTick] = useState(0);
  const registry = useModules();
  const video = !!registry.get('video');
  const music = !!registry.get('music');
  const [neteaseStatus, setNeteaseStatus] = useState({ loggedIn: false, profile: null });
  const [quickPlayingMusic, setQuickPlayingMusic] = useState(false);

  const [breakTotalSec, setBreakTotalSec] = useState(0);
  const [breakLeftSec, setBreakLeftSec] = useState(0);
  const [breakDone, setBreakDone] = useState(false);

  const [memo, setMemo] = useState(usageStats?.quickNotes || '');
  const [memoSaved, setMemoSaved] = useState(false);
  const memoInitRef = useRef(false);

  useEffect(() => {
    if (!memoInitRef.current && usageStats?.quickNotes !== undefined) {
      setMemo(usageStats.quickNotes || '');
      memoInitRef.current = true;
    }
  }, [usageStats?.quickNotes]);

  useEffect(() => {
    let alive = true;
    let request = 0;
    const reload = () => {
      const id = ++request;
      setNeteaseStatus({loggedIn:false,profile:null});
      if (music) window.animeBox?.music?.neteaseStatus?.({ forceRefresh: false })
        .then(st => { if (alive && id === request && st) setNeteaseStatus(st); }).catch(() => {});
    };
    reload();
    const off = window.animeBox.windows.onEvent(e => { if (e.type === 'netease-changed') reload(); });
    const t = setInterval(() => setTick((x) => x + 1), 30000);
    return () => { alive = false; off(); clearInterval(t); };
  }, [music]);

  useEffect(() => {
    if (!breakTotalSec) return undefined;
    const t = setInterval(() => {
      setBreakLeftSec((prev) => {
        if (prev <= 1) {
          clearInterval(t);
          setBreakTotalSec(0);
          setBreakDone(true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [breakTotalSec]);

  const timeCtx = useMemo(() => getTimeContext(personalMode), [tick, personalMode]);

  const saveMemo = async (val) => {
    try {
      const updated = await window.animeBox?.usage?.updateMeta({ quickNotes: val });
      if (updated) {
        onUsageMetaChange?.(updated);
        setMemoSaved(true);
        setTimeout(() => setMemoSaved(false), 1800);
      }
    } catch {
      // ignore
    }
  };

  const todayDayObj = useMemo(() => {
    const days = calendar?.days || [];
    const jsDay = new Date().getDay();
    const todayBgmId = jsDay === 0 ? 7 : jsDay;
    return days.find((d) => d.weekday?.id === todayBgmId) || days[0] || null;
  }, [calendar]);

  const todayBangumi = (todayDayObj?.items || []).slice(0, 6);

  const continueItems = useMemo(() => {
    if (history.length > 0) return history.slice(0, 3).map((h) => ({ kind: 'history', item: h }));
    const fallback = [...(feeds?.anime || []).slice(0, 2), ...(feeds?.movies || []).slice(0, 2)];
    return fallback.slice(0, 3).map((f) => ({ kind: 'feed', item: f }));
  }, [history, feeds]);

  const weekBars = usageStats?.weekBars || [];
  const maxWeekSec = Math.max(60, ...weekBars.map((b) => b.totalSec || 0));
  const domainMeta = [
    { id: 'video', label: '影视', color: 'bg-emerald-400', sec: usageStats?.domains?.video || 0 },
    { id: 'comic', label: '漫画', color: 'bg-sky-400', sec: usageStats?.domains?.comic || 0 },
    { id: 'novel', label: '小说', color: 'bg-amber-400', sec: usageStats?.domains?.novel || 0 },
    { id: 'music', label: '音乐', color: 'bg-violet-400', sec: usageStats?.domains?.music || 0 },
    { id: 'platforms', label: '分栏', color: 'bg-rose-400', sec: usageStats?.domains?.platforms || 0 },
  ];
  const domainSumSec = Math.max(1, domainMeta.reduce((acc, d) => acc + d.sec, 0));

  const handleLuckyPick = () => {
    const pool = [...(feeds?.anime || []), ...(feeds?.movies || []), ...(feeds?.series || [])];
    if (pool.length > 0) {
      onOpenDirectItem?.(pool[Math.floor(Math.random() * pool.length)]);
      return;
    }
    if (todayBangumi.length > 0) {
      const pick = todayBangumi[Math.floor(Math.random() * todayBangumi.length)];
      onQuickSearch?.('video', pick.nameCn || pick.name);
      return;
    }
    onNavigateDomain?.('video', 'discover');
  };

  const handleQuickPlayNetease = async () => {
    if (activeTrack) {
      if (resolvedTrack?.awaitingPlay) onResumeTrack?.();
      onOpenMusicStage?.();
      return;
    }
    setQuickPlayingMusic(true);
    try {
      const res = await window.animeBox?.music?.discover?.({ force: false });
      const firstList = quickPlayList(res,neteaseStatus);
      if (firstList.length > 0) {
        onPlayTrack?.(firstList[0], firstList, 0);
      } else {
        onNavigateDomain?.('music', 'discover');
      }
    } catch {
      onNavigateDomain?.('music', 'discover');
    } finally {
      setQuickPlayingMusic(false);
    }
  };

  const startBreakTimer = (minutes) => {
    setBreakDone(false);
    setBreakTotalSec(minutes * 60);
    setBreakLeftSec(minutes * 60);
  };

  const formatTimer = (sec) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const mediaBadge = (item) => {
    if (item.mediaType === 'comic') return '漫画';
    if (item.mediaType === 'novel') return '小说';
    if (item.category === 'movie') return '电影';
    if (item.category === 'series') return '剧集';
    return '动漫';
  };

  const mediaIcon = (item) => {
    if (item.mediaType === 'comic') return BookOpen;
    if (item.mediaType === 'novel') return FileText;
    return Film;
  };

  const progressText = (item) => {
    if (item.mediaType === 'comic') return `第 ${(item.chapterIndex || 0) + 1} 话`;
    if (item.mediaType === 'novel') return `第 ${(item.chapterIndex || 0) + 1} 章`;
    return item.episodeName || `第 ${(item.episodeIndex || 0) + 1} 集`;
  };

  return (
    <div className="max-w-[1380px] mx-auto px-5 sm:px-7 py-4 lg:h-[calc(100vh-54px)] flex flex-col gap-3.5 overflow-y-auto">
      {/* Slim Top Command & Greeting Strip */}
      <header className="anim-hero shrink-0 flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#0b0d14]/90 px-5 py-3">
        <div className="flex items-center gap-4 min-w-0">
          <div className="hidden sm:flex flex-col items-center justify-center px-3 py-1 rounded-xl bg-white/[0.05] border border-white/[0.08] shrink-0">
            <span className="text-sm font-bold font-mono text-white leading-tight">{timeCtx.clock}</span>
            <span className="text-[10px] text-zinc-400">{timeCtx.dateLabel}</span>
          </div>
              <h1 className="text-lg sm:text-xl font-bold text-white tracking-tight truncate">{timeCtx.greeting}</h1>
        </div>

        {/* Random selection */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {video && <button
            onClick={handleLuckyPick}
            className="h-9 px-3 rounded-xl bg-white/[0.05] hover:bg-white/[0.11] border border-white/[0.08] text-xs text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
            title="随机推送一部热门番剧或电影"
          >
            <Dice5 className="w-3.5 h-3.5" />
            手气不错
          </button>}

        </div>
      </header>

      {/* Main Single-Screen 12-Col Bento Grid */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3.5">
        {/* Column 1 (5 cols): Visual Continue Posters */}
        <div className="lg:col-span-5 flex flex-col gap-3.5 min-h-0">
          {/* Continue Watching / Reading Poster Showcase */}
          <section className="flex-1 min-h-0 rounded-2xl border border-white/[0.08] bg-[#0b0d14]/90 p-4 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <span className="w-1.5 h-4 rounded-full bg-white" />
                <h2 className="text-sm font-bold text-white">
                  {history.length > 0 ? '接着上次继续' : '精选即点即看'}
                </h2>
              </div>

            </div>

            {continueItems.length > 0 ? (
              <div className="anim-stagger flex-1 min-h-0 grid grid-cols-3 gap-3">
                {continueItems.map((entry, idx) => {
                  const it = entry.item;
                  const isHist = entry.kind === 'history';
                  return (
                    <button
                      key={`${it.key || it.detailUrl}-${idx}`}
                      onClick={() => (isHist ? onResumeHistory?.(it) : onOpenDirectItem?.(it))}
                      className="group card-sheen card-elevate relative h-full min-h-[175px] rounded-2xl overflow-hidden border border-white/[0.08] hover:border-white/30 bg-[#12141e] text-left cursor-pointer"
                    >
                      <PosterImg
                        src={it.cover}
                        alt={it.title}
                        fallbackLabel={it.title}
                        icon={mediaIcon(it)}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-transparent pointer-events-none" />
                      <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded-md bg-black/65 backdrop-blur-md border border-white/10 text-[10px] text-zinc-200">
                        {mediaBadge(it)}
                      </span>
                      <div className="absolute top-2 right-2 w-7 h-7 rounded-full bg-white text-black flex items-center justify-center opacity-0 group-hover:opacity-100 scale-90 group-hover:scale-100 transition-all shadow-lg">
                        <Play className="w-3.5 h-3.5 fill-black ml-0.5" />
                      </div>
                      <div className="absolute bottom-2.5 left-2.5 right-2.5">
                        <div className="text-xs font-bold text-white truncate">{it.title}</div>
                        <div className="text-[10px] text-zinc-300 truncate mt-0.5">
                          {isHist ? progressText(it) : (it.remarks && !it.remarks.includes(it.sourceName) ? it.remarks : it.author || '')}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="flex-1 flex items-center justify-center text-xs text-zinc-500">
                暂无观看记录
              </div>
            )}
          </section>

          {!registry.list.length && <div className="text-sm text-zinc-400">所有模块均已停用，可在设置的「模块管理」中恢复。</div>}
        </div>

        {/* Column 2 (4 cols): Today's Bangumi Schedule + Rest Timer & Memo */}
        <div className="lg:col-span-4 flex flex-col gap-3.5 min-h-0">
          {/* Today's Bangumi */}
          {video && <section className="flex-1 min-h-0 rounded-2xl border border-white/[0.08] bg-[#0b0d14]/90 p-4 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <CalendarDays className="w-4 h-4 text-zinc-300" />
                <h2 className="text-sm font-bold text-white">
                  今日周更 ({todayDayObj?.weekday?.cn || '本周'})
                </h2>
              </div>
              <button
                onClick={() => onNavigateDomain?.('video', 'schedule')}
                className="text-[11px] text-zinc-400 hover:text-white inline-flex items-center gap-0.5 cursor-pointer"
              >
                完整番表 <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            {todayBangumi.length > 0 ? (
              <div className="anim-stagger flex-1 min-h-0 grid grid-cols-3 grid-rows-2 gap-2.5">
                {todayBangumi.map((bgm) => {
                  const title = bgm.nameCn || bgm.name;
                  return (
                    <button
                      key={bgm.id}
                      onClick={() => onQuickSearch?.('video', title)}
                      className="group card-sheen card-elevate relative h-full min-h-[120px] rounded-xl overflow-hidden border border-white/[0.08] hover:border-white/30 bg-[#12141e] text-left cursor-pointer"
                      title={title}
                    >
                      <PosterImg
                        src={bgm.cover}
                        alt={title}
                        fallbackLabel={title}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent pointer-events-none" />
                      {bgm.score && (
                        <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-black/65 backdrop-blur-md border border-white/10 text-[10px] font-mono text-amber-300">
                          ★ {bgm.score}
                        </span>
                      )}
                      <div className="absolute bottom-2 left-2 right-2">
                        <div className="text-[11px] font-semibold text-white line-clamp-2 leading-snug drop-shadow">
                          {title}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="flex-1 flex items-center justify-center text-xs text-zinc-500">
                正在同步 Bangumi 今日番表...
              </div>
            )}
          </section>}

          {/* Compact Utility Stack: Eye-Care Countdown + Quick Watch Memo */}
          <section className="shrink-0 rounded-2xl border border-white/[0.08] bg-[#0b0d14]/90 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <Coffee className="w-3.5 h-3.5 text-amber-300" />
                <span>护眼小憩</span>
                <span className="text-[11px] font-normal text-zinc-500 font-mono">
                  本次 <SessionDuration clock={sessionClock}/>
                </span>
              </div>
              <div className="flex items-center gap-1">
                {breakLeftSec > 0 ? (
                  <button
                    onClick={() => {
                      setBreakTotalSec(0);
                      setBreakLeftSec(0);
                    }}
                    className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/30 font-mono text-[11px] text-amber-200 cursor-pointer"
                    title="点击取消计时"
                  >
                    {formatTimer(breakLeftSec)} ✕
                  </button>
                ) : breakDone ? (
                  <button
                    onClick={() => setBreakDone(false)}
                    className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/30 text-[11px] text-emerald-300 animate-pulse cursor-pointer"
                  >
                    休息一下吧 ✓
                  </button>
                ) : (
                  [15, 25, 45].map((m) => (
                    <button
                      key={m}
                      onClick={() => startBreakTimer(m)}
                      className="px-2 py-0.5 rounded-md bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-[10px] text-zinc-300 cursor-pointer"
                    >
                      {m}m
                    </button>
                  ))
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 rounded-xl bg-black/45 border border-white/[0.07] px-2.5 py-1.5">
              <NotebookPen className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <input
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
                onBlur={() => saveMemo(memo)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur();
                  }
                }}
                placeholder="便签"
                className="flex-1 bg-transparent text-xs text-zinc-200 placeholder-zinc-600 outline-none"
              />
              {memoSaved && <span className="text-[10px] text-emerald-400 shrink-0">已存</span>}
            </div>
          </section>
        </div>

        {/* Column 3 (3 cols): NetEase Cloud Hub + Compact Usage Telemetry */}
        <div className="lg:col-span-3 flex flex-col gap-3.5 min-h-0">
          {/* NetEase Account & Music Card */}
          {music && <section className="rounded-2xl border border-white/[0.08] bg-[#0b0d14]/90 p-4 flex flex-col justify-between gap-3 relative overflow-hidden shrink-0">
            {resolvedTrack?.cover && (
              <img
                src={resolvedTrack.cover}
                alt=""
                className="absolute inset-0 w-full h-full object-cover opacity-20 blur-2xl pointer-events-none"
              />
            )}
            <div className="relative z-10 flex items-center justify-end">
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] border ${
                  neteaseStatus.loggedIn
                    ? 'bg-emerald-500/15 border-emerald-400/25 text-emerald-300'
                    : 'bg-white/[0.06] border-white/[0.08] text-zinc-400'
                }`}
              >
                {neteaseStatus.loggedIn ? '已连接' : '未绑定'}
              </span>
            </div>

            <div className="relative z-10 flex items-center gap-3">
              {neteaseStatus.loggedIn && neteaseStatus.profile?.avatarUrl ? (
                <img
                  src={neteaseStatus.profile.avatarUrl}
                  alt={neteaseStatus.profile.nickname}
                  className="w-10 h-10 rounded-full object-cover border border-white/20 shrink-0"
                />
              ) : (
                <div className="w-10 h-10 rounded-full bg-white/[0.07] border border-white/[0.1] flex items-center justify-center shrink-0">
                  {activeTrack ? (
                    <Disc3 className="w-5 h-5 text-emerald-300" />
                  ) : (
                    <User className="w-4 h-4 text-zinc-400" />
                  )}
                </div>
              )}
              <div className="min-w-0">
                <div className="text-sm font-bold text-white flex items-center gap-1 truncate">
                  <span className="truncate">
                    {neteaseStatus.loggedIn ? neteaseStatus.profile?.nickname : '网易云音乐'}
                  </span>
                  {neteaseStatus.profile?.vipType > 0 && <Crown className="w-3.5 h-3.5 text-amber-300 shrink-0" />}
                </div>
                {activeTrack && <div className="text-[11px] text-zinc-400 truncate mt-0.5">
                  {resolvedTrack?.awaitingPlay ? '上次播放' : playing ? '正在播放' : '当前曲目'} · {activeTrack.title}
                </div>}
              </div>
            </div>

            <div className="relative z-10 grid grid-cols-1 gap-1.5">
              <button
                onClick={handleQuickPlayNetease}
                disabled={quickPlayingMusic}
                className="w-full py-2 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {quickPlayingMusic ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5 fill-black" />
                )}
                {activeTrack ? (resolvedTrack?.awaitingPlay ? '继续上次播放' : '全屏歌词舞台') : neteaseStatus.loggedIn ? '连播每日推荐' : '速听网易云精选'}
              </button>
              <button
                onClick={() => onNavigateDomain?.('music', neteaseStatus.loggedIn ? 'library' : 'discover')}
                className="w-full py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[11px] text-zinc-300 cursor-pointer"
              >
                {neteaseStatus.loggedIn ? '进入我的网易云歌单' : '绑定网易云 / 搜歌'}
              </button>
            </div>
          </section>}

          {/* Compact Telemetry Card */}
          <section className="flex-1 min-h-0 rounded-2xl border border-white/[0.08] bg-[#0b0d14]/90 p-4 flex flex-col justify-between gap-2.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-[10px] text-zinc-500 uppercase tracking-widest flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  使用统计
                </div>
                <div className="flex items-baseline gap-1.5 mt-1">
                  <span className="text-xl font-bold text-white font-mono">
                    {formatDuration(usageStats?.todaySec || 0)}
                  </span>
                  <span className="text-[11px] text-zinc-400">今日</span>
                </div>
              </div>
              <div className="text-right">
                <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/25 text-[10px] text-amber-200 inline-flex items-center gap-1">
                  <Flame className="w-2.5 h-2.5" />
                  连续 {usageStats?.streakDays || 1} 天
                </span>
                <div className="text-[10px] text-zinc-500 font-mono mt-1">
                  累计 {formatDuration(usageStats?.totalSec || 0)}
                </div>
              </div>
            </div>

            {/* Compact 7-day bars */}
            <div className="flex-1 min-h-[60px] flex items-end justify-between gap-1.5 pt-2">
              {weekBars.map((bar, idx) => {
                const isToday = idx === weekBars.length - 1;
                const pct = bar.totalSec > 0 ? Math.max(16, Math.round((bar.totalSec / maxWeekSec) * 100)) : 10;
                return (
                  <div
                    key={bar.date}
                    className="flex-1 flex flex-col items-center justify-end gap-1 h-full group"
                    title={`${bar.date}：${formatDuration(bar.totalSec)}`}
                  >
                    <div className="w-full flex-1 flex items-end">
                      <div
                        style={{ height: `${pct}%` }}
                        className={`w-full rounded-t-md transition-all ${
                          isToday
                            ? 'bg-white'
                            : bar.totalSec > 0
                            ? 'bg-white/30 group-hover:bg-white/50'
                            : 'bg-white/[0.07]'
                        }`}
                      />
                    </div>
                    <span className={`text-[9px] font-mono ${isToday ? 'text-white' : 'text-zinc-500'}`}>
                      {bar.label}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Domain split bar */}
            <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
              <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden flex">
                {domainMeta.map((d) => {
                  const w = (d.sec / domainSumSec) * 100;
                  if (w <= 0) return null;
                  return <div key={d.id} style={{ width: `${w}%` }} className={d.color} title={`${d.label}: ${formatDuration(d.sec)}`} />;
                })}
              </div>
              <div className="grid grid-cols-3 gap-x-2 gap-y-0.5 text-[10px] text-zinc-400">
                {domainMeta.map((d) => (
                  <span key={d.id} className="inline-flex items-center gap-1 truncate">
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${d.color}`} />
                    {d.label} {formatDuration(d.sec)}
                  </span>
                ))}
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
