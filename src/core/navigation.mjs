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
const issueLabels = {
  verify:'需要验证', forbidden:'拒绝访问', rateLimit:'请求过于频繁',
  timeout:'请求超时', network:'连接失败', parse:'解析失败',
  unavailable:'暂时不可用', cooldown:'暂缓请求',
};
export function failedSource(group) {
  return !!(group.error || group.blocked || group.issue);
}
export function sourceReason(group) {
  if (Object.hasOwn(issueLabels, group.issue)) return issueLabels[group.issue];
  if (/超时|timeout|timed out/i.test(group.error)) return issueLabels.timeout;
  return group.blocked ? '访问受限' : issueLabels.unavailable;
}
export function searchIssue(search) {
  if (!search?.query || (search.loading && !search.retrying)) return null;
  const groups = search.results || [];
  if (!groups.length) return { label:search.failed ? '搜索未完成' : '当前范围没有可用来源', failures:[], unavailable:true };
  const failures = groups.filter(failedSource).map(g => ({
    name:g.sourceName || g.sourceId || '未知来源', reason:sourceReason(g),
  }));
  if (!failures.length && !search.failed) return null;
  const unavailable = failures.length === groups.length && groups.every(g => !g.items?.length);
  const label = search.failed ? '搜索未完成' : unavailable ? '所有来源都未能完成搜索' : failures.length + ' 个来源未完成';
  return { label, failures, unavailable };
}

function retainMatches(previous, group) {
  // A single reading source may search several catalogues. A failed retry
  // can still supply new matches while omitting a previously available list.
  if (!failedSource(group) || !previous?.items?.length) return group;
  const items = new Map();
  for (const item of [...previous.items, ...(group.items || [])]) {
    items.set(item.detailUrl || item.title || item, item);
  }
  return { ...group, items:[...items.values()] };
}
function putSource(results, group) {
  const index = results.findIndex(item => item.sourceId === group.sourceId);
  if (index < 0) return [...results, group];
  const next = results.slice();
  next[index] = retainMatches(results[index], group);
  return next;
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
    case 'retry':
      if (current.loading || current.query !== action.query || current.scope !== action.scope ||
          !current.results.some(g => g.sourceId === action.sourceId && failedSource(g))) return state;
      next = { ...current, token, loading:true, retrying:action.sourceId };
      break;
    case 'progress':
      if (!current.loading || token !== current.token || current.retrying) return state;
      next = { ...current, results:putSource(current.results, action.group), total:action.total };
      break;
    case 'finish': {
      if (!current.loading || token !== current.token) return state;
      // A targeted retry can only replace its own slot. A broken connection
      // after the first delivery must not discard already usable results.
      let results = action.results || [];
      let failed = !!action.failed;
      if (current.retrying) {
        const group = results.find(g => g.sourceId === current.retrying);
        results = group ? putSource(current.results, group) : current.results;
        failed ||= !group || current.total > results.length;
      } else if (failed || (current.total && !results.length)) {
        // An aborted main-process batch resolves with an empty list.
        results = current.results;
        failed = true;
      } else if (current.results.length && results.some(failedSource)) {
        const received = new Map(current.results.map(g => [g.sourceId, g]));
        results = results.map(group => retainMatches(received.get(group.sourceId), group));
      }
      next = { ...current, loading:false, token:null, retrying:null, results, failed };
      break;
    }
    case 'reset': next = { ...emptySearch, scope:current.scope, token:null }; break;
    case 'clear': next = { ...emptySearch, draft:current.draft, scope:current.scope, token:null }; break;
    default: return state;
  }
  return { ...state, [id]: next };
}
