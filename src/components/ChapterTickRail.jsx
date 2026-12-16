import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronUp, List, Search, X } from 'lucide-react';

const MAX_TICKS = 33;

/**
 * Floating vertical tick-mark chapter switcher & quick TOC rail for ComicReader / NovelReader.
 */
export default function ChapterTickRail({
  chapters = [],
  chapterIndex = 0,
  unitLabel = '话',
  onSelectChapter,
}) {
  const [hoveredSlot, setHoveredSlot] = useState(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [filterText, setFilterText] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const trackRef = useRef(null);
  const drawerActiveRef = useRef(null);

  const total = chapters.length;

  // Build uniform ruler notches (exact 1:1 when <= MAX_TICKS, evenly sampled otherwise, always keeping ends & active)
  const ticks = useMemo(() => {
    if (total === 0) return [];
    if (total <= MAX_TICKS) {
      return chapters.map((ch, idx) => ({
        idx,
        ch,
        isMajor: idx === 0 || idx === total - 1 || idx % 5 === 0,
      }));
    }
    const indices = new Set([0, total - 1, Math.min(Math.max(0, chapterIndex), total - 1)]);
    for (let s = 0; s < MAX_TICKS; s += 1) {
      const mapped = Math.round((s / (MAX_TICKS - 1)) * (total - 1));
      indices.add(mapped);
    }
    return Array.from(indices)
      .sort((a, b) => a - b)
      .map((idx, pos) => ({
        idx,
        ch: chapters[idx],
        isMajor: idx === 0 || idx === total - 1 || pos % 4 === 0,
      }));
  }, [chapters, total, chapterIndex]);

  const filteredChapters = useMemo(() => {
    const indexed = chapters.map((ch, idx) => ({ ch, idx }));
    const q = filterText.trim().toLowerCase();
    if (!q) return indexed;
    return indexed.filter(
      ({ ch, idx }) => (ch.name || '').toLowerCase().includes(q) || String(idx + 1) === q
    );
  }, [chapters, filterText]);

  useEffect(() => {
    if (drawerOpen) {
      setTimeout(() => {
        drawerActiveRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }, 40);
    }
  }, [drawerOpen]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && drawerOpen) {
        e.preventDefault();
        setDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  const activeTickIdx = useMemo(() => {
    if (!ticks.length) return 0;
    let closest = ticks[0].idx;
    let bestDist = Infinity;
    for (const t of ticks) {
      const d = Math.abs(t.idx - chapterIndex);
      if (d < bestDist) {
        bestDist = d;
        closest = t.idx;
      }
    }
    return closest;
  }, [ticks, chapterIndex]);

  if (total === 0) return null;

  const resolveIndexFromPointer = (clientY) => {
    if (!trackRef.current || total <= 1) return 0;
    const rect = trackRef.current.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientY - rect.top) / Math.max(1, rect.height)));
    return Math.round(ratio * (total - 1));
  };

  const handleTrackPointerMove = (e) => {
    const idx = resolveIndexFromPointer(e.clientY);
    setHoveredSlot(idx);
  };

  const handleTrackPointerDown = (e) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setIsDragging(true);
    setHoveredSlot(resolveIndexFromPointer(e.clientY));
  };

  const handleTrackPointerUp = (e) => {
    if (!isDragging) return;
    setIsDragging(false);
    const idx = resolveIndexFromPointer(e.clientY);
    setHoveredSlot(null);
    onSelectChapter?.(idx);
  };

  const previewIdx = hoveredSlot !== null ? hoveredSlot : null;
  const previewChapter = previewIdx !== null ? chapters[previewIdx] : null;

  const progressPct = total > 1 ? Math.round((chapterIndex / (total - 1)) * 100) : 100;

  return createPortal(
    <div data-chapter-rail className="fixed right-5 sm:right-6 top-1/2 -translate-y-1/2 z-50 flex items-center gap-2.5 select-none pointer-events-none">
      {/* Quick Floating Chapter Directory Popover */}
      {drawerOpen && (
        <div className="pointer-events-auto w-72 max-h-[68vh] rounded-2xl border border-white/[0.1] bg-[#0e1017]/95 backdrop-blur-2xl shadow-[0_20px_60px_rgba(0,0,0,0.65)] flex flex-col overflow-hidden animate-in fade-in duration-150">
          <div className="px-3.5 py-2.5 border-b border-white/[0.08] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white">快速跳章目录</div>
              <div className="text-[10px] text-zinc-400 font-mono">
                当前第 {chapterIndex + 1} / {total} {unitLabel}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
              title="关闭目录"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="p-2.5 border-b border-white/[0.06]">
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 pointer-events-none" />
              <input
                type="text"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder={`搜索标题或序号 (1-${total})...`}
                className="w-full h-8 pl-8 pr-2.5 rounded-xl bg-black/45 border border-white/[0.08] text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-white/30"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {filteredChapters.length === 0 ? (
              <div className="py-8 text-center text-xs text-zinc-500">没有匹配的章节</div>
            ) : (
              filteredChapters.map(({ ch, idx }) => {
                const isActive = idx === chapterIndex;
                return (
                  <button
                    key={`${ch.url}-${idx}`}
                    ref={isActive ? drawerActiveRef : null}
                    type="button"
                    onClick={() => {
                      onSelectChapter?.(idx);
                      setDrawerOpen(false);
                    }}
                    className={`w-full px-2.5 py-2 rounded-xl text-left text-xs flex items-center gap-2 border cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-white text-black border-white font-semibold'
                        : 'bg-white/[0.02] border-transparent text-zinc-300 hover:bg-white/[0.08] hover:text-white'
                    }`}
                    title={ch.name}
                  >
                    <span
                      className={`text-[10px] font-mono shrink-0 w-9 ${
                        isActive ? 'text-black/70' : 'text-zinc-500'
                      }`}
                    >
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <span className="truncate flex-1">{ch.name}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Slim Floating Tick-Mark Ruler */}
      <div
        className="pointer-events-auto relative flex flex-col items-center gap-1.5 px-1.5 py-2.5 rounded-2xl bg-[#10121a]/88 hover:bg-[#131622]/98 backdrop-blur-2xl border border-white/[0.14] shadow-[0_14px_40px_rgba(0,0,0,0.55)] opacity-90 hover:opacity-100 transition-all duration-200"
        onMouseLeave={() => !isDragging && setHoveredSlot(null)}
      >
        {/* Prev Chapter */}
        <button
          type="button"
          onClick={() => chapterIndex > 0 && onSelectChapter?.(chapterIndex - 1)}
          disabled={chapterIndex <= 0}
          className="w-7 h-7 rounded-xl flex items-center justify-center text-zinc-300 hover:text-white hover:bg-white/[0.1] disabled:opacity-30 disabled:pointer-events-none cursor-pointer transition-colors"
          title={`上一${unitLabel}`}
        >
          <ChevronUp className="w-4 h-4" />
        </button>

        {/* Tick-mark Scrubbing Track */}
        <div
          ref={trackRef}
          onPointerMove={handleTrackPointerMove}
          onPointerDown={handleTrackPointerDown}
          onPointerUp={handleTrackPointerUp}
          onPointerCancel={() => {
            setIsDragging(false);
            setHoveredSlot(null);
          }}
          className="relative py-1 px-1.5 flex flex-col items-end gap-[5px] cursor-ns-resize touch-none"
          title="拖动或点击刻度快速切换章节"
        >
          {/* Floating Left Preview Tooltip when hovering/scrubbing */}
          {previewChapter && (
            <div
              style={{
                top: `${Math.min(
                  92,
                  Math.max(8, total > 1 ? (previewIdx / (total - 1)) * 100 : 50)
                )}%`,
              }}
              className="pointer-events-none absolute right-full mr-3 -translate-y-1/2 px-3 py-1.5 rounded-xl bg-[#11131d]/95 border border-white/[0.14] shadow-2xl whitespace-nowrap max-w-[240px] flex items-center gap-2"
            >
              <span className="text-[10px] font-mono text-zinc-400 shrink-0">
                {previewIdx + 1}/{total}
              </span>
              <span className="text-xs font-medium text-white truncate">
                {previewChapter.name}
              </span>
            </div>
          )}

          {ticks.map((t) => {
            const isActive = t.idx === activeTickIdx;
            const isHovered =
              previewIdx !== null &&
              (t.idx === previewIdx ||
                Math.abs(t.idx - previewIdx) <= Math.max(0, Math.floor(total / ticks.length / 2)));

            let widthClass = t.isMajor ? 'w-3' : 'w-1.5';
            let colorClass = t.isMajor ? 'bg-zinc-500/75' : 'bg-zinc-600/55';
            let heightClass = 'h-[1.5px]';

            if (isHovered && !isActive) {
              widthClass = 'w-4';
              colorClass = 'bg-zinc-200';
              heightClass = 'h-[2px]';
            }
            if (isActive) {
              widthClass = 'w-5';
              colorClass = 'bg-white shadow-[0_0_8px_rgba(255,255,255,0.75)]';
              heightClass = 'h-[2.5px]';
            }

            return (
              <div
                key={t.idx}
                className={`rounded-full transition-all duration-150 ${widthClass} ${heightClass} ${colorClass}`}
              />
            );
          })}
        </div>

        {/* Next Chapter */}
        <button
          type="button"
          onClick={() => chapterIndex + 1 < total && onSelectChapter?.(chapterIndex + 1)}
          disabled={chapterIndex + 1 >= total}
          className="w-7 h-7 rounded-xl flex items-center justify-center text-zinc-300 hover:text-white hover:bg-white/[0.1] disabled:opacity-30 disabled:pointer-events-none cursor-pointer transition-colors"
          title={`下一${unitLabel}`}
        >
          <ChevronDown className="w-4 h-4" />
        </button>

        {/* Quick TOC Drawer Trigger + Compact Index Badge */}
        <div className="w-full h-px bg-white/[0.08] my-0.5" />
        <button
          type="button"
          onClick={() => setDrawerOpen((o) => !o)}
          className={`w-7 py-1.5 rounded-xl flex flex-col items-center gap-0.5 cursor-pointer transition-colors ${
            drawerOpen
              ? 'bg-white text-black'
              : 'text-zinc-300 hover:text-white hover:bg-white/[0.1]'
          }`}
          title={`展开目录 (${chapterIndex + 1}/${total}) · ${progressPct}%`}
        >
          <List className="w-3.5 h-3.5" />
          <span className="text-[9px] font-mono leading-none tracking-tighter">
            {chapterIndex + 1}
          </span>
        </button>
      </div>
    </div>,
    document.body
  );
}
