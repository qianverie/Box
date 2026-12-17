import React, { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';

// One small, serializable record per module page. Only the current window owns it.
// A new submitted search replaces the previous record, so queries never build up.
const Page = createContext(null);
export function usePageState(field, initial) {
  const record = useContext(Page);
  const [slot, write] = useState(() => ({ record, value:record?.[field] ?? initial }));
  const value = slot.record === record ? slot.value : record?.[field] ?? initial;
  useLayoutEffect(() => {
    if (record) record[field] = value;
  }, [field, value, record]);
  const setValue = useCallback(next => write(prev => {
    const before = prev.record === record ? prev.value : record?.[field] ?? initial;
    const after = typeof next === 'function' ? next(before) : next;
    return prev.record === record && Object.is(before,after) ? prev : { record, value:after };
  }), [record, field, initial]);
  return [value, setValue];
}

export default function ViewFrame({ views, page, scope, detail, children, hidden, ...props }) {
  const ref = useRef(null);
  const state = useMemo(() => {
    if (!page || detail) return null;
    const previous = views[page];
    return previous && previous.scope === scope ? previous : {scope};
  }, [views, page, detail, scope]);

  useLayoutEffect(() => {
    if (hidden) return;
    const box = ref.current;
    const main = box.closest('main');
    if (!main) return;
    main.scrollTop = 0;
    if (!state) return;
    views[page] = state;

    // Lazy lists can mount long after the navigation. Yield to the first user
    // gesture instead of scrolling back underneath a user who started reading.
    let desired = state.top || 0;
    let anchor = state.anchor;
    let observer, timer;
    function stop() {
      observer?.disconnect();
      clearTimeout(timer);
      main.removeEventListener('wheel', interrupt);
      main.removeEventListener('pointerdown', interrupt);
      main.removeEventListener('keydown', interrupt);
    }
    function interrupt() {
      desired = 0;
      anchor = null;
      stop();
    }
    function restore() {
      if (desired && main.scrollHeight - main.clientHeight >= desired - 1) {
        main.scrollTop = desired;
        desired = 0;
      }
      if (anchor) {
        const node = Array.from(box.querySelectorAll('[data-view-item]')).find(el => el.dataset.viewItem === anchor);
        if (node) {
          if (!document.querySelector('dialog[open]')) node.focus({preventScroll:true});
          anchor = null;
        }
      }
      if (!desired && !anchor) stop();
    }
    function save() {
      if (!desired) state.top = main.scrollTop;
    }
    function select(e) {
      state.anchor = e.target.closest('[data-view-item]')?.dataset.viewItem;
      save();
    }
    if (desired || anchor) {
      observer = new ResizeObserver(restore);
      observer.observe(box);
      main.addEventListener('wheel', interrupt, {passive:true});
      main.addEventListener('pointerdown', interrupt);
      main.addEventListener('keydown', interrupt);
      timer = setTimeout(() => { restore(); interrupt(); }, 6000);
      restore();
    }
    main.addEventListener('scroll', save, {passive:true});
    box.addEventListener('click', select, true);
    return () => {
      stop();
      main.removeEventListener('scroll', save);
      box.removeEventListener('click', select, true);
    };
  }, [page, state, views, hidden]);

  return <div {...props} hidden={hidden} ref={ref}><Page.Provider value={state}>{children}</Page.Provider></div>;
}
