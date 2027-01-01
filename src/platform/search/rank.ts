import fuzzysort, { type SnapshotKey } from 'fuzzysort';
import { fuzzyMatch, type FuzzyMatch } from './match';
import type { SearchResult, SearchSource } from '.';

/**
 * The most rows an indexed search builds. It sits above every indexed
 * source's limit (searchAll slices to that), and keeps a broad query over a
 * large index from building results nobody sees.
 */
const INDEXED_RESULT_CAP = 20;

/**
 * The items whose label fuzzy-matches the query, best score first, capped at
 * limit when one is given. Equal scores keep input order unless tieBreak
 * orders them. An empty query matches every item with score 0, so input
 * order holds. Ranking and the cap run on the raw matches, so toResult runs
 * only for the rows returned.
 */
export function rankFuzzyResults<T>(
  items: readonly T[],
  query: string,
  getLabel: (item: T) => string,
  toResult: (item: T, match: FuzzyMatch) => SearchResult,
  opts?: { limit?: number; tieBreak?: (a: T, b: T) => number },
): SearchResult[] {
  const matched: { item: T; match: FuzzyMatch }[] = [];
  for (const item of items) {
    const match = fuzzyMatch(query, getLabel(item));
    if (match) matched.push({ item, match });
  }
  matched.sort((a, b) => b.match.score - a.match.score || (opts?.tieBreak?.(a.item, b.item) ?? 0));
  const kept = opts?.limit === undefined ? matched : matched.slice(0, opts.limit);
  return kept.map(({ item, match }) => toResult(item, match));
}

interface IndexedItem<T> {
  item: T;
  index: number;
  target: ReturnType<typeof fuzzysort.prepare>;
}

// The heap does not preserve input order across ties. Ask for a sentinel
// below the cutoff, widening only when it ties the last visible match.
function bestMatches<T>(query: string, targets: SnapshotKey<IndexedItem<T>>) {
  const cap = INDEXED_RESULT_CAP;
  const first = fuzzysort.go(query, targets, { limit: cap + 1, threshold: 0 });
  const matches = first.length > cap && first[cap]!.score === first[cap - 1]!.score
    // Include every boundary tie without sorting thousands of weaker hits.
    // Allow for rounding when fuzzysort converts the score back to its scale.
    ? fuzzysort.go(query, targets, { limit: 0, threshold: Math.max(0, first[cap]!.score - 1e-10) })
    : first;
  return [...matches].sort((a, b) => b.score - a.score || a.obj.index - b.obj.index).slice(0, cap);
}

/**
 * A search over an index loaded on first use. An empty query returns nothing
 * without loading, a query aborted while the index loads returns nothing, and
 * a failed load rejects so the caller can try again. It builds at most 20
 * rows, and searchAll caps those at the source's limit.
 */
export function indexedFuzzySearch<T>(opts: {
  load: () => Promise<readonly T[]>;
  label: (item: T) => string;
  toResult: (item: T, match: FuzzyMatch) => SearchResult;
}): SearchSource['search'] {
  const snapshots = new WeakMap<readonly T[], SnapshotKey<IndexedItem<T>>>();
  return async (query, ctx) => {
    if (query.length === 0) return [];
    const items = await opts.load();
    if (ctx.signal?.aborted) return [];
    let snapshot = snapshots.get(items);
    if (!snapshot) {
      const targets = items.map((item, index) => ({ item, index, target: fuzzysort.prepare(opts.label(item)) }));
      snapshot = fuzzysort.snapshot(targets, { key: 'target' });
      snapshots.set(items, snapshot);
    }
    return bestMatches(query, snapshot).map(match => opts.toResult(match.obj.item, {
      score: match.score, matchIndices: [...match.indexes],
    }));
  };
}
