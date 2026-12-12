import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Search,
  ShieldCheck,
  Minus,
  Square,
  Copy,
  X,
  Settings,
} from 'lucide-react';

const NAV_ITEMS = [
  { id: 'discover', label: '发现' },
  { id: 'index', label: '片库' },
  { id: 'schedule', label: '新番' },
  { id: 'library', label: '追番' },
  { id: 'downloads', label: '缓存' },
  { id: 'sources', label: '片源' },
];

export default function TitleBar({
  activePage,
  isPlayingView,
  onNavigate,
  searchQuery,
  onSearchQueryChange,
  onSearchSubmit,
  blockedCount,
  newUpdatesCount,
  activeDownloadsCount,
  onOpenAdBlock,
  onOpenSettings,
}) {
  const [maximized, setMaximized] = useState(false);
  const [sliderStyle, setSliderStyle] = useState({ left: 0, width: 0, opacity: 0 });
  const inputRef = useRef(null);
  const railRef = useRef(null);
  const btnRefs = useRef({});

  useEffect(() => {
    window.animeBox?.windowControls.isMaximized().then(setMaximized).catch(() => {});

    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const syncSlider = () => {
    if (isPlayingView) {
      setSliderStyle((prev) => ({ ...prev, opacity: 0 }));
      return;
    }
    const activeBtn = btnRefs.current[activePage];
    if (activeBtn) {
      setSliderStyle({
        left: activeBtn.offsetLeft,
        width: activeBtn.offsetWidth,
        opacity: 1,
      });
    } else {
      setSliderStyle((prev) => ({ ...prev, opacity: 0 }));
    }
  };

  useLayoutEffect(() => {
    syncSlider();
  }, [activePage, isPlayingView]);

  useEffect(() => {
    window.addEventListener('resize', syncSlider);
    return () => window.removeEventListener('resize', syncSlider);
  }, [activePage, isPlayingView]);

  const handleToggleMax = async () => {
    const res = await window.animeBox?.windowControls.toggleMaximize();
    setMaximized(Boolean(res));
  };

  return (
    <header className="h-14 shrink-0 sticky top-0 z-40 border-b border-white/[0.06] bg-[#07080c]/80 backdrop-blur-2xl px-5 flex items-center justify-between gap-4 app-drag select-none">
      {/* Brand + Segmented Navigation */}
      <div className="flex items-center gap-5 min-w-0 app-no-drag">
        <button
          onClick={() => onNavigate('discover')}
          title="回到首页"
          className="flex items-center shrink-0 cursor-pointer group active:scale-[0.97] transition-transform"
        >
          <span className="w-7 h-7 rounded-lg bg-gradient-to-br from-white/20 to-white/5 border border-white/15 text-white text-xs flex items-center justify-center group-hover:border-white/35 group-hover:rotate-12 transition-all duration-300">
            ✦
          </span>
        </button>

        <nav
          ref={railRef}
          className="relative flex items-center gap-0.5 p-1 rounded-xl bg-white/[0.03] border border-white/[0.06] overflow-x-auto"
        >
          <div
            className="absolute top-1 bottom-1 rounded-lg bg-white/[0.11] border border-white/[0.08] shadow-sm pointer-events-none"
            style={{
              left: `${sliderStyle.left}px`,
              width: `${sliderStyle.width}px`,
              opacity: sliderStyle.opacity,
              transition:
                'left 220ms cubic-bezier(0.25, 1, 0.5, 1), width 220ms cubic-bezier(0.25, 1, 0.5, 1), opacity 160ms ease',
            }}
          />
          {NAV_ITEMS.map((item) => {
            const isActive = !isPlayingView && activePage === item.id;
            const showDot =
              (item.id === 'library' && newUpdatesCount > 0) ||
              (item.id === 'downloads' && activeDownloadsCount > 0);
            const dotColor = item.id === 'library' ? 'bg-rose-400' : 'bg-sky-400';

            return (
              <button
                key={item.id}
                ref={(el) => {
                  btnRefs.current[item.id] = el;
                }}
                onClick={() => onNavigate(item.id)}
                className={`relative z-10 px-3 py-1 rounded-lg text-[12px] transition-colors shrink-0 cursor-pointer flex items-center gap-1.5 active:scale-[0.97] ${
                  isActive ? 'text-white font-medium' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <span>{item.label}</span>
                {showDot && <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Spotlight Search + Utility Cluster + Window Controls */}
      <div className="flex items-center gap-2 shrink-0 app-no-drag">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSearchSubmit(searchQuery);
          }}
          className="hidden md:flex items-center gap-2 bg-white/[0.04] hover:bg-white/[0.06] border border-white/[0.08] focus-within:border-white/25 focus-within:bg-white/[0.07] rounded-xl px-3 h-8 w-52 lg:w-60 focus-within:w-72 transition-all duration-300"
        >
          <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            placeholder="搜索番剧 / 影视..."
            className="bg-transparent text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none flex-1 min-w-0"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => onSearchQueryChange('')}
              className="text-zinc-500 hover:text-zinc-200 cursor-pointer"
              title="清空"
            >
              <X className="w-3 h-3" />
            </button>
          ) : (
            <kbd className="text-[10px] font-mono text-zinc-500 border border-white/10 rounded px-1">
              ⌘K
            </kbd>
          )}
        </form>

        <button
          onClick={onOpenAdBlock}
          className="h-8 px-2.5 rounded-xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.07] text-zinc-400 hover:text-emerald-300 text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer active:scale-[0.97]"
          title="纯净拦截中心（查看拦截日志与自定义黑名单）"
        >
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400/80" />
          <span className="font-mono text-[11px] tabular-nums">{blockedCount}</span>
        </button>

        <button
          onClick={onOpenSettings}
          className="w-8 h-8 rounded-xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.07] flex items-center justify-center text-zinc-400 hover:text-white transition-colors cursor-pointer group active:scale-[0.97]"
          title="偏好设置"
        >
          <Settings className="w-3.5 h-3.5 group-hover:rotate-45 transition-transform duration-300" />
        </button>

        <div className="w-px h-4 bg-white/10 mx-0.5" />

        <button
          onClick={() => window.animeBox?.windowControls.minimize()}
          className="w-7 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
          title="最小化"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={handleToggleMax}
          className="w-7 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
          title={maximized ? '还原' : '最大化'}
        >
          {maximized ? <Copy className="w-3 h-3" /> : <Square className="w-3 h-3" />}
        </button>
        <button
          onClick={() => window.animeBox?.windowControls.close()}
          className="w-7 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-rose-500/80 transition-colors cursor-pointer"
          title="关闭"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
}
