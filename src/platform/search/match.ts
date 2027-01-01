import fuzzysort from 'fuzzysort';

export type FuzzyMatch = {
  score: number;
  matchIndices: number[];
};

export function fuzzyMatch(query: string, target: string): FuzzyMatch | null {
  if (query.length === 0) {
    return { score: 0, matchIndices: [] };
  }
  const result = fuzzysort.single(query, target);
  if (result === null) return null;
  return {
    score: result.score,
    matchIndices: [...result.indexes],
  };
}

/**
 * Whether every word typed appears in the name, in any order and ignoring
 * case and extra whitespace (a stray empty word is in every name). A blank
 * query therefore matches every name; callers that want nothing for a blank
 * query check for it first.
 */
export function matchesAllWords(name: string, query: string): boolean {
  return allWordsMatcher(query)(name);
}

/** Prepare the same check once when filtering an entire catalogue. */
export function allWordsMatcher(query: string): (name: string) => boolean {
  const words = query.toLowerCase().split(/\s+/);
  return (name) => {
    const lower = name.toLowerCase();
    return words.every((word) => lower.includes(word));
  };
}
