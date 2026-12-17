import { useLayoutEffect, useMemo, useRef } from 'react';
import { readingWorkInSearch } from './readingWorks.mjs';

// Opening a fast hit leaves the search stream running. Let a failed directory
// pick up later matches without restarting a successful reader or its history.
export function useReadingCandidates(item, results, loading) {
  const work = useMemo(() => readingWorkInSearch(item, results), [item, results]);
  const latest = useRef(null);
  useLayoutEffect(() => {
    const before = latest.current;
    latest.current = { work, loading };
    before?.resolve?.(work);
  }, [work, loading]);
  useLayoutEffect(() => () => {
    latest.current?.resolve?.(null);
    latest.current = null;
  }, []);

  const more = previous => {
    const current = latest.current;
    if (!current || current.work !== previous) return current?.work;
    if (!current.loading) return null;
    return new Promise(resolve => { current.resolve = resolve; });
  };
  return { work, more };
}
