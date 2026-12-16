// Refresh sections independently. A push from the host supersedes every older
// read of the same section, without invalidating other concurrent requests.
export function createWorkspaceData(api, apply, onIssues) {
  const reads = {
    sources: ['影视来源', () => api.sources.list()],
    favorites: ['收藏', () => api.favorites.list()],
    history: ['历史', () => api.history.list()],
    settings: ['设置', () => api.settings.get()],
    stats: ['拦截统计', () => api.settings.adblockStats()],
    downloads: ['下载', () => api.downloads.list()],
  };
  const latest = new Map();
  const issues = new Set();
  function report(id, bad) {
    if (issues.has(id) === bad) return;
    if (bad) issues.add(id);
    else issues.delete(id);
    onIssues([...issues].map(k => reads[k][0]));
  }
  function update(id, data) {
    latest.delete(id);
    const valid = id === 'settings' || id === 'stats'
      ? data && typeof data === 'object' && !Array.isArray(data)
      : Array.isArray(data);
    if (valid) apply[id](data);
    report(id, !valid);
  }
  function reload(keys = Object.keys(apply)) {
    return Promise.all(keys.map(async id => {
      const request = Symbol(id);
      latest.set(id, request);
      try {
        const data = await reads[id][1]();
        if (latest.get(id) === request) update(id, data);
      } catch {
        if (latest.get(id) === request) report(id, true);
      }
    }));
  }
  return {reload, update, retry:() => reload([...issues]), cancel:() => latest.clear()};
}
