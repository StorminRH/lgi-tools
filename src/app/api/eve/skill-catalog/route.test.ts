import { beforeEach, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({ getSkillCatalog: vi.fn(), apiFetch: vi.fn() }));
vi.mock('@/data/eve-data/character-facts', () => ({ getSkillCatalog: h.getSkillCatalog }));
vi.mock('@/transport/api-client', () => ({ apiFetch: h.apiFetch }));

import { skillCatalogResource } from '@/data/eve-data/skill-catalog';
import { GET } from './route';

const GROUPS = [{ groupId: 257, name: 'Spaceship Command', skills: [{ typeId: 3327, name: 'Spaceship Command', rank: 1 }] }];

beforeEach(() => {
  h.getSkillCatalog.mockReset().mockResolvedValue(GROUPS);
  h.apiFetch.mockReset();
});

test('serves the catalogue with an ETag that changes only with its content', async () => {
  const first = await GET();
  expect(first.status).toBe(200);
  expect(await first.json()).toEqual({ groups: GROUPS });
  const etag = first.headers.get('etag');
  expect(etag).toBeTruthy();
  expect((await GET()).headers.get('etag')).toBe(etag);

  h.getSkillCatalog.mockResolvedValue([]);
  expect((await GET()).headers.get('etag')).not.toBe(etag);
});

test('the browser keeps a loaded catalogue, and asks again after an empty one', async () => {
  h.apiFetch.mockResolvedValueOnce({ ok: true, data: { groups: [] } }).mockResolvedValueOnce({ ok: true, data: { groups: GROUPS } });
  await expect(skillCatalogResource.load()).rejects.toThrow('empty');
  await expect(skillCatalogResource.load()).resolves.toEqual(GROUPS);
  await expect(skillCatalogResource.load()).resolves.toEqual(GROUPS);
  expect(h.apiFetch).toHaveBeenCalledTimes(2);
});
