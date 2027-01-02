import type { ReactElement } from 'react';
import { expect, test, vi } from 'vitest';
import { settle } from '@/lib/__tests__/hook-runtime';

const h = vi.hoisted(() => ({ apiFetch: vi.fn() }));
const rt = await vi.hoisted(async () => (await import('@/lib/__tests__/hook-runtime')).createHookRuntime());
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  ...rt.react,
  useId: () => 'map-access',
}));
vi.mock('@/transport/api-client', () => ({ apiFetch: h.apiFetch }));

import { EditingMapAccessDialog, MapAccessDialog } from './MapAccessDialog';

test('an open access editor stays when a later reload fails', async () => {
  const map = {
    id: 'map-a', name: 'Alpha', createdAt: new Date('2026-08-12T12:00:00.000Z'), creatorName: 'Mapper',
    role: 'admin' as const, provenance: { kind: 'created' as const },
  };
  const data = {
    corporations: [], grants: [{ ownerType: 'character', ownerId: 42, name: 'Scout', role: 'editor' }], blocks: [],
  };
  const render = (editingMap: typeof map) => {
    const host = EditingMapAccessDialog({
      editingMap, onClose: vi.fn(), finalFocus: () => null, corporations: [], grantsByMapId: {}, blocksByMapId: {},
    }) as ReactElement;
    return rt.render(host.type as (props: unknown) => ReactElement, host.props);
  };
  h.apiFetch.mockResolvedValueOnce({ ok: true, data }).mockResolvedValueOnce({ ok: false, kind: 'network' });
  render(map);
  await settle();
  expect(render(map).type).toBe(MapAccessDialog);

  const refreshed = { ...map };
  render(refreshed);
  await settle();
  expect(h.apiFetch).toHaveBeenCalledTimes(2);
  expect(render(refreshed)).toMatchObject({ type: MapAccessDialog, props: { initialGrants: data.grants } });
});
