export const initialRoute = { domain: 'welcome', pages: {}, detail: null };
export function navigate(registry, state, id, page, detail = null) {
  if (id === 'welcome') return { ...state, domain: id, detail: null };
  const mod = registry.get(id);
  if (!mod) return state;
  const target = page ?? state.pages[id];
  const next = mod.accepts(target) ? target : mod.landing || mod.tabs[0].id;
  return { domain: id, pages: { ...state.pages, [id]: next }, detail };
}

export const emptySearch = { draft: '', query: '', scope: 'all', loading: false, results: [] };
export function searchIssue(search) {
  if (!search?.query || search.loading) return null;
  if (search.failed) return { label:'搜索未完成', failures:[], unavailable:true };
  const groups = search.results || [];
  if (!groups.length) return { label:'当前范围没有可用来源', failures:[], unavailable:true };
  const failures = groups.filter(g => g.error || g.blocked).map(g => ({
    name:g.sourceName || g.sourceId || '未知来源',
    reason:g.blocked ? '需要验证' : /超时|timeout|timed out/i.test(g.error) ? '请求超时' : '暂时不可用',
  }));
  if (!failures.length) return null;
  const unavailable = failures.length === groups.length && groups.every(g => !g.items?.length);
  const label = unavailable ? '所有来源都未能完成搜索' : failures.length + ' 个来源未返回完整结果';
  return { label, failures, unavailable };
}
export function searchReducer(state, action) {
  const { id, type, token } = action;
  const current = state[id] || emptySearch;
  let next;
  switch (type) {
    case 'forget': {
      if (!Object.hasOwn(state,id)) return state;
      const rest = {...state};
      delete rest[id];
      return rest;
    }
    case 'restore': next = { ...action.value, token:null }; break;
    case 'resume':
      if (!current.loading || current.query !== action.query || current.scope !== action.scope) return state;
      next = { ...current, token };
      break;
    case 'draft': next = { ...current, draft: action.value }; break;
    case 'scope': next = { ...current, scope: action.value }; break;
    case 'start':
      next = { draft: action.query, query: action.query, scope: action.scope, loading: true, results: [], token };
      break;
    case 'finish':
      if (token !== current.token) return state;
      next = { ...current, loading: false, results: action.results || [], failed:!!action.failed };
      break;
    case 'reset': next = { ...emptySearch, scope:current.scope, token:null }; break;
    case 'clear': next = { ...emptySearch, draft:current.draft, scope:current.scope, token:null }; break;
    default: return state;
  }
  return { ...state, [id]: next };
}
