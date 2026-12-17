import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpDown, X } from 'lucide-react';

// A chapter number alone is ambiguous across books and alternative editions.
export function matchesReaderSnapshot(snapshot, context, version) {
  const saved = snapshot?.context;
  if (!saved || saved.readingVersion !== version || saved.chapterIndex !== context?.chapterIndex ||
      saved.episodeName !== context?.episodeName || saved.readingVersion !== context?.readingVersion) return false;
  const chapter = snapshot.detail?.chapters?.[saved.chapterIndex];
  return !!chapter && chapter.url === snapshot.chapterUrl && chapter.name === saved.episodeName;
}

// A nonmodal top-layer panel stays in the viewport while the reader scrolls.
// Keep the element inside the reader in the DOM for inherited themes and focus.
export function ReaderPanel({ title, close, children, kind }) {
  const panel = useRef(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  useLayoutEffect(() => {
    const node = panel.current;
    const source = document.activeElement;
    const bar = node.parentElement?.querySelector('[data-reader-toolbar]');
    const main = bar?.closest('main');
    let previousTop;
    const place = () => {
      const top = bar?.getBoundingClientRect().bottom || 0;
      const y = Math.max(8, Math.min(top + 10, window.innerHeight - 240));
      if (previousTop !== y) node.style.setProperty('--reader-top', Math.round(y) + 'px');
      previousTop = y;
    };
    const outside = e => {
      if (e.type === 'pointerdown' && e.button !== 0) return;
      if (!node.contains(e.target) && !e.target.closest?.('[data-reader-trigger]')) closeRef.current();
    };
    const escape = e => {
      if (e.isComposing || e.defaultPrevented || e.repeat) return;
      if (e.type === 'mouseup' ? e.button !== 3 :
        !['Escape','BrowserBack'].includes(e.key) && !(e.key === 'ArrowLeft' && e.altKey)) return;
      e.preventDefault();
      e.stopPropagation();
      closeRef.current();
    };
    node.showPopover?.();
    place();
    const watch = bar && window.ResizeObserver ? new ResizeObserver(place) : null;
    if (bar) watch?.observe(bar);
    main?.addEventListener('scroll',place,{passive:true});
    window.addEventListener('resize',place);
    window.addEventListener('mouseup',escape,true);
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('focusin',outside,true);
    document.addEventListener('keydown',escape,true);
    (node.querySelector('[data-panel-focus]') || node).focus({preventScroll:true});
    return () => {
      watch?.disconnect();
      main?.removeEventListener('scroll',place);
      window.removeEventListener('resize',place);
      window.removeEventListener('mouseup',escape,true);
      document.removeEventListener('pointerdown',outside,true);
      document.removeEventListener('focusin',outside,true);
      document.removeEventListener('keydown',escape,true);
      const restore = node.contains(document.activeElement);
      node.hidePopover?.();
      if (restore && source?.matches('[data-reader-trigger]')) source.focus({preventScroll:true});
    };
  }, []);
  return <div ref={panel} popover="manual" tabIndex={-1} className="il-reader-panel"
    data-panel={kind} role="dialog" aria-label={title}>
    <header><strong>{title}</strong>
      <button type="button" aria-label={'关闭' + title} onClick={close}><X size={17}/></button>
    </header>
    {children}
  </div>;
}

const CHUNK = 200;

export function ChapterPanel({ chapters, current, unit, onSelect, close, cached, children }) {
  const [reverse, flip] = useState(false);
  const [text, search] = useState('');
  const [range, setRange] = useState(null);
  const query = text.trim().toLowerCase();
  const matches = useMemo(() => {
    const rows = chapters.map((chapter,i) => ({chapter,i})).filter(({chapter,i}) =>
      !query || String(i+1) === query || chapter.name?.toLowerCase().includes(query));
    return reverse ? rows.reverse() : rows;
  },[chapters,query,reverse]);
  const count = Math.ceil(matches.length / CHUNK);
  const index = matches.findIndex(row => row.i === current);
  const start = Math.max(0,Math.min(count-1,range ?? Math.floor(index / CHUNK)));
  const rows = matches.slice(start * CHUNK, (start+1) * CHUNK);
  const list = useRef(null);
  useLayoutEffect(() => {
    const box = list.current;
    const active = box.querySelector('[aria-current]');
    // Avoid scrollIntoView, which could scroll the parent article as well.
    box.scrollTop = active && !query ? active.offsetTop - (box.clientHeight - active.offsetHeight) / 2 : 0;
  },[query,reverse,start,current,chapters.length]);
  return <ReaderPanel kind="directory" title="章节目录" close={close}>
    <div className="il-reader-find">
      <input data-panel-focus type="search" value={text} aria-label="筛选章节"
        placeholder="章节名或序号" onChange={e=>{search(e.target.value);setRange(null);}}/>
      <button aria-pressed={reverse} onClick={()=>{flip(!reverse);setRange(null);}}>
        <ArrowUpDown size={15}/>{reverse ? '倒序' : '正序'}
      </button>
      {count>1 && <select aria-label="章节范围" value={start} onChange={e=>setRange(Number(e.target.value))}>
        {Array.from({length:count},(_,i)=>{
          const first = i*CHUNK, last = Math.min((i+1)*CHUNK,matches.length)-1;
          return <option key={i} value={i}>{query ? first+1 : matches[first].i+1}–{query ? last+1 : matches[last].i+1}</option>;
        })}
      </select>}
    </div>
    <div className="il-reader-chapters" ref={list}>
      {rows.map(({chapter,i})=><button key={i} aria-current={current===i ? 'step' : undefined}
        onClick={()=>onSelect(i)} title={chapter.name}>
        {cached?.has(i) && <i aria-label="已缓存"/>}
        <span>{chapter.name || '第' + (i+1) + unit}</span>
      </button>)}
      {!rows.length && <div role="status">{query ? '没有匹配的章节' : '暂无章节'}</div>}
    </div>
    {children}
  </ReaderPanel>;
}

// Preserve the paragraph or image under the reading line when type or width changes.
export function useReadingAnchor(container, selector) {
  const mark = useRef(null);
  useLayoutEffect(() => {
    const saved = mark.current;
    mark.current = null;
    if (!saved?.node.isConnected) return;
    const box = saved.node.getBoundingClientRect();
    saved.main.scrollTop += box.top + box.height * saved.part - saved.y;
  });
  return () => {
    const main = container.current?.closest('main');
    if (!main || !main.scrollTop) return;
    const y = main.getBoundingClientRect().top + main.clientHeight * .33;
    for (const node of container.current.querySelectorAll(selector)) {
      const box = node.getBoundingClientRect();
      if (box.bottom <= y || !box.height) continue;
      const part = Math.max(0,(y-box.top)/box.height);
      mark.current = {main,node,part,y:box.top+box.height*part};
      break;
    }
  };
}
