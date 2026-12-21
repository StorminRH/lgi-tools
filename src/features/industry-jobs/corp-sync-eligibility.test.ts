import { expect, test } from 'vitest';
import { EVE_SCOPES } from '@/config/eve-scopes';
import { canSyncCorpIndustryJobs } from './corp-sync-eligibility';

const NEEDED: readonly string[] = [
  'esi-characters.read_corporation_roles.v1',
  'esi-industry.read_corporation_jobs.v1',
];

test('canSyncCorpIndustryJobs needs the roles and corporation jobs scopes and no other', () => {
  for (const scope of NEEDED) {
    expect(canSyncCorpIndustryJobs({ hasRefreshToken: true, missingScopes: [scope] }), scope).toBe(false);
  }
  const others = EVE_SCOPES.filter((scope) => !NEEDED.includes(scope));
  expect(canSyncCorpIndustryJobs({ hasRefreshToken: true, missingScopes: others })).toBe(true);
});
