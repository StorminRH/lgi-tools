'use client';

import { useMemo } from 'react';
import { useNow } from '@/lib/use-now';
import { type LiveDatasetState, useLiveDataset } from '@/components/use-live-dataset';
import { useEntityNames } from '@/data/eve-data/use-names';
import { type CorpJobsResponse, corpIndustryJobsEndpoint } from './api-contract';
import { deriveCorpJobs, type ViewerCorpJobs } from './live-derive';

function corpJobsIsCold(response: CorpJobsResponse, hasEligible: boolean): boolean {
  return hasEligible && response.corporations.length === 0;
}

export function useCorpJobsLive(eligibleCharacterIds: number[]): {
  corporations: ViewerCorpJobs[];
  entityNames: Record<string, string>;
} & LiveDatasetState {
  const hasEligible = eligibleCharacterIds.length > 0;
  const now = useNow(30_000);
  const { response, loading, failed, retry } = useLiveDataset(corpIndustryJobsEndpoint, hasEligible, corpJobsIsCold);
  const corporations = useMemo(() => deriveCorpJobs(response, now), [response, now]);
  // The response names everything it can; only what ESI could not answer is asked for again.
  const lateNames = useEntityNames(response?.pendingEntityIds ?? []);
  const entityNames = useMemo(() => ({ ...lateNames, ...response?.entityNames }), [lateNames, response]);
  return { corporations, entityNames, names: response?.names ?? {}, now, loading, failed, retry };
}
