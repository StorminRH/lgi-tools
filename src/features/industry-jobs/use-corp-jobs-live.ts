'use client';

import { useMemo } from 'react';
import { useNow } from '@/lib/use-now';
import { type LiveDatasetState, useLiveDataset } from '@/components/use-live-dataset';
import { type CorpJobsResponse, corpIndustryJobsEndpoint } from './api-contract';
import { deriveCorpJobs, type ViewerCorpJobs } from './live-derive';

function corpJobsIsCold(response: CorpJobsResponse, hasEligible: boolean): boolean {
  return hasEligible && response.corporations.length === 0;
}

export function useCorpJobsLive(eligibleCharacterIds: number[]): {
  corporations: ViewerCorpJobs[];
} & LiveDatasetState {
  const hasEligible = eligibleCharacterIds.length > 0;
  const now = useNow(30_000);
  const { response, loading, failed, retry } = useLiveDataset(corpIndustryJobsEndpoint, hasEligible, corpJobsIsCold);
  const corporations = useMemo(() => deriveCorpJobs(response, now), [response, now]);
  return { corporations, names: response?.names ?? {}, now, loading, failed, retry };
}
