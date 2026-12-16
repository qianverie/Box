import { createRegistry } from './registry.mjs';

export function configuredRegistry(bundled, local, prefs, loadWeb, icon) {
  const extras = local.map((m,i) => ({
    ...m, schema: 'interlude.module/v1', kind: 'web', order: 100+i, icon,
    tabs: [{id:'web',label:m.name}], load:loadWeb,
  }));
  const position = id => {
    const n = prefs.order.indexOf(id);
    return n < 0 ? Infinity : n;
  };
  const all = [...bundled, ...extras].sort((a,b) => position(a.id) - position(b.id) || a.order-b.order)
    .map((m,i) => ({
      ...m, order:i+1, enabled:m.enabled !== false && !prefs.disabled.includes(m.id),
      hidden:prefs.hidden.includes(m.id), defaultPreferred:m.id === prefs.preferred,
      landing:m.tabs.find(t => t.id === prefs.landing[m.id])?.id || m.tabs[0].id,
    }));
  const registry = createRegistry(all, Object.fromEntries(all.map(m => [m.id,m.load])));
  const visible = registry.list.filter(m => !m.hidden);
  return {
    ...registry, all, visible,
    preferred:registry.get(prefs.preferred) || visible[0] || registry.list[0],
    searchable:registry.list.filter(m => m.search),
    sourceManagers:registry.list.filter(m => m.sourceLabel),
  };
}
