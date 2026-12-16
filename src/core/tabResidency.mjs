// Keep navigation independent of residency. Background links load on first selection.
// A document with keyboard interaction or an open sign-in window stays resident.
export function residentTabs(selected, recent, tabs, protectedIds, saving) {
  const live = new Set();
  if (selected) live.add(selected);
  for (const id of recent) {
    if (saving && live.size >= 3) break;
    live.add(id);
  }
  if (!saving) for (const tab of tabs) live.add(tab.id);
  for (const id of protectedIds) live.add(id);
  return live;
}

export function prioritize(ids, id) {
  return !id || ids[0] === id ? ids : [id, ...ids.filter(key => key !== id)];
}
