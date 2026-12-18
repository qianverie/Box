import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ExternalLink, LayoutGrid } from 'lucide-react';
import { useModules } from '../modules';
import { partitionModules, playDeparture, projectPlanes } from '../core/entrance.mjs';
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
  const layer = useRef(null);
  const [surface, setSurface] = useState({ home, domain, motion:null });
  const { motion } = surface;
  useLayoutEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setSurface(before => {
      if (before.home === home && before.domain === domain) return before;
      return { home, domain, motion: before.home === home || reduced ? null :
        { phase: home ? 'back' : 'enter', id: home ? before.domain : domain } };
    });
  }, [home, domain]);
  const finish = () => setSurface(current => current.motion === motion ? {...current, motion:null} : current);
  useLayoutEffect(() => {
    if (!motion) return;
    if (motion.phase === 'enter') return playDeparture(layer.current, finish);
    const timer = setTimeout(finish, 520);
    return () => clearTimeout(timer);
  }, [motion]);

  // Keep the painted home surface across the route commit. Returning null here
  // would discard the artwork and rebuild it alongside the cold module.
  if (!home && !motion && !surface.home) return null;
  const chosen = motion?.phase === 'enter' ? motion.id : preview;
  const planes = projectPlanes(primary);
  const highlighted = primary.some(item => item.id === chosen);
  const origin = planes.find(plane => plane.module && plane.module.id === motion?.id)?.origin;
  return <div className="il-entrance" ref={layer} data-motion={motion?.phase}
    style={{ '--il-origin': origin || '55%' }}
    aria-hidden={!home} onAnimationEnd={e => {
      if (e.target === layer.current && e.animationName === 'il-assemble' && home) finish();
    }}>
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

export default function Interlude({ home, domain, detached, onOpen, onPrepare, children }) {
  const { visible } = useModules();
  const { primary, overflow } = partitionModules(visible);
  const [hover, setHover] = useState(null);
  const [focus, setFocus] = useState(null);
  const [pressed, setPressed] = useState(null);
  const [more, setMore] = useState(false);
  const menu = useRef(null);
  const trigger = useRef(null);
  const transitionRef = useRef(null);
  const lastSelection = useRef(-Infinity);
  const prepared = useRef(null);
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
    if (transitionRef.current?.target !== domain) cancelTransition();
  }, [domain, home, visible]);
  useLayoutEffect(() => () => cancelTransition(), []);
  useEffect(() => {
    if (!pressed) return;
    const release = () => setPressed(null);
    const events = ['pointerup','pointercancel','blur','keyup'];
    events.forEach(name => window.addEventListener(name, release));
    return () => events.forEach(name => window.removeEventListener(name, release));
  }, [pressed]);
  function releaseTransition() {
    clearTimeout(transitionRef.current?.deadline);
    transitionRef.current = null;
    document.documentElement.removeAttribute('data-il-wipe');
    document.documentElement.removeAttribute('data-il-return');
    document.documentElement.removeAttribute('data-il-cut');
    document.documentElement.removeAttribute('data-il-capture');
    document.documentElement.style.removeProperty('--il-origin');
  }
  function cancelTransition() {
    if (!transitionRef.current) return;
    transitionRef.current.transition?.skipTransition();
    releaseTransition();
  }
  function open(id) {
    setMore(false);
    setPressed(null);
    if (showMenu && overflow.some(m => m.id === id)) trigger.current?.focus();
    // Continue a burst without capturing every other intermediate selection.
    const now = performance.now();
    if (prepared.current?.id !== id || now - prepared.current.time > 800) onPrepare(id, true);
    prepared.current = null;
    const interrupted = !!transitionRef.current || now - lastSelection.current < 220;
    lastSelection.current = now;
    cancelTransition();
    // Capture just the outgoing surface. A second route cancels the old callback
    // before it can mount a stale player or a second set of browser guests.
    const root = document.documentElement;
    if (home || interrupted || domain === id || detached.includes(id) || !document.startViewTransition ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.fullscreenElement) {
      onOpen(id);
      return;
    }
    if (id === 'welcome') {
      root.setAttribute('data-il-return', '');
      const origin = projectPlanes(primary).find(p => p.module?.id === domain)?.origin;
      root.style.setProperty('--il-origin', origin || '55%');
    } else {
      const index = key => visible.findIndex(item => item.id === key);
      root.dataset.ilCut = index(id) < index(domain) ? 'back' : 'forward';
      root.setAttribute('data-il-capture', '');
    }
    const task = { target:id };
    transitionRef.current = task;
    try {
      task.transition = document.startViewTransition(() => {
        if (transitionRef.current !== task) return;
        clearTimeout(task.deadline);
        root.removeAttribute('data-il-capture');
        lastSelection.current = performance.now();
        flushSync(() => onOpen(id));
      });
    } catch {
      releaseTransition();
      onOpen(id);
      return;
    }
    // An occluded or busy renderer can take seconds to provide a snapshot.
    // Do not hold up navigation for it. Reveal the live page on the same cut.
    task.deadline = setTimeout(() => {
      if (transitionRef.current !== task) return;
      const cut = root.dataset.ilCut;
      cancelTransition();
      if (cut) {
        root.dataset.ilWipe = cut;
        // Normally released by the live page's animationend. A hidden window
        // may stop presenting frames before that event is delivered.
        transitionRef.current = { target:id, deadline:setTimeout(releaseTransition, 400) };
      }
      lastSelection.current = performance.now();
      flushSync(() => onOpen(id));
    }, 96);
    task.transition.ready.catch(() => {}); // Capture may be interrupted.
    const done = () => { if (transitionRef.current === task) releaseTransition(); };
    task.transition.finished.then(done,done);
  }
  function feedback(id) {
    const begin = () => {
      setPressed(id);
      prepared.current = {id, time:performance.now()};
      onPrepare(id, true);
    };
    return {
      onPointerEnter: () => { setHover(id); onPrepare(id, false); },
      onPointerLeave: () => setHover(null),
      onPointerDown: e => { if (e.button === 0 && e.isPrimary !== false) begin(); },
      onFocus: e => { if (e.currentTarget.matches(':focus-visible')) { setFocus(id); onPrepare(id, false); } },
      onBlur: () => setFocus(null),
      onKeyDown: e => { if (!e.repeat && (e.key === ' ' || e.key === 'Enter')) begin(); },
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
    <div className="il-stage" onAnimationEnd={event => {
      if (event.target.tagName === 'MAIN' && event.animationName.startsWith('il-cut-') &&
          document.documentElement.hasAttribute('data-il-wipe')) releaseTransition();
    }}>
      {children}
      <Entrance {...{ home, domain, primary, preview, feedback, open }}/>
    </div>
  </div>;
}
