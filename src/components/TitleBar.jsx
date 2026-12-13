import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Search,
  ShieldCheck,
  Minus,
  Square,
  Copy,
  X,
  Settings,
  Film,
  BookOpen,
  FileText,
  Music2,
  LayoutGrid,
  EyeOff,
} from 'lucide-react';

export const DOMAINS = [
  { id: 'video', label: '影视', icon: Film, searchPlaceholder: '搜索番剧 / 电影 / 电视剧...' },
  { id: 'comic', label: '漫画', icon: BookOpen, searchPlaceholder: '搜索漫画名称 / 作者...' },
  { id: 'novel', label: '小说', icon: FileText, searchPlaceholder: '搜索轻小说 / 网文书名...' },
  { id: 'music', label: '音乐', icon: Music2, searchPlaceholder: '搜索歌曲 / 歌手 / 动漫 OST...' },
  { id: 'platforms', label: '分栏', icon: LayoutGrid, searchPlaceholder: '全源搜索影视 / 动漫 / 歌曲...' },
];

export const DOMAIN_SUB_TABS = {
  video: [
    { id: 'discover', label: '发现' },
    { id: 'index', label: '片库' },
    { id: 'schedule', label: '新番' },
    { id: 'library', label: '追番' },
    { id: 'downloads', label: '缓存' },
    { id: 'sources', label: '片源' },
  ],
  comic: [
    { id: 'discover', label: '发现' },
    { id: 'search', label: '搜漫' },
    { id: 'library', label: '书架' },
    { id: 'downloads', label: '缓存' },
    { id: 'sources', label: '漫源' },
  ],
  novel: [
    { id: 'discover', label: '发现' },
    { id: 'search', label: '搜书' },
    { id: 'library', label: '书架' },
    { id: 'downloads', label: '导出' },
    { id: 'sources', label: '书源' },
  ],
  music: [
    { id: 'discover', label: '发现' },
    { id: 'search', label: '搜歌' },
    { id: 'library', label: '歌单' },
    { id: 'downloads', label: '下载' },
    { id: 'sources', label: '音源' },
  ],
  platforms: [
    { id: 'webview', label: '平台直连' },
    { id: 'iptv', label: '电视 IPTV' },
  ],
};

export default function TitleBar({
  domain,
  onDomainChange,
  onGoHome,
  subPage,
  isDetailView,
  onSubPageChange,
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
  const [domainSlider, setDomainSlider] = useState({ left: 0, width: 0, opacity: 0 });
  const [sliderStyle, setSliderStyle] = useState({ left: 0, width: 0, opacity: 0 });
  const inputRef = useRef(null);
  const domainBtnRefs = useRef({});
  const btnRefs = useRef({});

  const activeDomainMeta = DOMAINS.find((d) => d.id === domain) || {
    id: 'welcome',
    label: '欢迎中枢',
    searchPlaceholder: '搜索影视 / 番剧 / 电影...',
  };
  const subTabs = DOMAIN_SUB_TABS[domain] || DOMAIN_SUB_TABS.video;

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

  const syncSliders = () => {
    const activeDomBtn = domainBtnRefs.current[domain];
    if (activeDomBtn) {
      setDomainSlider({
        left: activeDomBtn.offsetLeft,
        width: activeDomBtn.offsetWidth,
        opacity: 1,
      });
    } else {
      setDomainSlider((prev) => ({ ...prev, opacity: 0 }));
    }

    if (isDetailView || domain === 'welcome') {
      setSliderStyle((prev) => ({ ...prev, opacity: 0 }));
      return;
    }
    const activeBtn = btnRefs.current[`${domain}-${subPage}`];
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
    syncSliders();
  }, [domain, subPage, isDetailView]);

  useEffect(() => {
    window.addEventListener('resize', syncSliders);
    return () => window.removeEventListener('resize', syncSliders);
  }, [domain, subPage, isDetailView]);

  const handleToggleMax = async () => {
    const res = await window.animeBox?.windowControls.toggleMaximize();
    setMaximized(Boolean(res));
  };

  return (
    <header className="shrink-0 sticky top-0 z-40 select-none bg-[#07080c]/88 backdrop-blur-2xl">
      {/* Tier 1: Brand + Domain Switcher + Search + Tools + Window Controls */}
      <div className="h-12 border-b border-white/[0.06] px-4 sm:px-5 flex items-center justify-between gap-3 app-drag">
        <div className="flex items-center gap-3.5 min-w-0 app-no-drag">
          <button
            onClick={() => {
              if (onGoHome) onGoHome();
              else {
                onDomainChange('video');
                onSubPageChange('discover');
              }
            }}
            title="回到欢迎首页"
            className="flex items-center gap-2 shrink-0 cursor-pointer group active:scale-[0.97] transition-transform"
          >
            <span
              className={`w-6 h-6 rounded-lg border text-[11px] flex items-center justify-center group-hover:border-white/40 group-hover:rotate-12 transition-all duration-300 ${
                domain === 'welcome'
                  ? 'bg-white text-black border-white shadow-[0_0_12px_rgba(255,255,255,0.25)]'
                  : 'bg-gradient-to-br from-white/25 to-white/5 border-white/15 text-white'
              }`}
            >
              ✦
            </span>
          </button>

          {/* Compact Media Domain Switcher with Gliding Pill */}
          <div className="relative flex items-center gap-0.5 p-0.5 rounded-xl bg-white/[0.04] border border-white/[0.07]">
            <div
              className="absolute top-0.5 bottom-0.5 rounded-lg bg-white shadow-sm pointer-events-none"
              style={{
                transform: `translate3d(${domainSlider.left}px, 0, 0)`,
                left: 0,
                width: `${domainSlider.width}px`,
                opacity: domainSlider.opacity,
                transition:
                  'transform 240ms cubic-bezier(0.22, 1, 0.36, 1), width 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease',
              }}
            />
            {DOMAINS.map((d) => {
              const Icon = d.icon;
              const active = domain === d.id;
              return (
                <button
                  key={d.id}
                  ref={(el) => {
                    domainBtnRefs.current[d.id] = el;
                  }}
                  onClick={() => onDomainChange(d.id)}
                  className={`relative z-10 px-2.5 py-1 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors duration-200 cursor-pointer active:scale-95 ${
                    active ? 'text-black font-semibold' : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{d.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Search + Right Tools */}
        <div className="flex items-center gap-2 app-no-drag shrink-0">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onSearchSubmit(searchQuery);
            }}
            className="relative w-48 sm:w-64"
          >
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={inputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              placeholder={activeDomainMeta.searchPlaceholder}
              className="w-full h-8 pl-8 pr-12 rounded-xl bg-white/[0.04] border border-white/[0.07] text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-white/25 focus:bg-white/[0.08] transition-all"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => onSearchQueryChange('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            ) : (
              <kbd className="hidden md:inline-block absolute right-2.5 top-1/2 -translate-y-1/2 px-1 py-0.5 rounded bg-white/[0.06] border border-white/[0.08] text-[9px] text-zinc-500 font-mono pointer-events-none">
                ⌘K
              </kbd>
            )}
          </form>

          <button
            onClick={() => window.animeBox?.browser.bossHide()}
            title="一键隐身老板键 (Ctrl+Shift+H)"
            className="h-8 w-8 rounded-xl bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.07] text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
          >
            <EyeOff className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={onOpenAdBlock}
            title="查看去广告拦截日志与自定义规则"
            className="h-8 px-2.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.07] text-zinc-300 text-xs flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            <span className="font-mono text-[11px]">{blockedCount}</span>
          </button>

          <button
            onClick={onOpenSettings}
            title="盒子设置"
            className="h-8 w-8 rounded-xl bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.07] text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>

          <div className="flex items-center ml-1 pl-2 border-l border-white/[0.08]">
            <button
              onClick={() => window.animeBox?.windowControls.minimize()}
              className="h-7 w-7 rounded-lg hover:bg-white/[0.08] text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={handleToggleMax}
              className="h-7 w-7 rounded-lg hover:bg-white/[0.08] text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
            >
              {maximized ? <Copy className="w-3 h-3" /> : <Square className="w-3 h-3" />}
            </button>
            <button
              onClick={() => window.animeBox?.windowControls.close()}
              className="h-7 w-7 rounded-lg hover:bg-rose-500/80 text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Tier 2: Smooth Collapsible Dynamic Sub-Navigation Rail with Sliding Pill */}
      <div
        className={`grid transition-[grid-template-rows,opacity] duration-220 ease-out ${
          domain === 'welcome' ? 'grid-rows-[0fr] opacity-0 pointer-events-none' : 'grid-rows-[1fr] opacity-100'
        }`}
      >
        <div className="overflow-hidden">
          <div className="h-10 border-b border-white/[0.06] bg-[#0a0b10]/75 px-5 flex items-center justify-between">
            <nav className="relative flex items-center gap-0.5 p-0.5 rounded-lg bg-white/[0.025] border border-white/[0.05] overflow-x-auto">
              <div
                className="absolute top-0.5 bottom-0.5 rounded-md bg-white/[0.12] border border-white/[0.08] pointer-events-none"
                style={{
                  transform: `translate3d(${sliderStyle.left}px, 0, 0)`,
                  left: 0,
                  width: `${sliderStyle.width}px`,
                  opacity: sliderStyle.opacity,
                  transition:
                    'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), width 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms ease',
                }}
              />
              {subTabs.map((item) => {
                const isActive = !isDetailView && subPage === item.id;
                const showDot =
                  (item.id === 'library' && domain === 'video' && newUpdatesCount > 0) ||
                  (item.id === 'downloads' && activeDownloadsCount > 0);
                const dotColor = item.id === 'library' ? 'bg-rose-400' : 'bg-sky-400';

                return (
                  <button
                    key={`${domain}-${item.id}`}
                    ref={(el) => {
                      btnRefs.current[`${domain}-${item.id}`] = el;
                    }}
                    onClick={() => onSubPageChange(item.id)}
                    className={`relative z-10 px-3 py-1 rounded-md text-xs transition-colors duration-150 cursor-pointer whitespace-nowrap flex items-center gap-1.5 active:scale-95 ${
                      isActive ? 'text-white font-medium' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <span>{item.label}</span>
                    {showDot && <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />}
                  </button>
                );
              })}
            </nav>

            <span className="hidden md:inline text-[11px] text-zinc-500 font-mono">
              {activeDomainMeta.label}模式 · Ctrl+Shift+H 快速隐藏
            </span>
          </div>
        </div>
      </div>
    </header>
  );
}
