import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ExternalLink, LayoutGrid } from 'lucide-react';
import { useModules } from '../modules';
import { partitionModules, projectPlanes } from '../core/entrance.mjs';
import wordmark from './interlude.svg';
import './interlude.css';

const icons = {
  video: 'M2 4H22V10.6M22 13.4V20H2V13.4M2 10.6V4',
  comic: 'M2 3H22V9H2ZM2 12H9V21H2ZM12 12H22V21H12Z',
  novel: 'M5 17H20V2.5H6Q3 2.5 3 5.5V19Q3 21 6 21H20V19.5M3 19Q3 17 5 17M7 7H16',
  music: 'M9 17V5L21 2V14M9 8L21 5M9 17C9 21 2.5 23 2 19C1.8 16 6 14.9 9 15.3ZM21 14C21 18 14.5 20 14 16C13.8 13 18 11.9 21 12.3Z',
  platforms: 'M2 3H8V21H2ZM12 3H22V21H12Z',
};

function Glyph({ item }) {
  if (!item) return <svg aria-hidden="true" className="il-sign" viewBox="0 0 38 40" fill="currentColor">
    <path d="M0 0H38C28 5 25 12 24 18.8H14C13 11 8 4 0 0ZM0 40H38C28 35 25 28 24 21.2H14C13 29 8 36 0 40Z"/>
  </svg>;
  if (!icons[item.id]) return <item.icon aria-hidden="true"/>;
  return <svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.65" fill="none">
    <path d={icons[item.id]}/>
    {item.id === 'video' && <path d="M9 8L16 12L9 16Z" fill="currentColor" stroke="none"/>}
  </svg>;
}

// Keep exactly one real module mounted. The departing artwork sits above it only during the wipe.
function Entrance({ home, primary, preview, feedback, open, domain }) {
  const prev = useRef({ home, domain });
  const layer = useRef(null);
  const [motion, setMotion] = useState(null);
  useLayoutEffect(() => {
    const before = prev.current;
    prev.current = { home, domain };
    if (before.home === home || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setMotion(null);
      return;
    }
    setMotion({ phase: home ? 'back' : 'enter', id: home ? before.domain : domain });
    const timer = setTimeout(() => setMotion(null), 520);
    return () => clearTimeout(timer);
  }, [home, domain]);

  if (!home && !motion) return null;
  const chosen = motion?.phase === 'enter' ? motion.id : preview;
  const planes = projectPlanes(primary);
  const highlighted = primary.some(item => item.id === chosen);
  const origin = planes.find(plane => plane.module && plane.module.id === motion?.id)?.origin;
  return <div className="il-entrance" ref={layer} data-motion={motion?.phase}
    style={{ '--il-origin': origin || '55%' }}
    aria-hidden={!home} onAnimationEnd={e => { if (e.target === layer.current) setMotion(null); }}>
    <img className="il-wordmark" alt="Interlude" draggable="false" src={wordmark}/>
    <svg className="il-art" aria-hidden="true" viewBox="110 0 1490 960" preserveAspectRatio="none">
      <g transform="translate(1710 38) scale(-.91 .93)">
        {planes.map(({ module: item, path }, i) => {
          const selected = item && item.id === chosen;
          return <g key={item?.id || 'empty'} data-plane={item?.id}
            className={selected ? 'is-lit' : highlighted ? 'is-dim' : ''}
            style={{ '--il-step': i }}
            {...(item && home ? { ...feedback(item.id), onClick: () => open(item.id) } : {})}>
            <path d={path} fill="transparent" pointerEvents={item && home ? 'fill' : 'none'}/>
            <path d={path} className="il-fold"/>
          </g>;
        })}
      </g>
    </svg>
  </div>;
}

export default function Interlude({ home, domain, detached, onOpen, children }) {
  const { visible } = useModules();
  const { primary, overflow } = partitionModules(visible);
  const [hover, setHover] = useState(null);
  const [focus, setFocus] = useState(null);
  const [pressed, setPressed] = useState(null);
  const [more, setMore] = useState(false);
  const menu = useRef(null);
  const trigger = useRef(null);
  const returning = useRef(null);
  const preview = pressed || hover || focus;
  const extra = overflow.find(m => m.id === domain);
  const showMenu = more && overflow.length > 0;
  useEffect(() => {
    if (!showMenu) return;
    const outside = e => { if (!menu.current?.contains(e.target)) setMore(false); };
    const esc = e => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      setMore(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', esc);
    };
  }, [showMenu]);
  useLayoutEffect(() => {
    setHover(null); setPressed(null); setFocus(null); setMore(false);
    if (!home) cancelReturn();
  }, [domain, home, visible]);
  useLayoutEffect(() => () => cancelReturn(), []);
  useEffect(() => {
    if (!pressed) return;
    const release = () => setPressed(null);
    const events = ['pointerup','pointercancel','blur','keyup'];
    events.forEach(name => window.addEventListener(name, release));
    return () => events.forEach(name => window.removeEventListener(name, release));
  }, [pressed]);
  function releaseReturn() {
    returning.current = null;
    document.documentElement.removeAttribute('data-il-return');
    document.documentElement.style.removeProperty('--il-origin');
  }
  function cancelReturn() {
    if (!returning.current) return;
    returning.current.skipTransition();
    releaseReturn();
  }
  function open(id) {
    setMore(false);
    setPressed(null);
    if (showMenu && overflow.some(m => m.id === id)) trigger.current?.focus();
    cancelReturn();
    // Use the compositor's last frame, never a second player, webview or stored image.
    if (id === 'welcome' && !home && document.startViewTransition &&
        !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      document.documentElement.setAttribute('data-il-return', '');
      const origin = projectPlanes(primary).find(p => p.module?.id === domain)?.origin;
      document.documentElement.style.setProperty('--il-origin', origin || '55%');
      const transition = document.startViewTransition(() => {
        if (returning.current === transition) flushSync(() => onOpen(id));
      });
      returning.current = transition;
      transition.ready.catch(() => {}); // A second navigation can interrupt capture.
      const done = () => { if (returning.current === transition) releaseReturn(); };
      transition.finished.then(done,done);
      return;
    }
    onOpen(id);
  }
  function feedback(id) {
    return {
      onPointerEnter: () => setHover(id),
      onPointerLeave: () => setHover(null),
      onPointerDown: e => { if (e.button === 0) setPressed(id); },
      onFocus: e => { if (e.currentTarget.matches(':focus-visible')) setFocus(id); },
      onBlur: () => setFocus(null),
      onKeyDown: e => { if (e.key === ' ' || e.key === 'Enter') setPressed(id); },
    };
  }
  function shortcut(item) {
    const id = item?.id || 'welcome';
    const active = item ? id === domain : home;
    const label = item?.name || '回到欢迎首页';
    return <button key={id} data-entry={id} aria-current={active ? 'page' : undefined}
      title={label} aria-label={label} {...feedback(id)}
      data-lit={preview === id || undefined} data-down={pressed === id || undefined}
      onClick={() => open(id)}>
      <span><Glyph item={item}/>{item && <span>{item.name}</span>}</span>
      {detached.includes(id) && <ExternalLink className="il-away" size={12} aria-label="已独立打开"/>}
    </button>;
  }
  return <div className="il-shell" data-home={home} data-press={pressed || undefined}>
    <header className="il-rail">
      <nav aria-label="主导航">
        {shortcut(null)}
        <div className="il-primary">{primary.map(shortcut)}</div>
        {overflow.length > 0 && <div ref={menu} className="il-more">
          <button ref={trigger} title="更多模块" aria-label="更多模块" aria-expanded={showMenu}
            aria-current={extra ? 'page' : undefined} onClick={() => setMore(!more)}>
            <span><LayoutGrid/>{extra && <span>{extra.name}</span>}</span>
          </button>
          {showMenu && <div className="il-pop">{overflow.map(shortcut)}</div>}
        </div>}
      </nav>
    </header>
    <div className="il-stage">
      {children}
      <Entrance {...{ home, domain, primary, preview, feedback, open }}/>
    </div>
  </div>;
}
