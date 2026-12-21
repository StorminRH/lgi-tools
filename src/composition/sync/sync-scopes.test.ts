import { expect, test } from 'vitest';
import { LOCATION_SYNC_SCOPES } from '@/data/location-tracking/sync-eligibility';

// Location has no per-feature eligibility test to pin its set, so it is pinned
// here. Membership in the sign-in scopes is checked at compile time: each set
// satisfies readonly EveScope[].
test('LOCATION_SYNC_SCOPES pins the three location ESI scopes', () => {
  expect([...LOCATION_SYNC_SCOPES]).toEqual([
    'esi-location.read_location.v1',
    'esi-location.read_ship_type.v1',
    'esi-location.read_online.v1',
  ]);
});
