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

function getTimeContext(personalMode) {
  const now = new Date();
  const h = now.getHours();
  const hh = String(h).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const weeks = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const dateLabel = `${now.getMonth() + 1}/${now.getDate()} ${weeks[now.getDay()]}`;

  let greeting = '欢迎回来';
  let subtitle = '全源影视、漫画、小说与无损音乐已就绪。';
  if (h >= 0 && h < 5) {
    greeting = personalMode ? '深夜好，前辈' : '夜深了';
    subtitle = personalMode ? '还没睡的话，补一集短番或听两首轻音乐就歇息吧。' : '挑一部番剧或播一张歌单，伴你度过安静夜色。';
  } else if (h >= 5 && h < 11) {
    greeting = personalMode ? '早安，前辈' : '早安';
    subtitle = personalMode ? '今天想先补哪部番，还是翻几章小说？' : '今日更新与全平台进度已就绪。';
  } else if (h >= 11 && h < 14) {
    greeting = personalMode ? '午安，前辈' : '午安';
    subtitle = personalMode ? '午休时间别发呆了，点首喜欢的歌摸会鱼吧。' : '午间放松时刻 · 挑选视频、漫画或音乐。';
  } else if (h >= 14 && h < 18) {
    greeting = personalMode ? '下午好，前辈' : '下午好';
    subtitle = '全平台登录态与书架进度已同步。';
  } else {
    greeting = personalMode ? '晚上好，前辈' : '晚上好';
    subtitle = personalMode ? '忙完一天，今晚把追更进度一次性补齐吧？' : '黄金时段 · 追番、看漫、听歌一站切换。';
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
    window.animeBox?.music?.neteaseStatus?.({ forceRefresh: false }).then((st) => st && setNeteaseStatus(st)).catch(() => {});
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
        setMemoSaved(true);
        setTimeout(() => setMemoSaved(false), 1800);
      }
    } catch {
      // ignore
    }
  };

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
    <div className="max-w-[1380px] mx-auto px-5 sm:px-7 py-4 lg:h-[calc(100vh-52px)] flex flex-col gap-3.5 overflow-y-auto lg:overflow-hidden">
      {/* Slim Top Command & Greeting Strip */}
      <header className="anim-hero shrink-0 flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#0b0d14]/90 px-5 py-3">
        <div className="flex items-center gap-4 min-w-0">
          <div className="hidden sm:flex flex-col items-center justify-center px-3 py-1 rounded-xl bg-white/[0.05] border border-white/[0.08] shrink-0">
            <span className="text-sm font-bold font-mono text-white leading-tight">{timeCtx.clock}</span>
            <span className="text-[10px] text-zinc-400">{timeCtx.dateLabel}</span>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-lg sm:text-xl font-bold text-white tracking-tight truncate">{timeCtx.greeting}</h1>
              <span className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.06] text-[10px] text-zinc-300">
                <Sparkles className="w-2.5 h-2.5" />
                {brandName}
              </span>
            </div>
            <p className="text-xs text-zinc-400 truncate mt-0.5">{timeCtx.subtitle}</p>
          </div>
        </div>

        {/* Right: Omni-Search + Quick Actions */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!omniQuery.trim()) return;
              onQuickSearch?.(omniDomain, omniQuery.trim());
            }}
            className="flex items-center gap-1.5 p-1 rounded-xl bg-black/50 border border-white/[0.1] focus-within:border-white/25"
          >
            <div className="flex items-center gap-0.5 bg-white/[0.04] rounded-lg p-0.5">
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
                  className={`px-2 py-1 rounded-md text-[11px] cursor-pointer transition-colors ${
                    omniDomain === d.id ? 'bg-white text-black font-semibold' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
            <Search className="w-3.5 h-3.5 text-zinc-500 ml-1 shrink-0" />
            <input
              value={omniQuery}
              onChange={(e) => setOmniQuery(e.target.value)}
              placeholder="输入片名/书名/歌名回车直搜..."
              className="w-36 sm:w-48 bg-transparent text-xs text-white placeholder-zinc-500 outline-none"
            />
            <button
              type="submit"
              className="px-3 py-1 rounded-lg bg-white text-black hover:bg-zinc-200 text-xs font-semibold cursor-pointer"
            >
              搜索
            </button>
          </form>

          <button
            onClick={handleLuckyPick}
            className="h-9 px-3 rounded-xl bg-white/[0.05] hover:bg-white/[0.11] border border-white/[0.08] text-xs text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
            title="随机推送一部热门番剧或电影"
          >
            <Dice5 className="w-3.5 h-3.5" />
            手气不错
          </button>

          <button
            onClick={onOpenAdBlock}
            className="h-9 px-3 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-400/25 text-xs text-emerald-300 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span className="font-mono">{blockedCount}</span>
          </button>
        </div>
      </header>

      {/* Main Single-Screen 12-Col Bento Grid */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3.5">
        {/* Column 1 (5 cols): Visual Continue Posters + 5-Domain Portals */}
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
              <button
                onClick={() => onNavigateDomain?.('video', 'library')}
                className="text-[11px] text-zinc-400 hover:text-white inline-flex items-center gap-0.5 cursor-pointer"
              >
                追番架与书架 <ArrowRight className="w-3 h-3" />
              </button>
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
                          {isHist ? progressText(it) : it.remarks || it.sourceName}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="flex-1 flex items-center justify-center text-xs text-zinc-500">
                暂无观看记录，挑个分区开始探索吧
              </div>
            )}
          </section>

          {/* Compact 5-Domain Quick Portal + Live Platforms */}
          <section className="shrink-0 rounded-2xl border border-white/[0.08] bg-[#0b0d14]/90 p-3.5 space-y-2.5">
            <div className="anim-stagger grid grid-cols-4 gap-2">
              {[
                { id: 'video', sub: 'discover', label: '影视番剧', count: `${counts.videoFav} 收藏`, icon: Film, tone: 'text-emerald-300 bg-emerald-500/12 border-emerald-400/20' },
                { id: 'comic', sub: 'discover', label: '漫画馆', count: `${counts.comicFav} 书架`, icon: BookOpen, tone: 'text-sky-300 bg-sky-500/12 border-sky-400/20' },
                { id: 'novel', sub: 'discover', label: '小说屋', count: `${counts.novelFav} 书架`, icon: FileText, tone: 'text-amber-300 bg-amber-500/12 border-amber-400/20' },
                { id: 'music', sub: 'discover', label: '无损音乐', count: `${counts.musicFav} 红心`, icon: Music2, tone: 'text-violet-300 bg-violet-500/12 border-violet-400/20' },
              ].map((tile) => (
                <button
                  key={tile.id}
                  onClick={() => onNavigateDomain?.(tile.id, tile.sub)}
                  className="group card-elevate rounded-xl border border-white/[0.07] bg-white/[0.025] hover:bg-white/[0.08] hover:border-white/[0.22] p-2.5 text-left cursor-pointer"
                >
                  <div className={`w-7 h-7 rounded-lg border flex items-center justify-center mb-2 ${tile.tone}`}>
                    <tile.icon className="w-3.5 h-3.5" />
                  </div>
                  <div className="text-xs font-semibold text-white truncate">{tile.label}</div>
                  <div className="text-[10px] text-zinc-500 mt-0.5">{tile.count}</div>
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/[0.06]">
              <span className="text-[11px] text-zinc-400 inline-flex items-center gap-1.5">
                <LayoutGrid className="w-3.5 h-3.5 text-rose-300" />
                分栏直达
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { label: 'B站', sub: 'webview', icon: Tv },
                  { label: '抖音', sub: 'webview', icon: Tv },
                  { label: '直播', sub: 'webview', icon: Radio },
                  { label: 'IPTV 电视', sub: 'iptv', icon: Tv },
                ].map((p) => (
                  <button
                    key={p.label}
                    onClick={() => onNavigateDomain?.('platforms', p.sub)}
                    className="px-2.5 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.11] border border-white/[0.07] text-[11px] text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <p.icon className="w-3 h-3 text-zinc-400" />
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          </section>
        </div>

        {/* Column 2 (4 cols): Today's Bangumi Schedule + Rest Timer & Memo */}
        <div className="lg:col-span-4 flex flex-col gap-3.5 min-h-0">
          {/* Today's Bangumi */}
          <section className="flex-1 min-h-0 rounded-2xl border border-white/[0.08] bg-[#0b0d14]/90 p-4 flex flex-col justify-between gap-3">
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
          </section>

          {/* Compact Utility Stack: Eye-Care Countdown + Quick Watch Memo */}
          <section className="shrink-0 rounded-2xl border border-white/[0.08] bg-[#0b0d14]/90 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <Coffee className="w-3.5 h-3.5 text-amber-300" />
                <span>护眼小憩</span>
                <span className="text-[11px] font-normal text-zinc-500 font-mono">
                  本次 {formatDuration(sessionSeconds)}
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
                placeholder="追番便签：记下想补的番剧、漫画或歌单（自动保存）"
                className="flex-1 bg-transparent text-xs text-zinc-200 placeholder-zinc-600 outline-none"
              />
              {memoSaved && <span className="text-[10px] text-emerald-400 shrink-0">已存</span>}
            </div>
          </section>
        </div>

        {/* Column 3 (3 cols): NetEase Cloud Hub + Compact Usage Telemetry */}
        <div className="lg:col-span-3 flex flex-col gap-3.5 min-h-0">
          {/* NetEase Account & Music Card */}
          <section className="rounded-2xl border border-white/[0.08] bg-[#0b0d14]/90 p-4 flex flex-col justify-between gap-3 relative overflow-hidden shrink-0">
            {resolvedTrack?.cover && (
              <img
                src={resolvedTrack.cover}
                alt=""
                className="absolute inset-0 w-full h-full object-cover opacity-20 blur-2xl pointer-events-none"
              />
            )}
            <div className="relative z-10 flex items-center justify-between">
              <span className="text-[10px] text-zinc-400 uppercase tracking-widest">NetEase Sync</span>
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
                    <Disc3 className="w-5 h-5 text-white animate-spin" />
                  ) : (
                    <User className="w-4 h-4 text-zinc-400" />
                  )}
                </div>
              )}
              <div className="min-w-0">
                <div className="text-sm font-bold text-white flex items-center gap-1 truncate">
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
                    : '支持官方窗口一键绑定'}
                </div>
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
                {activeTrack ? '全屏歌词舞台' : neteaseStatus.loggedIn ? '连播每日推荐' : '速听网易云精选'}
              </button>
              <button
                onClick={() => onNavigateDomain?.('music', neteaseStatus.loggedIn ? 'library' : 'discover')}
                className="w-full py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[11px] text-zinc-300 cursor-pointer"
              >
                {neteaseStatus.loggedIn ? '进入我的网易云歌单' : '绑定网易云 / 搜歌'}
              </button>
            </div>
          </section>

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
