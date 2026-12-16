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
export function searchReducer(state, action) {
  const { id, type, token } = action;
  const current = state[id] || emptySearch;
  let next;
  switch (type) {
    case 'restore': next = { ...action.value, token:null }; break;
    case 'draft': next = { ...current, draft: action.value }; break;
    case 'scope': next = { ...current, scope: action.value }; break;
    case 'start':
      next = { draft: action.query, query: action.query, scope: action.scope, loading: true, results: [], token };
      break;
    case 'finish':
      if (token !== current.token) return state;
      next = { ...current, loading: false, results: action.results || [] };
      break;
    case 'reset': next = { ...emptySearch, scope:current.scope, token:null }; break;
    case 'clear': next = { ...current, loading: false, results: [], token: null }; break;
    default: return state;
  }
  return { ...state, [id]: next };
}
