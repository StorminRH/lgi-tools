'use client';

import { singleFlight } from '@/lib/memoize';
import { apiFetchData } from '@/transport/api-fetch-data';
import { staticsAssetEndpoint, staticsVersionEndpoint, systemStaticsEndpoint } from './api-contract';

let snapshot: { version: string; index: Promise<Map<number, string[]>> } | undefined;

async function readSnapshot(version: string) {
  const data = await apiFetchData(staticsAssetEndpoint, 'wormhole statics', { params: { version } });
  if (data.version !== version) throw new Error('Stale wormhole statics');
  return new Map(data.systems);
}

// A mounted layout can keep its original hint across a promotion. Check
// once per active minute across pickers, without polling an idle map.
const CURRENT_MS = 60_000;
let checked: { hint: string; version: string; until: number } | undefined;
const currentVersion = singleFlight(async (hint: string) => {
  const now = Date.now();
  if (checked?.hint === hint && now < checked.until) return checked.version;
  const age = performance.now();
  const useHint = !checked && age < CURRENT_MS;
  const version = useHint ? hint : (await apiFetchData(staticsVersionEndpoint, 'statics version')).version;
  checked = { hint, version, until: now + CURRENT_MS - (useHint ? age : 0) };
  return version;
});

async function loadIndex(hint: string) {
  const version = await currentVersion(hint);
  if (snapshot?.version !== version) snapshot = { version, index: readSnapshot(version) };
  const pending = snapshot.index;
  try {
    return await pending;
  } catch (error) {
    if (snapshot?.index === pending) {
      snapshot = undefined;
      checked = undefined;
    }
    throw error;
  }
}

async function fetchSystemStatics(systemId: number): Promise<readonly string[]> {
  const hint = typeof document === 'undefined' ? undefined
    : document.querySelector<HTMLMetaElement>('meta[name="lgi-statics"]')?.content;
  if (hint) {
    const index = await loadIndex(hint).catch(() => undefined);
    if (index) return index.get(systemId) ?? [];
  }
  return (await apiFetchData(systemStaticsEndpoint, 'system statics', { params: { systemId } })).statics;
}

/** Concurrent reads of one system share a request; a versioned snapshot serves all systems. */
export const loadSystemStatics = singleFlight(fetchSystemStatics);
