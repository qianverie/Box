import { createContext, useContext, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { emptySearch, failedSource, initialRoute, navigate, searchReducer } from './navigation.mjs';
import { useModules } from '../modules';

export const Handoff = createContext(null);
export const command = (action, data, id) => window.animeBox.windows.command({ action, id, data });
const streamed = id => ['video','comic','novel'].includes(id) && window.animeBox.search?.stream;

// Only the mounted view can supply its transient position. Never persist this in window-layout.json.
export function useHandoff(read) {
  const port = useContext(Handoff);
  useLayoutEffect(() => {
    if (!port) return;
    port.capture.current = read;
    return () => { port.capture.current = null; };
  }, [read, port]);
  return port?.state;
}

export function useWindowEvent(listener) {
  const latest = useRef(listener);
  useLayoutEffect(() => { latest.current = listener; });
  useLayoutEffect(() => window.animeBox.windows.onEvent(event => latest.current(event)), []);
}

export function useWorkspace(boot) {
  const registry = useModules();
  const popup = boot?.domain;
  const [route, setRoute] = useState(() => boot
    ? navigate(registry, initialRoute, popup, boot.page, boot.detail) : initialRoute);
  const [searches, dispatch] = useReducer(searchReducer, boot?.search ? { [popup]:boot.search } : {});
  const running = useRef(new Map());
  function stopSearch(id) {
    const request = running.current.get(id);
    if (!request) return;
    running.current.delete(id);
    // A closing popup may already have lost its IPC channel. Tokens still
    // protect the active search if cancellation cannot be delivered.
    try { request.cancel()?.catch(() => {}); } catch { /* Sender disposed. */ }
  }
  function clearSearch(id, type = 'clear') {
    stopSearch(id);
    dispatch({ type, id });
  }
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // StrictMode remounts effects synchronously, including popup handoffs.
      queueMicrotask(() => {
        if (!mounted.current) for (const id of running.current.keys()) stopSearch(id);
      });
    };
  }, []);
  const [detached, setDetached] = useState([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const capture = useRef(null);
  const [state, setState] = useState(boot?.state);
  const [revision, refreshPage] = useReducer(n => n+1, 0);
  const memories = useRef(new Map(boot?.views ? [[popup,boot.views]] : []));
  const [, refreshViews] = useReducer(n => n + 1, 0);
  const sites = useRef(null);
  // The open book is a one-window reading session, separate from the list
  // underneath it. Never persist its chapter text or page URLs in views.
  const readers = useRef(new Map());
  const [parkedFlow, parkFlow] = useState(null);
  const unavailable = route.domain !== 'welcome' && !registry.get(route.domain);
  const { domain, pages, detail } = unavailable ? initialRoute : route;
  if (!memories.current.has(domain)) memories.current.set(domain, {});
  const views = memories.current.get(domain);
  function leaveFor(id) {
    if (id === 'music') parkFlow(null);
    if (id === domain) return;
    if (domain === 'music' && pages.music === 'flow') parkFlow(views);
    if (domain === 'platforms') sites.current = capture.current?.() ?? state ?? sites.current;
    if ((domain === 'novel' || domain === 'comic') && detail?.item) {
      const saved = snapshot();
      readers.current.set(domain, {page:saved.page, detail:saved.detail, state:saved.state});
    }
  }
  const current = useRef(null);
  const ready = useRef(false);
  useEffect(() => {
    if (unavailable) setRoute(initialRoute);
    for (const id of memories.current.keys()) {
      if (id !== 'welcome' && !registry.get(id)) memories.current.delete(id);
    }
    if (!registry.get('platforms')) sites.current = null;
    if (!registry.get('music')) parkFlow(null);
    for (const id of readers.current.keys()) {
      if (!registry.get(id)) readers.current.delete(id);
    }
    for (const m of registry.all) {
      if (!m.enabled) clearSearch(m.id, 'forget');
    }
  }, [registry, unavailable]);
  useEffect(() => window.animeBox.cache?.onChanged?.(({cleared, updated, enabled}) => {
    const discard = id => cleared?.includes(id) || (updated === id && !enabled);
    if (discard('music')) parkFlow(null);
    for (const [id, book] of readers.current) {
      // Keep the route and reading progress, release the cached payload.
      if (discard(id)) book.state = undefined;
    }
  }), []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 4800);
    return () => clearTimeout(timer);
  }, [notice]);
  const target = registry.searchTarget(domain);
  const search = searches[target?.id] || emptySearch;
  function forward(id, data) {
    if (popup && id !== popup) {
      command('navigate', { id, ...data });
      return true;
    }
    if (detached.includes(id)) {
      command('focus', data && { id, ...data }, id);
      return true;
    }
    return false;
  }
  function open(id, page, nextDetail) {
    if (forward(id, page || nextDetail ? { page, detail:nextDetail } : null)) return;
    if (!registry.get(id) && id !== 'welcome') return;
    leaveFor(id);
    // Only a plain switch resumes a reader. A specific destination (new
    // book, search, tab or Back) always wins and consumes any saved session.
    const book = page == null && nextDetail == null && readers.current.get(id);
    readers.current.delete(id);
    setState(id === 'platforms' ? sites.current : book?.state);
    setRoute(prev => navigate(registry, prev, id, book?.page ?? page, book?.detail ?? nextDetail));
  }
  const openDefault = () => setRoute(prev => prev.domain === 'welcome' && registry.preferred
    ? navigate(registry, prev, registry.preferred.id) : prev);

  function runSearchForDomain(requested, raw, scope) {
    const query = raw?.trim();
    const mod = registry.searchTarget(requested);
    if (!mod || !query) return;
    const { id } = mod;
    if (forward(id, { query, scope })) return;
    const nextScope = scope ?? searches[id]?.scope ?? 'all';
    open(id, 'search');
    return performSearch(mod, query, nextScope);
  }
  // A request may still be running when the reader or player changes windows.
  // Reattach only the request. Navigating here would discard the handoff.
  function resumeSearch(id, pending) {
    const mod = registry.get(id);
    if (mod?.search && pending?.loading && pending.query) {
      return performSearch(mod, pending.query, pending.scope, 'resume', pending.retrying);
    }
  }
  function retrySource(sourceId) {
    if (!target || !search.query || search.loading || running.current.has(target.id) ||
        !search.results.some(g => g.sourceId === sourceId && failedSource(g))) return;
    return performSearch(target, search.query, search.scope, 'retry', sourceId);
  }
  async function performSearch(mod, query, scope, type = 'start', sourceId) {
    const {id} = mod;
    const token = Symbol(id);
    stopSearch(id);
    dispatch({ type, id, token, query, scope, sourceId });
    let request, results = [], failed = false;
    const valid = group => group && typeof group === 'object' && (group.items == null || Array.isArray(group.items));
    try {
      const bridge = window.animeBox;
      if (streamed(id)) {
        request = bridge.search.stream({id, keyword:query, scope, sourceId}, ({group, total}) => {
          if (!sourceId && group?.sourceId && valid(group)) dispatch({type:'progress', id, token, group, total});
        });
        running.current.set(id, request);
        results = await request.done;
      } else {
        const provider = bridge[mod.search.provider];
        results = mod.search.scoped ? await provider.searchAll(query, scope) : await provider.searchAll(query);
      }
      if (!Array.isArray(results) || !results.every(valid) || (sourceId && !results.some(g => g.sourceId === sourceId))) {
        results = []; failed = true;
      }
    } catch {
      failed = true;
    } finally {
      if (request && running.current.get(id) === request) running.current.delete(id);
      dispatch({ type: 'finish', id, token, results, failed });
    }
  }

  function snapshot() {
    const extra = capture.current?.() ?? state;
    // Search tokens are Symbols and only valid in the renderer that started the request.
    const saved = target?.id === domain ? { ...search, token:null } : null;
    return { domain, page:pages[domain], search:saved, state:extra, views,
      detail:extra?.context && detail ? { ...detail, context:extra.context } : detail };
  }
  useLayoutEffect(() => { current.current = { route, snapshot }; });

  async function detach() {
    if (popup || busy) return;
    setBusy(true);
    let data;
    try {
      if (!await command('prepare', null, domain)) throw Error();
      if (current.current.route !== route) {
        await command('cancel', null, domain);
        return;
      }
      data = current.current.snapshot();
      const transferred = running.current.get(domain);
      if (domain === 'platforms') sites.current = data.state;
      // Release the old player and its stream resolver before starting the new one.
      flushSync(() => {
        setDetached(ids => [...ids, domain]);
        setRoute(prev => navigate(registry, prev, 'welcome'));
        setState(undefined);
      });
      if (!await command('commit', data, domain)) throw Error();
      if (transferred && running.current.get(domain) === transferred) stopSearch(domain);
    } catch {
      command('cancel', null, domain).catch(() => {});
      if (data) {
        setDetached(ids => ids.filter(id => id !== domain));
        if (current.current.route.domain === 'welcome') {
          setRoute(navigate(registry, route, domain, data.page, data.detail));
          setState(data.state);
        } else if ((domain === 'novel' || domain === 'comic') && data.detail?.item) {
          readers.current.set(domain, {page:data.page, detail:data.detail, state:data.state});
        }
      }
      setNotice('独立窗口打开失败，请稍后重试');
    } finally { setBusy(false); }
  }
  function recall() {
    command('return', snapshot()).catch(() => setNotice('窗口收回失败，请重试'));
  }

  useWindowEvent(({ type, id, data, snapshot:back, failed, changed }) => {
    if (type === 'backup-applied' && Array.isArray(changed)) {
      const fields = {novelSources:'novel', comicSources:'comic', sources:'video', platforms:'platforms'};
      for (const field of changed) {
        const affected = fields[field];
        if (!affected) continue;
        readers.current.delete(affected);
        if (affected === 'platforms') sites.current = null;
        else clearSearch(affected);
        memories.current.delete(affected);
        // Leave in-progress playback or reading alone. Reload lists on return.
        if (domain === affected && !detail) {
          setState(undefined);
          refreshPage();
        }
      }
    }
    if (type === 'refresh-audio-access') {
      parkFlow(null);
      memories.current.delete('music');
      if (domain === 'music') refreshViews();
    }
    if (type === 'recall' && popup) recall();
    if (type === 'navigate' && data && (!popup || data.id === popup)) {
      if (data.query) runSearchForDomain(data.id, data.query, data.scope);
      else open(data.id, data.page, data.detail);
    }
    if (type !== 'closed' || popup) return;
    setDetached(ids => ids.filter(k => k !== id));
    if (failed) setNotice(back ? '独立窗口启动失败，已恢复原页面' : '独立窗口意外关闭，可重新打开模块继续');
    if (!back || !registry.get(id)) return;
    leaveFor(id);
    readers.current.delete(id);
    if (back.views) memories.current.set(id, back.views);
    if (id === 'platforms') sites.current = back.state;
    setState(back.state);
    setRoute(prev => navigate(registry, prev, id, back.page, back.detail));
    if (back.search) {
      stopSearch(id);
      dispatch({type:'restore', id, value:back.search});
    }
    resumeSearch(id,back.search);
  });
  useEffect(() => {
    if (!popup || ready.current) return;
    ready.current = true;
    command('ready');
    resumeSearch(popup,boot.search);
  }, []);
  return {
    domain, pages, subPage: pages[domain], detail, views, revision, open, openDefault, runSearchForDomain,
    parkedFlow, hasReader:id => readers.current.has(id),
    setSubPage: page => open(domain, page),
    search, setSearchQuery: value => dispatch({ type: 'draft', id: target?.id, value }),
    setSearchScope: value => dispatch({ type: 'scope', id: target?.id, value }),
    resetSearch: () => clearSearch(target?.id, 'reset'),
    clearSearch, retrySource:streamed(target?.id) ? retrySource : undefined,
    detached, detach, busy, recall, notice, notify:setNotice, handoff:{ capture, state },
  };
}
