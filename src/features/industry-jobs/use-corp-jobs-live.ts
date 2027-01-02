'use client';

import { useMemo } from 'react';
import { useNow } from '@/lib/use-now';
import { type LiveDatasetState, useLiveDataset } from '@/components/use-live-dataset';
import { useEntityNames } from '@/data/eve-data/use-names';
import { type CorpJobsResponse, corpIndustryJobsEndpoint } from './api-contract';
import { deriveCorpJobs, mergeEntityNames, type ViewerCorpJobs } from './live-derive';

function corpJobsIsCold(response: CorpJobsResponse, hasEligible: boolean): boolean {
  return hasEligible && response.corporations.length === 0;
}

export function useCorpJobsLive(eligibleCharacterIds: number[] | null): {
  corporations: ViewerCorpJobs[];
  entityNames: Record<string, string>;
} & LiveDatasetState {
  // A failed eligibility read still needs the cold-board rechecks.
  const hasEligible = eligibleCharacterIds?.length !== 0;
  const now = useNow(30_000);
  const { response, loading, failed, retry } = useLiveDataset(corpIndustryJobsEndpoint, hasEligible, corpJobsIsCold);
  const corporations = useMemo(() => deriveCorpJobs(response, now), [response, now]);
  // The server supplies stored names. Only missing and aged-out ones need an ESI lookup.
  const lateNames = useEntityNames(response?.pendingEntityIds ?? []);
  const entityNames = useMemo(() => mergeEntityNames(response, lateNames), [lateNames, response]);
  return { corporations, entityNames, names: response?.names ?? {}, now, loading, failed, retry };
}
