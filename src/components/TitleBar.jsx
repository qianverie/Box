import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Search, ExternalLink, Minus, Square, Copy, X,
  SlidersHorizontal, History, ArrowLeft,
} from 'lucide-react';
import { useModules } from '../modules';

function Tool({ label, icon: Icon, onClick, children }) {
  return <button className="il-tool app-no-drag" title={label} aria-label={label} onClick={onClick}>
    <Icon size={16} strokeWidth={1.75}/>{children}
  </button>;
}

export default function TitleBar({
  domain, detach, busy, home, onOverview, onGoHome,
  subPage, isDetailView, onSubPageChange,
  onQuickSearch, newUpdatesCount, activeDownloadsCount,
  onOpenSettings, audioDockRef,
}) {
  const registry = useModules();
  const target = registry.searchTarget(domain);
  const mod = registry.get(domain);
  const [maximized, setMaximized] = useState(false);
  const tabs = useRef(null);
  const controls = window.animeBox.windowControls;
  useEffect(() => {
    const sync = () => controls.isMaximized().then(setMaximized).catch(() => {});
    sync();
    window.addEventListener('resize', sync);
    return () => {
      window.removeEventListener('resize', sync);
    };
  }, [controls]);
  useLayoutEffect(() => {
    const el = tabs.current;
    if (!el) return;
    const sync = () => {
      const current = el.querySelector('[aria-current]');
      if (!current || el.scrollWidth <= el.clientWidth) return;
      const tab = current.getBoundingClientRect();
      const bounds = el.getBoundingClientRect();
      if (tab.left < bounds.left) el.scrollLeft += tab.left - bounds.left;
      else if (tab.right > bounds.right) el.scrollLeft += tab.right - bounds.right;
    };
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    sync();
    return () => observer.disconnect();
  }, [domain, subPage, isDetailView, registry]);

  return <header className={'il-top app-drag' + (home ? ' il-homebar' : '')}>
    {domain === 'platforms' ? <div id="platform-toolbar" className="app-no-drag"/> :
      mod?.kind === 'web' ? <strong className="il-site-name">{mod.name}</strong> : mod ? <nav className="app-no-drag" aria-label={mod.name} ref={tabs}>
      {mod.tabs.map(tab => {
        const updates = tab.id === 'library' && domain === 'video' && newUpdatesCount > 0;
        const downloads = tab.id === 'downloads' && activeDownloadsCount > 0;
        return <button key={tab.id} onClick={() => onSubPageChange(tab.id)}
          aria-current={!isDetailView && (tab.id === subPage || tab.subpages?.includes(subPage)) ? 'page' : undefined}>
          <span>{tab.label}</span>{(updates || downloads) && <i style={{background:updates?'#fb7185':'#38bdf8'}}/>}
        </button>;
      })}
    </nav> : !home && <Tool label="返回首页" icon={ArrowLeft} onClick={onGoHome}>个人概览</Tool>}
    <div className="il-drag-space"/>
    {!home && domain !== 'music' && <div ref={audioDockRef} className="il-audio-dock app-no-drag"/>}
    {home && target && <Tool label="搜索" icon={Search} onClick={onQuickSearch}/>}
    {home && <Tool label="个人概览" icon={History} onClick={onOverview}/>}
    {mod && mod.kind !== 'web' && <button className="il-tool app-no-drag" onClick={detach}
      disabled={busy} title="在独立窗口打开" aria-label="在独立窗口打开"><ExternalLink size={16}/></button>}
    <Tool label="Interlude 设置" icon={SlidersHorizontal} onClick={onOpenSettings}/>
    <div className="custom-window-controls app-no-drag">
      <Tool label="最小化" icon={Minus} onClick={() => controls.minimize()}/>
      <Tool label={maximized ? '还原' : '最大化'} icon={maximized ? Copy : Square}
        onClick={() => controls.toggleMaximize().then(setMaximized)}/>
      <Tool label="关闭" icon={X} onClick={() => controls.close()}/>
    </div>
  </header>;
}
