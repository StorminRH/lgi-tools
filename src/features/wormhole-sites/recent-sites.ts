import { useMemo } from 'react';
import { z } from 'zod';
import { createClientStore, useClientStore } from '@/lib/client-store';
import { useHydrating } from '@/lib/use-hydrating';
import { readStoredJson, writeStoredJson } from '@/lib/web-storage';

const RECENT_KEY = 'lgi.sites.recent';
const RECENT_IDS = z.array(z.number().int());
const RECENT_LIMIT = 5;

// A guide reached directly can update a catalogue that Next has kept mounted.
const visits = createClientStore<number[] | null>(null);

export function useRecentSiteIds(): number[] {
  const hydrating = useHydrating();
  const recent = useClientStore(visits);
  return useMemo(() => recent ?? (hydrating ? [] : readRecent()), [recent, hydrating]);
}

export function visitSite(id: number): void {
  const current = visits.get() ?? readRecent();
  if (current[0] === id) return;
  const next = withVisit(current, id);
  visits.set(next);
  writeRecent(next);
}

/** The recent site ids after a visit: newest first, each once, five at most. */
export function withVisit(recent: readonly number[], id: number): number[] {
  return [id, ...recent.filter(other => other !== id)].slice(0, RECENT_LIMIT);
}

/** The site ids this tab visited, newest first. */
export function readRecent(): number[] {
  return readStoredJson(RECENT_KEY, RECENT_IDS, 'session') ?? [];
}

/** Keeps the visits for this tab. A browser that refuses the write leaves them in memory only. */
export function writeRecent(ids: readonly number[]): void {
  writeStoredJson(RECENT_KEY, ids, 'session');
}
