import { createClientResource } from '@/lib/client-resource';
import { apiFetchData } from '@/transport/api-fetch-data';
import { type SkillCatalogGroup, skillCatalogEndpoint } from './api-contract';

/** Check the catalogue ETag when returning to the board after a possible SDE update. */
export const skillCatalogResource = createClientResource(async (): Promise<SkillCatalogGroup[]> => {
  const { groups } = await apiFetchData(skillCatalogEndpoint, 'skill catalogue', {
    cache: 'no-cache',
    signal: AbortSignal.timeout(10_000),
  });
  // Empty means no SDE is installed yet. Failing the read lets the resource retry instead of keeping it for the tab's life.
  if (groups.length === 0) throw new Error('The skill catalogue is empty.');
  return groups;
}, { revalidateOnMount: true });
