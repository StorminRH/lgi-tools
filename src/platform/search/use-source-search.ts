'use client';

import { useEffect, useRef, useState } from 'react';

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

interface RecentAnswer<R> extends SearchAnswer<R> {
  readonly expires: number;
  readonly source: (query: string, signal: AbortSignal) => Promise<R>;
}

/** How many characters an edit put in. A paste over a selection counts in full, whatever it replaced. */
function insertedLength(before: string, after: string): number {
  const shared = Math.min(before.length, after.length);
  let start = 0;
  while (start < shared && before[start] === after[start]) start++;
  let end = 0;
  while (end < shared - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  return after.length - start - end;
}

/**
 * The latest settled answer for a field as it is typed, tagged with the query
 * it answered, so a caller can tell whether it answers what the field holds
 * now. The search runs once the query has held for `debounceMs`; a newer run
 * aborts the one still in flight, and so does unmounting. A search that
 * rejects, or settles after its run was aborted, leaves the previous answer.
 * Remote typeaheads opt into immediate cancellation, multi-character inserts
 * and recent answer reuse by supplying a stable result predicate.
 */
export function useSearchAnswer<R>(
  query: string,
  search: (query: string, signal: AbortSignal) => Promise<R>,
  debounceMs: number,
  reusable?: (result: R) => boolean,
): SearchAnswer<R> | null {
  const [answer, setAnswer] = useState<SearchAnswer<R> | null>(null);
  const ctrlRef = useRef<AbortController | null>(null);

  const recent = useRef<RecentAnswer<R>[]>([]);
  const previous = useRef('');

  useEffect(() => {
    const inserted = insertedLength(previous.current, query);
    previous.current = query;
    const hit = reusable && recent.current.find(
      (entry) => entry.source === search && entry.query === query && entry.expires > Date.now(),
    );
    const delay = hit || (reusable && inserted >= 3) ? 0 : debounceMs;
    const timer = setTimeout(() => {
      ctrlRef.current?.abort();
      if (hit) {
        setAnswer({ query, result: hit.result });
        return;
      }
      const ctrl = new AbortController();
      ctrlRef.current = ctrl;
      void search(query, ctrl.signal).then(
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
    }, delay);
    return () => {
      clearTimeout(timer);
      if (reusable) ctrlRef.current?.abort();
    };
  }, [query, search, debounceMs, reusable]);

  useEffect(() => () => ctrlRef.current?.abort(), []);

  return answer;
}

/**
 * The latest hits for a field as it is typed, from one scoped source or from
 * every source at once: useSearchAnswer's result, whichever query it answered,
 * and one shared empty list before the first answer.
 */
export function useSourceSearch<T>(
  query: string,
  search: (query: string, signal: AbortSignal) => Promise<T[]>,
  debounceMs: number,
): T[] {
  return useSearchAnswer(query, search, debounceMs)?.result ?? NO_HITS;
}
