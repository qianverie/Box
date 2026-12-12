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
  Heart,
  LayoutGrid,
  Loader2,
  Music2,
  NotebookPen,
  Play,
  Radio,
  Search,
  ShieldCheck,
  Sparkles,
  Tv,
  User,
} from 'lucide-react';

function formatDuration(totalSec) {
  const s = Math.max(0, Math.floor(Number(totalSec || 0)));
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} 分钟`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return remM > 0 ? `${h}h ${remM}m` : `${h} 小时`;
}

function getTimeContext(personalMode) {
  const now = new Date();
  const h = now.getHours();
  const mm = String(now.getMinutes()).padStart(2, '0');
  const hh = String(h).padStart(2, '0');
  const weeks = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const dateLabel = `${now.getMonth() + 1}月${now.getDate()}日 · ${weeks[now.getDay()]}`;

  let greeting = '欢迎回来';
  let subtitle = '全源影视、漫画、小说与无损音乐已就绪。';
  if (h >= 0 && h < 5) {
    greeting = personalMode ? '深夜好，前辈' : '夜深了';
    subtitle = personalMode
      ? '这么晚还没睡啊……看一集番或听两首轻音乐就早点休息吧。'
      : '夜猫子模式开启 · 选一部新番或播一张歌单陪你收尾今天。';
  } else if (h >= 5 && h < 11) {
    greeting = personalMode ? '早安，前辈' : '早安';
    subtitle = personalMode
      ? '新的一天开始了，今天想先补哪部番还是翻两章小说？'
      : '开启清爽一天 · 今日更新与推荐已就绪。';
  } else if (h >= 11 && h < 14) {
    greeting = personalMode ? '午安，前辈' : '午安';
    subtitle = personalMode
      ? '午休时间别只顾着发呆，点首喜欢的歌顺便摸会鱼吧。'
      : '午间放松时刻 · 挑选喜欢的视频、漫画或音乐。';
  } else if (h >= 14 && h < 18) {
    greeting = personalMode ? '下午好，前辈' : '下午好';
    subtitle = '全平台登录态与书架进度已同步，随时继续。';
  } else {
    greeting = personalMode ? '晚上好，前辈' : '晚上好';
    subtitle = personalMode
      ? '辛苦一天了，今晚把剩下的进度一次性补完吧？'
      : '夜晚黄金档 · 追番、看漫、听歌一站切换。';
  }

  return { clock: `${hh}:${mm}`, dateLabel, greeting, subtitle };
}

export default function WelcomeView({
  brandName = '追番盒',
  personalMode = false,
  history = [],
  favorites = [],
  downloads = [],
  calendar = null,
  feeds = null,
  usageStats = null,
  sessionSeconds = 0,
  blockedCount = 0,
  activeTrack = null,
  resolvedTrack = null,
  onNavigateDomain,
  onQuickSearch,
  onResumeHistory,
  onOpenDirectItem,
  onPlayTrack,
  onOpenMusicStage,
  onOpenAdBlock,
  onUsageMetaChange,
}) {
  const [tick, setTick] = useState(0);
  const [omniDomain, setOmniDomain] = useState('video');
  const [omniQuery, setOmniQuery] = useState('');
  const [neteaseStatus, setNeteaseStatus] = useState({ loggedIn: false, profile: null });
  const [quickPlayingMusic, setQuickPlayingMusic] = useState(false);

  // Break / Eye-care countdown mini widget
  const [breakTotalSec, setBreakTotalSec] = useState(0);
  const [breakLeftSec, setBreakLeftSec] = useState(0);
  const [breakDone, setBreakDone] = useState(false);

  // Quick memo scratchpad
  const [memo, setMemo] = useState(usageStats?.quickNotes || '');
  const [memoSavedAt, setMemoSavedAt] = useState(0);
  const memoInitRef = useRef(false);

  useEffect(() => {
    if (!memoInitRef.current && usageStats?.quickNotes !== undefined) {
      setMemo(usageStats.quickNotes || '');
      memoInitRef.current = true;
    }
  }, [usageStats?.quickNotes]);

  useEffect(() => {
    window.animeBox?.music?.neteaseStatus?.().then((st) => st && setNeteaseStatus(st)).catch(() => {});
    const t = setInterval(() => setTick((x) => x + 1), 30000);
    return () => clearInterval(t);
  }, []);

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
        setMemoSavedAt(Date.now());
      }
    } catch {
      // ignore
    }
  };

  // Counts across domains
  const counts = useMemo(() => {
    let videoFav = 0;
    let comicFav = 0;
    let novelFav = 0;
    let musicFav = 0;
    for (const f of favorites) {
      if (f.mediaType === 'comic') comicFav += 1;
      else if (f.mediaType === 'novel') novelFav += 1;
      else if (f.mediaType === 'music') musicFav += 1;
      else videoFav += 1;
    }
    return {
      videoFav,
      comicFav,
      novelFav,
      musicFav,
      activeDownloads: downloads.filter((d) => d.status === 'downloading' || d.status === 'queued').length,
      doneDownloads: downloads.filter((d) => d.status === 'completed').length,
    };
  }, [favorites, downloads]);

  // Today's Bangumi weekday list
  const todayDayObj = useMemo(() => {
    const days = calendar?.days || [];
    const jsDay = new Date().getDay();
    const todayBgmId = jsDay === 0 ? 7 : jsDay;
    return days.find((d) => d.weekday?.id === todayBgmId) || days[0] || null;
  }, [calendar]);

  const todayBangumi = (todayDayObj?.items || []).slice(0, 6);

  // Continue watching / reading items (fallback to hot discover feeds if empty)
  const continueItems = useMemo(() => {
    if (history.length > 0) return history.slice(0, 4).map((h) => ({ kind: 'history', item: h }));
    const fallback = [...(feeds?.anime || []).slice(0, 2), ...(feeds?.movies || []).slice(0, 2)];
    return fallback.map((f) => ({ kind: 'feed', item: f }));
  }, [history, feeds]);

  // Ambient backdrop from active track or latest history/feed item
  const ambientCover =
    resolvedTrack?.cover ||
    activeTrack?.cover ||
    continueItems[0]?.item?.cover ||
    todayBangumi[0]?.images?.large ||
    '';

  // Usage bars & domain breakdown
  const weekBars = usageStats?.weekBars || [];
  const maxWeekSec = Math.max(60, ...weekBars.map((b) => b.totalSec || 0));
  const domainMeta = [
    { id: 'video', label: '影视', color: 'bg-emerald-400', dot: 'text-emerald-400', sec: usageStats?.domains?.video || 0 },
    { id: 'comic', label: '漫画', color: 'bg-sky-400', dot: 'text-sky-400', sec: usageStats?.domains?.comic || 0 },
    { id: 'novel', label: '小说', color: 'bg-amber-400', dot: 'text-amber-400', sec: usageStats?.domains?.novel || 0 },
    { id: 'music', label: '音乐', color: 'bg-violet-400', dot: 'text-violet-400', sec: usageStats?.domains?.music || 0 },
    { id: 'platforms', label: '分栏', color: 'bg-rose-400', dot: 'text-rose-400', sec: usageStats?.domains?.platforms || 0 },
  ];
  const domainSumSec = Math.max(1, domainMeta.reduce((acc, d) => acc + d.sec, 0));

  const handleLuckyPick = () => {
    const pool = [...(feeds?.anime || []), ...(feeds?.movies || []), ...(feeds?.series || [])];
    if (pool.length > 0) {
      const pick = pool[Math.floor(Math.random() * pool.length)];
      onOpenDirectItem?.(pick);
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
      onOpenMusicStage?.();
      return;
    }
    setQuickPlayingMusic(true);
    try {
      const res = await window.animeBox?.music?.discover?.({ force: false });
      const firstList = res?.sections?.[0]?.items || [];
      if (firstList.length > 0) {
        onPlayTrack?.(firstList[0], firstList, 0);
      } else {
        onNavigateDomain?.('music', 'discover');
      }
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

  const progressText = (item) => {
    if (item.mediaType === 'comic') return `第 ${(item.chapterIndex || 0) + 1} 话`;
    if (item.mediaType === 'novel') return `第 ${(item.chapterIndex || 0) + 1} 章`;
    return item.episodeName || `第 ${(item.episodeIndex || 0) + 1} 集`;
  };

  return (
    <div className="max-w-6xl mx-auto px-6 sm:px-10 py-7 space-y-6 pb-20">
      {/* Row 1: Asymmetric Hero Command Launcher (7 cols) + Mini Widgets (5 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-7 relative overflow-hidden rounded-3xl border border-white/[0.1] bg-[#0b0c12] p-6 sm:p-7 flex flex-col justify-between gap-5">
          {ambientCover && (
            <img
              src={ambientCover}
              alt=""
              className="absolute inset-0 w-full h-full object-cover opacity-20 blur-3xl scale-110 pointer-events-none"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-br from-[#08090e]/88 via-[#0b0c12]/80 to-[#11131d]/90 pointer-events-none" />

          <div className="relative z-10 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/[0.06] border border-white/[0.1] text-[11px] text-zinc-300">
                <Sparkles className="w-3 h-3 text-white" />
                <span>{brandName}</span>
                <span className="text-zinc-500">|</span>
                <span className="font-mono text-zinc-200">{timeCtx.clock}</span>
                <span className="text-zinc-400">{timeCtx.dateLabel}</span>
              </div>
              <button
                onClick={onOpenAdBlock}
                className="px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-400/25 text-[11px] text-emerald-300 inline-flex items-center gap-1 cursor-pointer hover:bg-emerald-500/20"
              >
                <ShieldCheck className="w-3 h-3" />
                已护航拦截 {blockedCount} 次广告弹窗
              </button>
            </div>

            <div>
              <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">{timeCtx.greeting}</h1>
              <p className="text-xs sm:text-sm text-zinc-400 mt-1 leading-relaxed">{timeCtx.subtitle}</p>
            </div>
          </div>

          <div className="relative z-10 space-y-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!omniQuery.trim()) return;
                onQuickSearch?.(omniDomain, omniQuery.trim());
              }}
              className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 p-1.5 rounded-2xl bg-black/50 border border-white/[0.1] focus-within:border-white/25 transition-colors"
            >
              <div className="flex items-center gap-0.5 bg-white/[0.04] rounded-xl p-0.5 shrink-0">
                {[
                  { id: 'video', label: '影视' },
                  { id: 'comic', label: '漫画' },
                  { id: 'novel', label: '小说' },
                  { id: 'music', label: '音乐' },
                ].map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setOmniDomain(d.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                      omniDomain === d.id
                        ? 'bg-white text-black font-semibold'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
              <div className="flex-1 flex items-center gap-2 px-2">
                <Search className="w-4 h-4 text-zinc-500 shrink-0" />
                <input
                  value={omniQuery}
                  onChange={(e) => setOmniQuery(e.target.value)}
                  placeholder={`直达${omniDomain === 'video' ? '全网影视/番剧' : omniDomain === 'comic' ? '全本漫画' : omniDomain === 'novel' ? '小说书海' : '网易云无损曲库'}聚合搜索...`}
                  className="w-full bg-transparent text-xs text-white placeholder-zinc-500 outline-none py-1.5"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer shrink-0"
              >
                全源搜
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={handleLuckyPick}
                className="px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Dice5 className="w-3.5 h-3.5" />
                手气不错 · 随机推一部
              </button>
              <button
                onClick={() => onNavigateDomain?.('video', 'schedule')}
                className="px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.07] text-xs text-zinc-300 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <CalendarDays className="w-3.5 h-3.5" />
                今日新番表 ({todayBangumi.length || '查看'})
              </button>
              <button
                onClick={() => onNavigateDomain?.('video', 'index')}
                className="px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.07] text-xs text-zinc-300 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Film className="w-3.5 h-3.5" />
                片库索引筛选
              </button>
            </div>
          </div>
        </section>

        {/* Right 5 cols: Two clever mini tools */}
        <div className="lg:col-span-5 flex flex-col gap-4">
          {/* Mini Tool 1: Eye-Care Break Countdown + Live Session */}
          <div className="rounded-3xl border border-white/[0.08] bg-[#101219]/90 p-5 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-white/[0.06] border border-white/[0.08] flex items-center justify-center text-zinc-200">
                  <Coffee className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-bold text-white">小憩提醒与本次陪伴</div>
                  <div className="text-[11px] text-zinc-500">
                    本次已打开 <span className="font-mono text-zinc-300">{formatDuration(sessionSeconds)}</span>
                  </div>
                </div>
              </div>
              <div className="text-right">
                {breakLeftSec > 0 ? (
                  <span className="px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-400/30 font-mono text-xs text-amber-200">
                    {formatTimer(breakLeftSec)}
                  </span>
                ) : breakDone ? (
                  <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-[11px] text-emerald-300 animate-pulse">
                    该起身休息眼睛啦
                  </span>
                ) : (
                  <span className="text-[11px] text-zinc-500">护眼定时</span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {[15, 25, 45].map((m) => (
                <button
                  key={m}
                  onClick={() => startBreakTimer(m)}
                  className={`px-3 py-1.5 rounded-xl text-xs border cursor-pointer transition-colors ${
                    breakTotalSec === m * 60 && breakLeftSec > 0
                      ? 'bg-white text-black border-white font-semibold'
                      : 'bg-white/[0.04] border-white/[0.08] text-zinc-300 hover:bg-white/[0.1]'
                  }`}
                >
                  {m} 分钟后提醒
                </button>
              ))}
              {(breakLeftSec > 0 || breakDone) && (
                <button
                  onClick={() => {
                    setBreakTotalSec(0);
                    setBreakLeftSec(0);
                    setBreakDone(false);
                  }}
                  className="px-2.5 py-1.5 rounded-xl text-xs bg-white/[0.04] hover:bg-white/[0.1] text-zinc-400 cursor-pointer"
                >
                  重置
                </button>
              )}
            </div>
          </div>

          {/* Mini Tool 2: Persistent Quick Watch Memo */}
          <div className="flex-1 rounded-3xl border border-white/[0.08] bg-[#101219]/90 p-5 flex flex-col justify-between gap-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <NotebookPen className="w-4 h-4 text-zinc-300" />
                <span className="text-xs font-bold text-white">追番灵感便签</span>
              </div>
              <span className="text-[10px] text-zinc-500">
                {memoSavedAt ? '已持久保存' : '失焦自动写入本地'}
              </span>
            </div>
            <textarea
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              onBlur={() => saveMemo(memo)}
              rows={2}
              placeholder="记下想补的番、漫画名或想听的专辑..."
              className="w-full resize-none rounded-2xl bg-black/40 border border-white/[0.07] px-3 py-2 text-xs text-zinc-200 placeholder-zinc-600 outline-none focus:border-white/25 leading-relaxed"
            />
          </div>
        </div>
      </div>

      {/* Row 2: Telemetry (5 cols) + Continue History (4 cols) + NetEase Hub (3 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Usage Telemetry */}
        <section className="lg:col-span-5 rounded-3xl border border-white/[0.08] bg-[#101219]/90 p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[11px] text-zinc-500 uppercase tracking-widest flex items-center gap-1.5">
                <Clock className="w-3 h-3" />
                Usage Telemetry
              </div>
              <div className="flex items-baseline gap-2.5 mt-1">
                <span className="text-2xl font-bold text-white font-mono tracking-tight">
                  {formatDuration(usageStats?.todaySec || 0)}
                </span>
                <span className="text-xs text-zinc-400">今日沉浸</span>
              </div>
            </div>
            <div className="flex flex-col items-end gap-1">
              <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/25 text-[11px] text-amber-200 inline-flex items-center gap-1">
                <Flame className="w-3 h-3" />
                连续 {usageStats?.streakDays || 1} 天
              </span>
              <span className="text-[10px] text-zinc-500 font-mono">
                累计 {formatDuration(usageStats?.totalSec || 0)} · {usageStats?.sessions || 1} 次启动
              </span>
            </div>
          </div>

          {/* 7-day Sparkline Bars */}
          <div className="space-y-1.5">
            <div className="flex items-end justify-between gap-2 h-20 pt-2">
              {weekBars.map((bar, idx) => {
                const isToday = idx === weekBars.length - 1;
                const pct = bar.totalSec > 0 ? Math.max(14, Math.round((bar.totalSec / maxWeekSec) * 100)) : 8;
                return (
                  <div
                    key={bar.date}
                    className="flex-1 flex flex-col items-center justify-end gap-1.5 h-full group"
                    title={`${bar.date}：${formatDuration(bar.totalSec)}`}
                  >
                    <div className="w-full flex-1 flex items-end">
                      <div
                        style={{ height: `${pct}%` }}
                        className={`w-full rounded-t-lg transition-all duration-300 ${
                          isToday
                            ? 'bg-white shadow-[0_0_16px_rgba(255,255,255,0.22)]'
                            : bar.totalSec > 0
                            ? 'bg-white/25 group-hover:bg-white/45'
                            : 'bg-white/[0.06]'
                        }`}
                      />
                    </div>
                    <span className={`text-[10px] font-mono ${isToday ? 'text-white font-semibold' : 'text-zinc-500'}`}>
                      {bar.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Domain Time Split Bar */}
          <div className="space-y-2 pt-1 border-t border-white/[0.06]">
            <div className="h-2 w-full rounded-full bg-white/[0.06] overflow-hidden flex">
              {domainMeta.map((d) => {
                const w = (d.sec / domainSumSec) * 100;
                if (w <= 0) return null;
                return <div key={d.id} style={{ width: `${w}%` }} className={d.color} title={`${d.label}: ${formatDuration(d.sec)}`} />;
              })}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[10px] text-zinc-400">
              {domainMeta.map((d) => (
                <span key={d.id} className="inline-flex items-center gap-1">
                  <span className={`w-1.5 h-1.5 rounded-full ${d.color}`} />
                  {d.label} {formatDuration(d.sec)}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* Continue History */}
        <section className="lg:col-span-4 rounded-3xl border border-white/[0.08] bg-[#101219]/90 p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-white">
              {history.length > 0 ? '接着上次继续' : '精选即点即看'}
            </h2>
            <button
              onClick={() => onNavigateDomain?.('video', 'library')}
              className="text-[11px] text-zinc-400 hover:text-white inline-flex items-center gap-0.5 cursor-pointer"
            >
              全部 <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          {continueItems.length > 0 ? (
            <div className="space-y-2">
              {continueItems.slice(0, 3).map((entry, idx) => {
                const it = entry.item;
                const isHist = entry.kind === 'history';
                return (
                  <button
                    key={`${it.key || it.detailUrl}-${idx}`}
                    onClick={() => (isHist ? onResumeHistory?.(it) : onOpenDirectItem?.(it))}
                    className={`w-full rounded-2xl border p-2.5 flex items-center gap-3 text-left cursor-pointer transition-all ${
                      idx === 0
                        ? 'border-white/[0.14] bg-white/[0.06] hover:bg-white/[0.11]'
                        : 'border-white/[0.06] bg-white/[0.02] hover:bg-white/[0.07]'
                    }`}
                  >
                    {it.cover ? (
                      <img src={it.cover} alt="" className="w-11 h-14 rounded-xl object-cover shrink-0 border border-white/10" />
                    ) : (
                      <div className="w-11 h-14 rounded-xl bg-white/[0.05] flex items-center justify-center shrink-0">
                        <Film className="w-4 h-4 text-zinc-500" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="px-1.5 py-0.2 rounded bg-white/[0.08] text-[9px] text-zinc-300 shrink-0">
                          {mediaBadge(it)}
                        </span>
                        <span className="text-xs font-semibold text-white truncate">{it.title}</span>
                      </div>
                      <div className="text-[11px] text-zinc-400 truncate mt-1">
                        {isHist ? `看到 ${progressText(it)}` : it.remarks || it.sourceName}
                      </div>
                    </div>
                    <div className="w-7 h-7 rounded-full bg-white text-black flex items-center justify-center shrink-0">
                      <Play className="w-3 h-3 fill-black ml-0.5" />
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="py-10 text-center text-xs text-zinc-500">正在加载热门推荐...</div>
          )}
        </section>

        {/* NetEase Account & Quick Audio Card */}
        <section className="lg:col-span-3 rounded-3xl border border-white/[0.08] bg-[#101219]/90 p-5 flex flex-col justify-between gap-4 relative overflow-hidden">
          {resolvedTrack?.cover && (
            <img
              src={resolvedTrack.cover}
              alt=""
              className="absolute inset-0 w-full h-full object-cover opacity-15 blur-2xl pointer-events-none"
            />
          )}
          <div className="relative z-10 flex items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-400 uppercase tracking-widest">NetEase Sync</span>
            {neteaseStatus.loggedIn && neteaseStatus.profile ? (
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/25 text-[10px] text-emerald-300">
                已连接
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded-full bg-white/[0.06] text-[10px] text-zinc-400">未绑定</span>
            )}
          </div>

          <div className="relative z-10 flex items-center gap-3">
            {neteaseStatus.loggedIn && neteaseStatus.profile?.avatarUrl ? (
              <img
                src={neteaseStatus.profile.avatarUrl}
                alt={neteaseStatus.profile.nickname}
                className="w-11 h-11 rounded-full object-cover border border-white/15 shrink-0"
              />
            ) : (
              <div className="w-11 h-11 rounded-full bg-white/[0.07] border border-white/[0.1] flex items-center justify-center shrink-0">
                {activeTrack ? (
                  <Disc3 className="w-5 h-5 text-white animate-spin" />
                ) : (
                  <User className="w-5 h-5 text-zinc-400" />
                )}
              </div>
            )}
            <div className="min-w-0">
              <div className="text-sm font-bold text-white flex items-center gap-1.5 truncate">
                <span className="truncate">
                  {neteaseStatus.loggedIn ? neteaseStatus.profile?.nickname : '挂载网易云账号'}
                </span>
                {neteaseStatus.profile?.vipType > 0 && <Crown className="w-3.5 h-3.5 text-amber-300 shrink-0" />}
              </div>
              <div className="text-[11px] text-zinc-400 truncate mt-0.5">
                {activeTrack
                  ? `正在播放：${activeTrack.title}`
                  : neteaseStatus.loggedIn
                  ? '红心歌单与每日推荐已同步'
                  : '点进音乐页即可扫码绑定'}
              </div>
            </div>
          </div>

          <div className="relative z-10 flex flex-col gap-2">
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
              {activeTrack ? '进入全屏歌词舞台' : neteaseStatus.loggedIn ? '连播今日私人日推' : '速听网易云精选'}
            </button>
            <button
              onClick={() => onNavigateDomain?.('music', neteaseStatus.loggedIn ? 'library' : 'discover')}
              className="w-full py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-zinc-300 cursor-pointer"
            >
              {neteaseStatus.loggedIn ? '打开我的网易云歌单' : '去绑定网易云 / 听歌'}
            </button>
          </div>
        </section>
      </div>

      {/* Row 3: 5-Domain Bento Portal (7 cols) + Today's On-Air Schedule (5 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-3">
          {/* Wide Video Card */}
          <button
            onClick={() => onNavigateDomain?.('video', 'discover')}
            className="col-span-2 rounded-3xl border border-white/[0.08] bg-[#101219]/90 hover:border-white/[0.2] hover:bg-white/[0.05] p-5 text-left flex flex-col justify-between gap-4 cursor-pointer transition-all group"
          >
            <div className="flex items-center justify-between">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-400/25 flex items-center justify-center text-emerald-300">
                <Film className="w-4 h-4" />
              </div>
              <ArrowRight className="w-4 h-4 text-zinc-500 group-hover:text-white group-hover:translate-x-0.5 transition-all" />
            </div>
            <div>
              <div className="text-base font-bold text-white">影视 · 番剧 / 电影 / 剧集</div>
              <div className="text-xs text-zinc-400 mt-1">
                追番架 {counts.videoFav} 部 · 缓存任务 {counts.doneDownloads + counts.activeDownloads} 个
              </div>
            </div>
          </button>

          {/* Comic Card */}
          <button
            onClick={() => onNavigateDomain?.('comic', 'discover')}
            className="rounded-3xl border border-white/[0.08] bg-[#101219]/90 hover:border-white/[0.2] hover:bg-white/[0.05] p-4 text-left flex flex-col justify-between gap-4 cursor-pointer transition-all group"
          >
            <div className="flex items-center justify-between">
              <div className="w-8 h-8 rounded-xl bg-sky-500/15 border border-sky-400/25 flex items-center justify-center text-sky-300">
                <BookOpen className="w-4 h-4" />
              </div>
              <ArrowRight className="w-3.5 h-3.5 text-zinc-500 group-hover:text-white transition-colors" />
            </div>
            <div>
              <div className="text-sm font-bold text-white">漫画馆</div>
              <div className="text-[11px] text-zinc-400 mt-0.5">书架 {counts.comicFav} 部</div>
            </div>
          </button>

          {/* Novel Card */}
          <button
            onClick={() => onNavigateDomain?.('novel', 'discover')}
            className="rounded-3xl border border-white/[0.08] bg-[#101219]/90 hover:border-white/[0.2] hover:bg-white/[0.05] p-4 text-left flex flex-col justify-between gap-4 cursor-pointer transition-all group"
          >
            <div className="flex items-center justify-between">
              <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-400/25 flex items-center justify-center text-amber-300">
                <FileText className="w-4 h-4" />
              </div>
              <ArrowRight className="w-3.5 h-3.5 text-zinc-500 group-hover:text-white transition-colors" />
            </div>
            <div>
              <div className="text-sm font-bold text-white">小说书屋</div>
              <div className="text-[11px] text-zinc-400 mt-0.5">书架 {counts.novelFav} 本</div>
            </div>
          </button>

          {/* Music Card */}
          <button
            onClick={() => onNavigateDomain?.('music', 'discover')}
            className="rounded-3xl border border-white/[0.08] bg-[#101219]/90 hover:border-white/[0.2] hover:bg-white/[0.05] p-4 text-left flex flex-col justify-between gap-4 cursor-pointer transition-all group"
          >
            <div className="flex items-center justify-between">
              <div className="w-8 h-8 rounded-xl bg-violet-500/15 border border-violet-400/25 flex items-center justify-center text-violet-300">
                <Music2 className="w-4 h-4" />
              </div>
              <Heart className="w-3.5 h-3.5 text-zinc-500 group-hover:text-rose-400 transition-colors" />
            </div>
            <div>
              <div className="text-sm font-bold text-white">无损音乐</div>
              <div className="text-[11px] text-zinc-400 mt-0.5">红心 {counts.musicFav} 首</div>
            </div>
          </button>

          {/* Wide Platforms + IPTV Card */}
          <div className="col-span-2 sm:col-span-3 rounded-3xl border border-white/[0.08] bg-[#101219]/90 p-5 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-rose-500/15 border border-rose-400/25 flex items-center justify-center text-rose-300">
                  <LayoutGrid className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-sm font-bold text-white">分栏直播与长短视频</div>
                  <div className="text-[11px] text-zinc-500">已开启持久化登录态，B站 / 抖音 / 直播免重复扫码</div>
                </div>
              </div>
              <button
                onClick={() => onNavigateDomain?.('platforms', 'webview')}
                className="text-xs text-zinc-300 hover:text-white inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                进入分栏 <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: '哔哩哔哩', sub: 'webview', icon: Tv },
                { label: '抖音', sub: 'webview', icon: Tv },
                { label: 'B站 / 虎牙 / 斗鱼直播', sub: 'webview', icon: Radio },
                { label: 'IPTV 电视直播源', sub: 'iptv', icon: Tv },
              ].map((p) => (
                <button
                  key={p.label}
                  onClick={() => onNavigateDomain?.('platforms', p.sub)}
                  className="px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.11] border border-white/[0.07] text-xs text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <p.icon className="w-3 h-3 text-zinc-400" />
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Today's On-Air Bangumi Strip */}
        <section className="lg:col-span-5 rounded-3xl border border-white/[0.08] bg-[#101219]/90 p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-zinc-300" />
              <h2 className="text-sm font-bold text-white">
                今日新番放送 ({todayDayObj?.weekday?.cn || '本周'})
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
            <div className="grid grid-cols-2 gap-2">
              {todayBangumi.map((bgm) => {
                const title = bgm.nameCn || bgm.name;
                const thumb = bgm.images?.common || bgm.images?.medium || bgm.images?.large || '';
                return (
                  <button
                    key={bgm.id}
                    onClick={() => onQuickSearch?.('video', title)}
                    className="rounded-2xl border border-white/[0.06] bg-white/[0.025] hover:bg-white/[0.08] hover:border-white/[0.16] p-2 flex items-center gap-2.5 text-left cursor-pointer transition-all"
                  >
                    {thumb ? (
                      <img src={thumb} alt={title} className="w-10 h-12 rounded-xl object-cover shrink-0" />
                    ) : (
                      <div className="w-10 h-12 rounded-xl bg-white/[0.05] shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-white truncate">{title}</div>
                      <div className="text-[10px] text-zinc-500 mt-0.5">
                        {bgm.rating?.score ? `★ ${bgm.rating.score}` : '点击全源搜'}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="py-12 text-center text-xs text-zinc-500">正在同步 Bangumi 今日新番...</div>
          )}
        </section>
      </div>
    </div>
  );
}
