import { expect, onTestFinished, test, vi } from 'vitest';
import { skillCatalogResource } from './skill-catalog';

test('returning to the board revalidates once, retaining the last catalogue through a failed refresh', async () => {
  const catalog = (name: string) => [{ groupId: 1, name, skills: [] }];
  const response = (name: string) => Response.json({ groups: catalog(name) });
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(response('Old'))
    .mockResolvedValueOnce(Response.json({ groups: [] }))
    .mockResolvedValueOnce(response('New'));
  vi.stubGlobal('fetch', fetchMock);
  const visit = () => skillCatalogResource.subscribe(() => {});
  const first = visit();
  onTestFinished(() => {
    first();
    vi.unstubAllGlobals();
  });
  await expect(skillCatalogResource.load()).resolves.toEqual(catalog('Old'));
  const second = visit();
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(fetchMock).toHaveBeenCalledWith('/api/eve/skill-catalog', {
    method: 'GET', cache: 'no-cache', signal: expect.any(AbortSignal),
  });
  first();
  second();

  const returning = visit();
  onTestFinished(returning);
  expect(skillCatalogResource.get().value).toEqual(catalog('Old'));
  await expect(skillCatalogResource.load()).rejects.toThrow('empty');
  expect(skillCatalogResource.get()).toEqual({ value: catalog('Old'), failed: true });
  returning();

  const last = visit();
  onTestFinished(last);
  await expect(skillCatalogResource.load()).resolves.toEqual(catalog('New'));
  expect(skillCatalogResource.get()).toEqual({ value: catalog('New'), failed: false });
  expect(fetchMock).toHaveBeenCalledTimes(3);
});
