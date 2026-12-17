// Adapted from Nemu's normalizedModules. Only bundled React entries can be mounted.
export function createRegistry(manifests, entries) {
  const modules = new Map();
  const validId = id => typeof id === 'string' && /^[a-z][a-z0-9-]*$/.test(id);
  for (const raw of manifests) {
    const { id, tabs, schema } = raw;
    if (schema !== 'interlude.module/v1' || !validId(id) || id === 'welcome' || modules.has(id))
      throw new Error('无效或重复的模块标识 ' + id);
    const pages = new Set(tabs?.map(t => t.id));
    if (!tabs?.length || pages.size !== tabs.length || tabs.some(t => !validId(t.id) || !t.label))
      throw new Error('模块页面配置错误 ' + id);
    for (const tab of tabs) {
      if (tab.subpages === undefined) continue;
      if (!Array.isArray(tab.subpages)) throw new Error('模块子页面配置错误 ' + id);
      for (const page of tab.subpages) {
        if (!validId(page) || pages.has(page)) throw new Error('无效或重复的子页面 ' + id);
        pages.add(page);
      }
    }
    if (raw.search) pages.add('search');
    if (raw.sourceLabel) pages.add('sources');
    const load = entries[id];
    if (typeof load !== 'function') throw new Error('缺少模块入口 ' + id);
    modules.set(id, {
      ...raw, name: String(raw.name || id), kind: raw.kind || 'module',
      enabled: raw.enabled !== false, defaultPreferred: raw.defaultPreferred === true,
      load, accepts: page => pages.has(page),
    });
  }
  const list = [...modules.values()].filter(m => m.enabled).sort((a,b) => a.order - b.order);
  const preferred = list.find(m => m.defaultPreferred) || list[0];
  return {
    list, preferred,
    get(id) { const m = modules.get(id); return m?.enabled ? m : undefined; },
    searchTarget(id) {
      if (id !== 'welcome' && !this.get(id)) return undefined;
      return this.get(id)?.search ? this.get(id) : this.get('video') || list.find(m => m.search);
    },
  };
}
