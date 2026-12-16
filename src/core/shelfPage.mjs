// Balance the final two spreads without changing the provider's order or leaving a lone title.
export function shelfPage(items, page, size) {
  const count = Math.ceil(items.length / size);
  const index = Math.max(0, Math.min(page, count - 1));
  const lastPair = Math.max(0, count - 2) * size;
  const split = lastPair + Math.ceil((items.length - lastPair) / 2);
  const start = index === count - 1 && index > 0 ? split : index * size;
  const end = index === count - 2 ? split : start + size;
  return { count, index, rows:items.slice(start,end) };
}
