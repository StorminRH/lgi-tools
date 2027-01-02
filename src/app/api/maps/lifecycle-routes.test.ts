import { expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({
  deleteMapForUser: vi.fn(),
  restoreMapForUser: vi.fn(),
  requestMapPurgeForUser: vi.fn(),
  checkUserId: vi.fn(),
}));

vi.mock('@/composition/map-lifecycle', () => ({
  deleteMapForUser: (...args: unknown[]) => h.deleteMapForUser(...args),
  restoreMapForUser: (...args: unknown[]) => h.restoreMapForUser(...args),
  requestMapPurgeForUser: (...args: unknown[]) => h.requestMapPurgeForUser(...args),
}));
vi.mock('@/composition/route-guards', () => ({
  checkUserId: (...args: unknown[]) => h.checkUserId(...args),
}));

import { postJson } from '@/lib/__tests__/route-requests';
import { POST as deleteMap } from './delete/route';
import { POST as purgeMapNow } from './purge-now/route';
import { POST as restoreMap } from './restore/route';

const MAP_ID = '11111111-1111-4111-8111-111111111111';

test.each([
  ['delete', deleteMap, h.deleteMapForUser, 'map_admin_required'],
  ['restore', restoreMap, h.restoreMapForUser, 'map_restore_unavailable'],
  ['purge-now', purgeMapNow, h.requestMapPurgeForUser, 'map_creator_required'],
] as const)('POST /api/maps/%s refuses anonymous and malformed calls, returns its declared denial, and dispatches one map id', async (path, route, owner, code) => {
  h.checkUserId.mockReset().mockResolvedValue({ ok: true, userId: 'user-1' });
  owner.mockReset().mockResolvedValue({ ok: true, projectionPending: false });
  const url = `/api/maps/${path}`;

  h.checkUserId.mockResolvedValueOnce({
    ok: false,
    failure: { category: 'unauthenticated', code: 'unauthenticated' },
  });
  expect((await route(postJson(url, { mapId: MAP_ID }))).status).toBe(401);
  expect((await route(postJson(url, { mapId: 'not-a-uuid' }))).status).toBe(400);
  expect(owner).not.toHaveBeenCalled();

  owner.mockResolvedValueOnce({ ok: false });
  const denied = await route(postJson(url, { mapId: MAP_ID }));
  expect(denied.status).toBe(403);
  await expect(denied.json()).resolves.toMatchObject({ code });

  owner.mockClear();
  const response = await route(postJson(url, { mapId: MAP_ID }));
  expect(response.status).toBe(204);
  expect(owner).toHaveBeenCalledExactlyOnceWith('user-1', { mapId: MAP_ID });
});
