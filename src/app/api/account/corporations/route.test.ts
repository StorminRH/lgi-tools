import { expect, test, vi } from 'vitest';
import { corporationsEndpoint } from '@/features/owned-structures/api-contract';

const viewer = vi.hoisted(() => ({ id: vi.fn(), read: vi.fn(), emit: vi.fn() }));
vi.mock('@/data/telemetry/usage-events', () => ({ emitUsageEvent: viewer.emit }));
vi.mock('@/composition/session', () => ({ getCurrentUserId: viewer.id }));
vi.mock('@/composition/sync/corp-structures-sync', () => ({ getCorporationsOnView: viewer.read }));

import { GET } from './route';

test('keeps corporation counts private and never reads another account for guests', async () => {
  viewer.id.mockResolvedValueOnce(null).mockResolvedValueOnce('viewer');
  const guest = await GET();
  expect(await guest.json()).toEqual({ corporations: [], refreshing: false });
  expect(viewer.read).not.toHaveBeenCalled();
  expect(viewer.emit).not.toHaveBeenCalled();

  const summary = {
    corporations: [{
      corporationId: 42,
      corporationName: 'Corp',
      structureAccess: 'use',
      structureCount: 2,
      canManageSharing: false,
      sharing: 'on',
    }],
    refreshing: true,
  };
  viewer.read.mockResolvedValueOnce(summary);
  const result = await GET();
  expect(result.headers.get('cache-control')).toBe('private, no-store');
  expect(corporationsEndpoint.responses[200].schema.parse(await result.json())).toEqual(summary);
  expect(viewer.read).toHaveBeenCalledExactlyOnceWith('viewer');
  expect(viewer.emit).toHaveBeenCalledWith('cost-metrics', {
    action: 'owned_data_read',
    metadata: expect.objectContaining({ endpoint: corporationsEndpoint.path, returned: 1 }),
  });
});
