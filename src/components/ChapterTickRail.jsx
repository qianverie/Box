import React, { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronUp, List } from 'lucide-react';

const MAX_TICKS = 33;
const INSET = 5;

/**
 * Floating vertical tick-mark chapter switcher & quick TOC rail for ComicReader / NovelReader.
 */
export default function ChapterTickRail({
  chapters = [],
  chapterIndex = 0,
  unitLabel = '话',
  onSelectChapter, onDirectory, drawerOpen,
}) {
  const [hoveredSlot, setHoveredSlot] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const trackRef = useRef(null);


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
    const ratio = Math.min(1, Math.max(0, (clientY - rect.top - INSET) / Math.max(1, rect.height - INSET * 2)));
    return Math.round(ratio * (total - 1));
  };

  const handleTrackPointerMove = (e) => {
    const idx = resolveIndexFromPointer(e.clientY);
    setHoveredSlot(idx);
  };

  const handleTrackPointerDown = (e) => {
    if (e.button !== 0 || e.isPrimary === false) return;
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
          ref={trackRef} tabIndex={0} role="slider" aria-orientation="vertical"
          aria-label={'选择' + unitLabel} aria-valuemin={1} aria-valuemax={total}
          aria-valuenow={chapterIndex+1} aria-valuetext={chapters[chapterIndex]?.name}
          data-dragging={isDragging || undefined}
          onKeyDown={e=>{
            if (e.altKey || e.ctrlKey || e.metaKey) return;
            const next = {ArrowUp:chapterIndex-1, ArrowDown:chapterIndex+1, ArrowLeft:chapterIndex-1,
              ArrowRight:chapterIndex+1, Home:0, End:total-1, PageUp:chapterIndex-10, PageDown:chapterIndex+10}[e.key];
            if (typeof next !== 'number') return;
            e.preventDefault();
            e.stopPropagation();
            setHoveredSlot(null);
            const index = Math.max(0, Math.min(total-1,next));
            if (index !== chapterIndex) onSelectChapter?.(index);
          }}
          onLostPointerCapture={() => { setIsDragging(false); setHoveredSlot(null); }}
          onPointerMove={handleTrackPointerMove}
          onPointerDown={handleTrackPointerDown}
          onPointerUp={handleTrackPointerUp}
          onPointerCancel={() => {
            setIsDragging(false);
            setHoveredSlot(null);
          }}
          style={{height: INSET * 2 + Math.max(1,Math.min(total,MAX_TICKS)-1)*6.5, maxHeight:'46vh'}}
          className="relative cursor-ns-resize touch-none"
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
                key={t.idx} data-notch={t.idx}
                style={{position:'absolute',pointerEvents:'none',right:6, translate:'0 -50%',
                  top:total===1 ? '50%' : `calc(${INSET}px + (100% - ${2*INSET}px) * ${t.idx/(total-1)})`}}
                className={`rounded-full transition-[width,background-color] duration-150 ${widthClass} ${heightClass} ${colorClass}`}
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
          data-reader-trigger aria-label="章节目录" aria-expanded={drawerOpen} aria-haspopup="dialog"
          onClick={onDirectory}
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
