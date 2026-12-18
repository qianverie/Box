import React, { useEffect, useRef, useState } from 'react';
import { House, Moon, X } from 'lucide-react';
import { residentTabs, prioritize } from '../core/tabResidency.mjs';
import { useWindowEvent, useHandoff } from '../core/useWorkspace';
import { siteAddress } from '../core/siteBookmarks.mjs';
import SiteToolbar from './SiteToolbar.jsx';

function pauseGuest(el) {
  try {
    el.executeJavaScript("document.querySelectorAll('video,audio').forEach(m=>m.pause())").catch(() => {});
  } catch { /* Guest may already be detached. */ }
}

function describePage(el, onPage) {
  if (el) onPage(el.getURL(), el.getTitle(), {
    canGoBack: !!el.canGoBack?.(), canGoForward: !!el.canGoForward?.(), loading: !!el.isLoading?.(),
  });
}

function PlatformGuest({ platform, active, theme, views, urls, positions, onPage, muted, onPlaybackStarted, onTitle, onProtect, close }) {
  const ref = useRef(null);
  const [page, setPage] = useState(0);
  const [failed, setFailed] = useState(false);
  const guestId = useRef(null);
  const initialTheme = useRef(theme);
  // A tab keeps its bookmark's settings even after cross-site navigation.
  const siteKey = encodeURIComponent((platform.owner || platform.id).toWellFormed());
  const startUrl = useRef(urls.current[platform.id] || platform.url);
  const callbacks = useRef(null);
  callbacks.current = { onTitle, onPlaybackStarted, close, active, onPage };
  useWindowEvent(event => {
    if (!event.guestId || event.guestId !== guestId.current) return;
    if (event.type === 'guest-protection') onProtect(event.keep);
    if (event.type === 'guest-exit') {
      onProtect(false);
      setFailed(true);
    }
  });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const describe = () => {
      try {
        if (callbacks.current.active) describePage(el,callbacks.current.onPage);
      } catch { /* The initial document may not be ready yet. */ }
    };
    const attached = () => {
      // Attachment and navigation events can still arrive when a tab is
      // being evicted. The ready event retries early attachment on Electron.
      if (!el.isConnected || ref.current !== el) return false;
      try {
        guestId.current = el.getWebContentsId();
      } catch { return false; }
      views.current[platform.id] = el;
      return true;
    };
    const remember = e => {
      if (/^https?:\/\//i.test(e.url) && e.isMainFrame !== false) urls.current[platform.id] = e.url;
      if (e.isMainFrame !== false) describe();
    };
    const ready = () => {
      if (!attached()) return;
      el.dataset.ready = 'true';
      const at = positions.current[platform.id];
      try {
        el.send('platforms:viewport', at?.url === el.getURL() ? at : null).catch(() => {});
      } catch { return; }
      describe();
      setPage(n => n + 1);
    };
    const rememberScroll = event => {
      if (event.channel !== 'platforms:scroll' || !el.isConnected || ref.current !== el) return;
      const [url, top] = event.args;
      if (!Number.isSafeInteger(top) || top < 0 || top > 40000000 || !/^https?:\/\//i.test(url)) return;
      try {
        if (url === el.getURL()) positions.current[platform.id] = { url, top };
      } catch { /* Discard late scroll reports after the frame is detached. */ }
    };
    const play = () => {
      if (callbacks.current.active) callbacks.current.onPlaybackStarted?.();
      else pauseGuest(el);
    };
    const listeners = {
      'did-attach':attached,
      'page-title-updated': e => { callbacks.current.onTitle(e.title); describe(); },
      'did-start-loading':describe, 'did-stop-loading':describe,
      'did-navigate':remember, 'did-navigate-in-page':remember,
      'dom-ready':ready, 'ipc-message':rememberScroll, 'media-started-playing':play, close:() => callbacks.current.close(),
    };
    for (const [name,fn] of Object.entries(listeners)) el.addEventListener(name,fn);
    return () => {
      for (const [name,fn] of Object.entries(listeners)) el.removeEventListener(name,fn);
      guestId.current = null;
      if (views.current[platform.id] === el) delete views.current[platform.id];
    };
  }, [platform.id, views, urls, positions, failed]);

  useEffect(() => {
    if (!page || !ref.current) return;
    try {
      if (active) describePage(ref.current,callbacks.current.onPage);
      ref.current.setAudioMuted(muted || !active || document.documentElement.hasAttribute('data-boss-hidden'));
      if (!active) pauseGuest(ref.current);
    } catch { /* A crashed guest is replaced by the retry panel. */ }
  }, [page, muted, active]);

  useEffect(() => {
    const el=ref.current;
    if (!page || !el?.isConnected) return;
    try { el.send('platforms:appearance', theme).catch(() => {}); }
    catch { /* Applied again when the replacement guest becomes ready. */ }
  }, [page, theme]);

  if (failed) return active ? (
    <div role="alert" className="grid h-full place-content-center gap-3 text-sm text-zinc-300 text-center">
      当前网页已意外关闭
      <button className="cursor-pointer underline text-emerald-400" onClick={() => {
        startUrl.current = urls.current[platform.id] || platform.url;
        setPage(0);
        setFailed(false);
      }}>重新加载此页</button>
    </div>
  ) : null;

  return (
    <webview ref={ref} webpreferences={`interludeAppearance=${initialTheme.current},interludeSite=s-${siteKey}`} src={startUrl.current} partition="persist:media-platforms" allowpopups="true"
      useragent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
      className={`absolute inset-0 w-full h-full ${active ? 'z-10 visible opacity-100' : 'z-0 invisible opacity-0 pointer-events-none'}`}
    />
  );
}

// Hand off one local bookmarks read. No tab exists before this view mounts.
let pendingSites;
export function prepareSites() {
  if (pendingSites) return pendingSites;
  const request = window.animeBox.platforms.list();
  pendingSites = request;
  const forget = () => { if (pendingSites === request) pendingSites = null; };
  request.catch(forget);
  setTimeout(forget, 1500);
  return request;
}

export default function PlatformsView({ onPlaybackStarted }) {
  const transferred = useHandoff(() => {
    const urls = { ...savedUrls.current };
    for (const [id,view] of Object.entries(webviewRefs.current)) {
      try {
        const url = view.getURL();
        if (/^https?:\/\//i.test(url)) urls[id] = url;
      } catch { /* A closing guest may already be gone. */ }
    }
    return { activePlatId, tabs, recent, urls, positions:{...positions.current}, webMuted, saving,
      roots:loaded ? Object.fromEntries(platforms.map(p => [p.id,p.url])) : transferred?.roots };
  });
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [retry, reload] = useState(0);
  const [info, setInfo] = useState(null);
  const [platforms, setPlatforms] = useState([]);
  const [activePlatId, setActivePlatId] = useState(transferred?.activePlatId || '');
  const savedUrls = useRef({...transferred?.urls});
  const positions = useRef({...transferred?.positions});
  const [saving, setSaving] = useState(() => transferred?.saving ?? (localStorage.getItem('platform-memory-saving') !== 'off'));
  const [protectedIds, setProtectedIds] = useState(new Set());
  const protect = (id, keep) => setProtectedIds(prev => {
    if (prev.has(id) === keep) return prev;
    const next = new Set(prev);
    if (keep) next.add(id);
    else next.delete(id);
    return next;
  });
  const [webMuted, setWebMuted] = useState(transferred?.webMuted || false);
  const webviewRefs = useRef({});
  const [tabs, setTabs] = useState(transferred?.tabs || []);
  const [recent, setRecent] = useState(transferred?.recent || []);
  // Keep selection history across visits without waking hidden guests on re-entry.
  const [visited, setVisited] = useState([]);
  const selectTab = id => {
    setRecent(ids => prioritize(ids,id));
    setVisited(ids => prioritize(ids,id));
  };
  const forget = id => {
    delete savedUrls.current[id];
    delete positions.current[id];
    protect(id, false);
    setRecent(ids => ids.filter(x => x !== id));
    setVisited(ids => ids.filter(x => x !== id));
  };
  const closeTab = id => {
    setTabs(list => list.filter(tab => tab.id !== id));
    forget(id);
  };
  const tabStrip = useRef(null);
  useEffect(() => window.animeBox.platforms.onNewTab(({ guestId, url, background }) => {
    const address = siteAddress(url);
    if (!address) return;
    const source = Object.entries(webviewRefs.current).find(([, view]) => {
      try { return view.getWebContentsId() === guestId; } catch { return false; }
    });
    if (!source) return;
    const owner = tabs.find(t => t.id === source[0])?.owner || source[0];
    const id = crypto.randomUUID();
    const tab = { id, owner, url:address.href, name:address.hostname };
    setTabs(list => [...list, tab]);
    if (!background) selectTab(id);
  }), [tabs]);

  useEffect(() => {
    let cancelled = false;
    const request = prepareSites();
    request.then(items => {
      if (cancelled) return;
      if (pendingSites === request) pendingSites = null;
      const owners = new Set(items.map(p => p.id));
      for (const p of items) {
        if (transferred?.roots?.[p.id] && transferred.roots[p.id] !== p.url) {
          delete savedUrls.current[p.id];
          delete positions.current[p.id];
        }
      }
      const keep = new Set([...owners,...(transferred?.tabs || []).filter(t => owners.has(t.owner)).map(t => t.id)]);
      setTabs(prev => prev.filter(tab => owners.has(tab.owner)));
      setRecent(ids => ids.filter(id => keep.has(id)));
      for (const list of [positions.current,savedUrls.current]) {
        for (const id of Object.keys(list)) if (!keep.has(id)) delete list[id];
      }
      setPlatforms(items);
      setActivePlatId(id => items.some(p => p.id === id) ? id : items[0]?.id || '');
      setLoaded(true);
    }).catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [retry]);

  useEffect(() => {
    const unsubBoss = window.animeBox?.appEvents.onBossHide(() => {
      Object.values(webviewRefs.current).forEach((wv) => {
        try {
          wv?.setAudioMuted?.(true);
          wv?.executeJavaScript?.(
            "document.querySelectorAll('video,audio').forEach(m=>{try{m.pause()}catch{}});"
          );
        } catch {
          // ignore
        }
      });
    });
    return () => unsubBoss?.();
  }, []);

  const activePlat = platforms.find((p) => p.id === activePlatId) || platforms[0];
  const openTabs = tabs.filter(t => t.owner === activePlatId);
  const pages = activePlat ? [activePlat, ...openTabs] : [];
  const selectedId = recent.find(id => pages.some(p => p.id === id)) || activePlat?.id;
  const resident = residentTabs(selectedId, visited, tabs, protectedIds, saving);
  useEffect(() => { if (selectedId) selectTab(selectedId); }, [selectedId]);
  const activeView = () => {
    const el = webviewRefs.current[selectedId];
    return el?.isConnected && el.dataset.ready ? el : null;
  };
  function openBookmark() {
    const { id, url } = activePlat;
    delete savedUrls.current[id];
    delete positions.current[id];
    selectTab(id);
    const root = webviewRefs.current[id];
    if (root?.isConnected && root.dataset.ready && root.getURL() !== url) root.loadURL(url).catch(() => {});
  }
  useEffect(() => {
    tabStrip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selectedId]);

  const save = async (items, select) => {
    const next = await window.animeBox.platforms.save(items);
    const byId = new Map(next.map(p => [p.id, p]));
    const removed = new Set(platforms.filter(p => !byId.has(p.id)).map(p => p.id));
    for (const site of platforms) {
      if (byId.get(site.id)?.url !== site.url) {
        forget(site.id);
        if (info?.id === site.id) setInfo(null);
      }
    }
    if (removed.size) {
      for (const tab of tabs) if (removed.has(tab.owner)) forget(tab.id);
      setTabs(list => list.filter(tab => !removed.has(tab.owner)));
    }
    setPlatforms(next);
    setActivePlatId(id => select || (byId.has(id) ? id : next[0]?.id || ''));
  };
  if (error) return <div role="alert" className="il-retry">无法读取站点收藏
    <button onClick={() => { setError(false); reload(n => n+1); }}>重试</button>
  </div>;
  if (!loaded) return <div className="il-empty" role="status">正在读取站点收藏…</div>;
  const page = pages.find(p => p.id === selectedId);
  const current = info?.id === selectedId ? info : page && {url:page.url, name:page.name};
  const themes = new Map(platforms.map(p => [p.id,
    ['light', 'dark', 'original'].includes(p.theme) ? p.theme : 'auto']));
  // Reordering shortcuts must never move the underlying webview nodes. Moving
  // an attached Electron webview tears down the document and playback.
  const live = platforms.concat(tabs.filter(tab => themes.has(tab.owner)))
    .filter(p => resident.has(p.id)).sort((a,b) => a.id.localeCompare(b.id));

  return (
    <div className="il-browser flex flex-col h-full">
      <SiteToolbar sites={platforms} active={activePlat} current={current} view={activeView}
        onSelect={setActivePlatId} onSave={save} onHome={openBookmark} muted={webMuted} setMuted={setWebMuted}
        saving={saving} setSaving={next => {
          localStorage.setItem('platform-memory-saving', next ? 'on' : 'off');
          setSaving(next);
        }}/>
      {openTabs.length > 0 && (
        <div ref={tabStrip} role="tablist" aria-label="网页标签" className="flex shrink-0 gap-1.5 overflow-x-auto">
          {pages.map((p, i) => (
            <div key={p.id} className={`flex shrink-0 items-center gap-1 rounded-lg border text-xs px-2 h-8 ${
              selectedId === p.id ? 'bg-white/[0.12] border-white/20 text-white' : 'border-white/[0.06] text-zinc-400 hover:bg-white/[0.06]'
            }`}>
              <button role="tab" aria-selected={selectedId === p.id} title={p.name}
                className="flex items-center gap-1.5 max-w-48 cursor-pointer" onClick={() => selectTab(p.id)}>
                {!resident.has(p.id) && <Moon size={12} aria-label="已休眠，点击重新加载"/>}
                {i === 0 && <House size={13}/>}<span className="truncate">{i === 0 ? '首页' : p.name}</span>
              </button>
              {i > 0 && <button title="关闭标签" aria-label={'关闭 ' + p.name}
                className="rounded hover:bg-white/15 p-1 cursor-pointer" onClick={() => closeTab(p.id)}><X size={12}/></button>}
            </div>
          ))}
        </div>
      )}

      {/* Keep-Alive Webview Stack */}
      {activePlat && <div className="il-web-area relative flex-1 min-h-0 overflow-hidden">
        {live.map((p) => {
            const isActive = selectedId === p.id;
            return (
              <PlatformGuest key={JSON.stringify([p.id,p.url])} platform={p}
                theme={themes.get(p.owner || p.id) || 'auto'}
                onPage={(url, name, status) => {
                  const address = siteAddress(url);
                  if (address) setInfo({id:p.id, url:address.href, name:name || address.hostname, ...status});
                }} urls={savedUrls} positions={positions} onProtect={keep => protect(p.id,keep)} active={isActive}
                views={webviewRefs} muted={webMuted}
                close={() => p.owner && closeTab(p.id)}
                onTitle={title => {
                  if (p.owner && title) setTabs(list => list.map(t => t.id === p.id ? { ...t, name: title } : t));
                }}
                onPlaybackStarted={onPlaybackStarted}
              />
            );
          })}
      </div>}
    </div>
  );
}
