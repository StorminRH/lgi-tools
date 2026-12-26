'use client';

import { useSearchAnswer } from '@/platform/search/use-source-search';
import { MIN_STRUCTURE_SEARCH_LENGTH, type StructureSearchResult } from './api-contract';
import { searchStructures } from './structure-search-client';

const SEARCH_DEBOUNCE_MS = 250;

async function search(query: string, signal: AbortSignal): Promise<StructureSearchResult[]> {
  return query.length < MIN_STRUCTURE_SEARCH_LENGTH ? [] : searchStructures(query, signal);
}

const hasMatches = (hits: StructureSearchResult[]) => hits.length > 0;

/** Only show dockable structures returned for the current field value. A pasted one is searched at once. */
export function useStructureSearch(query: string, pasted = false): StructureSearchResult[] {
  const input = query.trim();
  const answer = useSearchAnswer(input, search, SEARCH_DEBOUNCE_MS, hasMatches, pasted);
  return answer?.query === input ? answer.result : [];
}
