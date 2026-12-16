import { createContext, useContext, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { emptySearch, initialRoute, navigate, searchReducer } from './navigation.mjs';
import { useModules } from '../modules';

export const Handoff = createContext(null);
export const command = (action, data, id) => window.animeBox.windows.command({ action, id, data });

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
  const [detached, setDetached] = useState([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const capture = useRef(null);
  const [state, setState] = useState(boot?.state);
  const unavailable = route.domain !== 'welcome' && !registry.get(route.domain);
  const { domain, pages, detail } = unavailable ? initialRoute : route;
  const current = useRef(null);
  const resumeSearch = useRef(null);
  useEffect(() => {
    if (unavailable) setRoute(initialRoute);
    for (const m of registry.all) {
      if (!m.enabled) dispatch({ type:'clear', id:m.id });
    }
  }, [registry, unavailable]);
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
    setState(undefined);
    setRoute(prev => navigate(registry, prev, id, page, nextDetail));
  }
  const openDefault = () => setRoute(prev => prev.domain === 'welcome' && registry.preferred
    ? navigate(registry, prev, registry.preferred.id) : prev);

  async function runSearchForDomain(requested, raw, scope) {
    const query = raw?.trim();
    const mod = registry.searchTarget(requested);
    if (!mod || !query) return;
    const { id } = mod;
    if (forward(id, { query, scope })) return;
    const token = Symbol(id);
    const nextScope = scope ?? searches[id]?.scope ?? 'all';
    open(id, 'search');
    dispatch({ type: 'start', id, token, query, scope: nextScope });
    let results = [];
    try {
      const provider = window.animeBox[mod.search.provider];
      results = mod.search.scoped ? await provider.searchAll(query, nextScope) : await provider.searchAll(query);
    } catch (error) {
      console.warn('搜索失败', id, error.message);
    } finally {
      dispatch({ type: 'finish', id, token, results });
    }
  }

  function snapshot() {
    const extra = capture.current?.() ?? state;
    // Search tokens are Symbols and only valid in the renderer that started the request.
    const saved = target?.id === domain ? { ...search, token:null } : null;
    return { domain, page:pages[domain], search:saved, state:extra,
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
      // Release the old player and its stream resolver before starting the new one.
      flushSync(() => {
        setDetached(ids => [...ids, domain]);
        setRoute(prev => navigate(registry, prev, 'welcome'));
        setState(undefined);
      });
      if (!await command('commit', data, domain)) throw Error();
    } catch {
      command('cancel', null, domain).catch(() => {});
      if (data) {
        setDetached(ids => ids.filter(id => id !== domain));
        setRoute(prev => prev.domain === 'welcome' ? route : prev);
        setState(data.state);
      }
      setNotice('独立窗口打开失败，请稍后重试');
    } finally { setBusy(false); }
  }
  function recall() {
    command('return', snapshot()).catch(() => setNotice('窗口收回失败，请重试'));
  }

  useWindowEvent(({ type, id, data, snapshot:back, failed }) => {
    if (type === 'recall' && popup) recall();
    if (type === 'navigate' && data && (!popup || data.id === popup)) {
      if (data.query) runSearchForDomain(data.id, data.query, data.scope);
      else open(data.id, data.page, data.detail);
    }
    if (type !== 'closed' || popup) return;
    setDetached(ids => ids.filter(k => k !== id));
    if (failed) setNotice(back ? '独立窗口启动失败，已恢复原页面' : '独立窗口意外关闭，可重新打开模块继续');
    if (!back || !registry.get(id)) return;
    setState(back.state);
    setRoute(prev => navigate(registry, prev, id, back.page, back.detail));
    if (back.search) dispatch({type:'restore', id, value:back.search});
    if (back.search?.loading) resumeSearch.current = back.search;
  });
  useEffect(() => {
    if (resumeSearch.current && !detached.includes(domain)) {
      const pending = resumeSearch.current;
      resumeSearch.current = null;
      runSearchForDomain(domain, pending.query, pending.scope);
    }
  }, [detached, domain]);
  useEffect(() => {
    if (!popup) return;
    command('ready');
    if (boot.search?.loading) runSearchForDomain(popup, boot.search.query, boot.search.scope);
  }, []);
  return {
    domain, subPage: pages[domain], detail, open, openDefault, runSearchForDomain,
    setSubPage: page => open(domain, page),
    search, setSearchQuery: value => dispatch({ type: 'draft', id: target?.id, value }),
    setSearchScope: value => dispatch({ type: 'scope', id: target?.id, value }),
    resetSearch: () => dispatch({ type:'reset', id:target?.id }),
    clearSearch: id => dispatch({ type: 'clear', id }),
    detached, detach, busy, recall, notice, handoff:{ capture, state },
  };
}
