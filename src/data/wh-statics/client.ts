'use client';

import { singleFlight } from '@/lib/memoize';
import { apiFetchData } from '@/transport/api-fetch-data';
import { staticsAssetEndpoint, systemStaticsEndpoint } from './api-contract';

let snapshot: { version: string; index: Promise<Map<number, string[]>> } | undefined;

async function readSnapshot(version: string) {
  const data = await apiFetchData(staticsAssetEndpoint, 'wormhole statics', { params: { version } });
  if (data.version !== version) throw new Error('Stale wormhole statics');
  return new Map(data.systems);
}

async function fetchSystemStatics(systemId: number): Promise<readonly string[]> {
  const version = typeof document === 'undefined' ? undefined
    : document.querySelector<HTMLMetaElement>('meta[name="lgi-statics"]')?.content;
  if (version) {
    if (snapshot?.version !== version) snapshot = { version, index: readSnapshot(version) };
    const pending = snapshot.index;
    try {
      return (await pending).get(systemId) ?? [];
    } catch {
      if (snapshot?.index === pending) snapshot = undefined;
    }
  }
  return (await apiFetchData(systemStaticsEndpoint, 'system statics', { params: { systemId } })).statics;
}

/** Concurrent reads of one system share a request; a versioned snapshot serves all systems. */
export const loadSystemStatics = singleFlight(fetchSystemStatics);
