import { beforeEach, expect, test, vi } from 'vitest';
import { sessionFixture } from '@/composition/__tests__/session-fixture';
import type { BetterAuthSession } from '@/composition/route-guards';

const reads = vi.hoisted(() => ({
  session: vi.fn<() => Promise<BetterAuthSession | null>>(),
  custom: vi.fn(),
}));

vi.mock('@/composition/session', () => ({ getFullSession: reads.session }));
vi.mock('@/data/eve-data/queries', () => ({ getStructureTypes: async () => [], getStructureRigs: async () => [] }));
vi.mock('@/features/custom-structures/queries', () => ({ listCustomStructures: reads.custom }));

import { GET } from './route';

beforeEach(() => {
  reads.session.mockReset();
  reads.custom.mockReset().mockResolvedValue([]);
});

test('server rows carry the account and active character that authorized their read', async () => {
  reads.session.mockResolvedValue(sessionFixture({ user: { id: 'account-a' }, characterId: 101 }));
  const response = await GET();
  expect(response.headers.get('cache-control')).toEqual('private, no-store');
  const result = await response.json();
  expect(result.owner).toEqual({ userId: 'account-a', characterId: 101 });
  expect(result.initialCustom).toEqual([]);
  expect(reads.custom).toHaveBeenCalledExactlyOnceWith('account-a');
});

test.each([null, sessionFixture({ user: { id: 'account-a' }, characterId: null })])('a session without an active identity does not read structures', async (session) => {
  reads.session.mockResolvedValue(session);
  expect((await GET()).status).toBe(401);
  expect(reads.custom).not.toHaveBeenCalled();
});
