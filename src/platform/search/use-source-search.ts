'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';

/** A search's settled result, tagged with the query it answered. */
export interface SearchAnswer<R> {
  readonly query: string;
  readonly result: R;
}

/** The hits before any answer, one list for every field so memos over them hold. */
const NO_HITS: never[] = [];
Object.freeze(NO_HITS);

// Only this field's recent exact answers. A capped list cannot answer a narrower query.
const REUSE_MS = 15_000;
const MAX_RECENT = 8;

export type SearchRun<R> = (
  query: string,
  signal: AbortSignal,
  publish: (partial: R) => void,
) => Promise<R>;

interface RecentAnswer<R> extends SearchAnswer<R> {
  readonly expires: number;
  readonly source: SearchRun<R>;
}

/**
 * The latest settled answer for a field as it is typed, tagged with the query
 * it answered, so a caller can tell whether it answers what the field holds
 * now. A query waits for the debounce before running and stops publishing
 * as soon as the user edits it or leaves. Partial results update the field
 * while slower sources finish, but only the final answer can be reused.
 * Remote typeaheads opt into recent answer reuse by
 * supplying a stable result predicate. `pasted` says the query arrived whole
 * instead of a keystroke at a time, so its search does not wait.
 */
export function useSearchAnswer<R>(
  query: string,
  search: SearchRun<R>,
  debounceMs: number,
  reusable?: (result: R) => boolean,
  pasted = false,
): SearchAnswer<R> | null {
  const [answer, setAnswer] = useState<SearchAnswer<R> | null>(null);

  const recent = useRef<RecentAnswer<R>[]>([]);
  // Read as the query changes. The next keystroke clears it, which must not restart this search.
  const typingDelay = useEffectEvent(() => (pasted ? 0 : debounceMs));

  useEffect(() => {
    const hit = reusable && recent.current.find(
      (entry) => entry.source === search && entry.query === query && entry.expires > Date.now(),
    );
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      if (hit) {
        setAnswer({ query, result: hit.result });
        return;
      }
      const publish = (result: R) => {
        if (!ctrl.signal.aborted) setAnswer({ query, result });
      };
      void search(query, ctrl.signal, publish).then(
        (result) => {
          if (ctrl.signal.aborted) return;
          if (reusable?.(result)) {
            recent.current.unshift({ query, result, source: search, expires: Date.now() + REUSE_MS });
            recent.current.length = Math.min(recent.current.length, MAX_RECENT);
          }
          setAnswer({ query, result });
        },
        () => undefined,
      );
    }, hit ? 0 : typingDelay());
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [query, search, debounceMs, reusable]);

  return answer;
}

/**
 * The latest hits for a field as it is typed, from one scoped source or from
 * every source at once: useSearchAnswer's result, whichever query it answered,
 * and one shared empty list before the first answer.
 */
export function useSourceSearch<T>(
  query: string,
  search: SearchRun<T[]>,
  debounceMs: number,
): T[] {
  return useSearchAnswer(query, search, debounceMs)?.result ?? NO_HITS;
}
