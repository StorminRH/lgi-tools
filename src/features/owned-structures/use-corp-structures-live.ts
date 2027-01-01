'use client';

import { type LiveDatasetState, useLiveDataset } from '@/components/use-live-dataset';
import { createClientStore, useClientStore } from '@/lib/client-store';
import { corpStructuresEndpoint } from './api-contract';
import type { CorpStructurePageView } from './types';

// A rig save bumps the revision, and every reader's loop starts over on it.
const structuresRevision = createClientStore(0);

export function refreshCorpStructures(): void {
  structuresRevision.set(structuresRevision.get() + 1);
}

/**
 * The structures drawer's full rows. Settings reads only membership counts.
 */
export function useCorpStructuresLive(
  initial: readonly CorpStructurePageView[],
): { corporations: readonly CorpStructurePageView[] } & Pick<LiveDatasetState, 'loading' | 'failed' | 'retry'> {
  const revision = useClientStore(structuresRevision);
  const { response, loading, failed, retry } = useLiveDataset(corpStructuresEndpoint, revision);
  return { corporations: response?.corporations ?? initial, loading, failed, retry };
}
