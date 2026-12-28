import { createClientResource } from '@/lib/client-resource';
import { apiFetchData } from '@/transport/api-fetch-data';
import { type SkillCatalogGroup, skillCatalogEndpoint } from './api-contract';

/** Every published skill by group, read once per page and kept: it changes only with the SDE. */
export const skillCatalogResource = createClientResource(async (): Promise<SkillCatalogGroup[]> => {
  const { groups } = await apiFetchData(skillCatalogEndpoint, 'skill catalogue');
  // Empty means no SDE is installed yet. Failing the read lets the resource retry instead of keeping it for the tab's life.
  if (groups.length === 0) throw new Error('The skill catalogue is empty.');
  return groups;
});
