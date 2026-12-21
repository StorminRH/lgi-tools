import { expect, test } from 'vitest';
import { EVE_SCOPES } from '@/config/eve-scopes';
import { canSyncCorpStructures } from './corp-sync-eligibility';

const NEEDED: readonly string[] = [
  'esi-characters.read_corporation_roles.v1',
  'esi-corporations.read_structures.v1',
];

test('canSyncCorpStructures needs the roles and corporation structures scopes and no other', () => {
  for (const scope of NEEDED) {
    expect(canSyncCorpStructures({ hasRefreshToken: true, missingScopes: [scope] }), scope).toBe(false);
  }
  const others = EVE_SCOPES.filter((scope) => !NEEDED.includes(scope));
  expect(canSyncCorpStructures({ hasRefreshToken: true, missingScopes: others })).toBe(true);
});
