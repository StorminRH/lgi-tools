import { beforeEach, expect, test, vi } from 'vitest';
import { unauthenticatedFailure } from '@/lib/failure';
import { GET } from './route';

const mocks = vi.hoisted(() => ({
  checkUserId: vi.fn(),
  mapEditorData: vi.fn(),
}));

vi.mock('@/composition/route-guards', () => ({ checkUserId: mocks.checkUserId }));
vi.mock('@/composition/map-access', () => ({ mapEditorData: mocks.mapEditorData }));

const MAP_ID = '11111111-1111-4111-8111-111111111111';

function read(mapId = MAP_ID) {
  return GET(new Request(`https://example.test/api/maps/editor/${mapId}`), {
    params: Promise.resolve({ mapId }),
  });
}

beforeEach(() => {
  mocks.checkUserId.mockReset().mockResolvedValue({ ok: true, userId: 'user-1' });
  mocks.mapEditorData.mockReset();
});

test('returns private editor rows only for the authenticated map administrator', async () => {
  const editor = {
    corporations: [{ corporationId: 17, name: 'Alliance logistics' }],
    grants: [{ ownerType: 'character', ownerId: 42, name: 'Scout', role: 'editor' }],
    blocks: [{ characterId: 37, name: 'Former scout' }],
  };
  mocks.mapEditorData.mockResolvedValue(editor);

  const response = await read();
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(mocks.mapEditorData).toHaveBeenCalledExactlyOnceWith('user-1', MAP_ID);
  await expect(response.json()).resolves.toEqual(editor);
});

test('requires a session and valid map id before reading access rows', async () => {
  mocks.checkUserId.mockResolvedValueOnce({ ok: false, failure: unauthenticatedFailure() });
  expect((await read()).status).toBe(401);
  expect((await read('not-a-uuid')).status).toBe(403);
  expect(mocks.mapEditorData).not.toHaveBeenCalled();
});

test('refuses a viewer with no admin grant without returning editor data', async () => {
  mocks.mapEditorData.mockResolvedValue(null);
  const response = await read();
  expect(response.status).toBe(403);
  await expect(response.json()).resolves.toMatchObject({ code: 'map_admin_required' });
});
