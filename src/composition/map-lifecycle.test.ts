import { expect, test, vi } from 'vitest';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import { ProjectionUnavailableError } from './map-access-projection';
import {
  deleteMapForUser,
  requestMapPurgeForUser,
  restoreMapForUser,
  type MapLifecycleDependencies,
} from './map-lifecycle';

const INPUT = { mapId: 'map-1' };
const PRINCIPALS = { characterIds: [42], corporationIds: [99] };
const PENDING = { mapId: 'map-1', version: 'captured' };
const APPLIED = {
  inserted: 0,
  updated: 0,
  deleted: 1,
  unchanged: 0,
  outcome: 'applied' as const,
};

test.each([
  {
    transition: 'delete',
    run: deleteMapForUser,
    writeKey: 'archiveMap',
    otherWriteKey: 'restoreMap',
    label: '[maps] archived map projection pending resync',
  },
  {
    transition: 'restore',
    run: restoreMapForUser,
    writeKey: 'restoreMap',
    otherWriteKey: 'archiveMap',
    label: '[maps] restored map projection pending resync',
  },
] as const)('map $transition writes, projects, then acknowledges; refuses, defers or rethrows otherwise', async ({
  run,
  writeKey,
  otherWriteKey,
  label,
}) => {
  const dependencies = (write: unknown, overrides: Partial<MapLifecycleDependencies> = {}): MapLifecycleDependencies => ({
    resolvePrincipals: vi.fn().mockResolvedValue(PRINCIPALS),
    [writeKey]: write,
    [otherWriteKey]: vi.fn().mockRejectedValue(new Error('wrong write')),
    ...overrides,
  });

  // An authorized write projects current state, then acknowledges the captured change.
  const order: string[] = [];
  const write = vi.fn(async () => {
    order.push('neon');
    return PENDING;
  });
  const acknowledgeAccess = vi.fn(async () => {
    order.push('acknowledge');
  });
  await expect(
    run('user', INPUT, dependencies(write, {
      projectAccess: vi.fn(async () => {
        order.push('projection');
        return APPLIED;
      }),
      acknowledgeAccess,
    })),
  ).resolves.toEqual({ ok: true, projectionPending: false });
  expect(write).toHaveBeenCalledWith('user', PRINCIPALS, 'map-1');
  expect(acknowledgeAccess).toHaveBeenCalledWith([PENDING]);
  expect(order).toEqual(['neon', 'projection', 'acknowledge']);

  // An unauthorized write projects nothing.
  const refusedProject = vi.fn();
  const refusedAcknowledge = vi.fn();
  await expect(
    run('user', INPUT, dependencies(vi.fn().mockResolvedValue(null), {
      projectAccess: refusedProject,
      acknowledgeAccess: refusedAcknowledge,
    })),
  ).resolves.toEqual({ ok: false });
  expect(refusedProject).not.toHaveBeenCalled();
  expect(refusedAcknowledge).not.toHaveBeenCalled();

  // An unavailable projection keeps the captured change pending and logs it.
  const cause = new ProjectionUnavailableError('offline');
  const pendingAcknowledge = vi.fn();
  const errors = silenceConsolePrefixes('error', [label]);
  try {
    await expect(
      run('user', INPUT, dependencies(vi.fn().mockResolvedValue(PENDING), {
        projectAccess: vi.fn().mockRejectedValue(cause),
        acknowledgeAccess: pendingAcknowledge,
      })),
    ).resolves.toEqual({ ok: true, projectionPending: true });
    expect(pendingAcknowledge).not.toHaveBeenCalled();
    expect(errors).toHaveBeenCalledExactlyOnceWith(label, { mapId: 'map-1', cause });
  } finally {
    errors.mockRestore();
  }

  // Any other projection failure is rethrown.
  const failure = new Error('bug');
  const failedAcknowledge = vi.fn();
  await expect(
    run('user', INPUT, dependencies(vi.fn().mockResolvedValue(PENDING), {
      projectAccess: vi.fn().mockRejectedValue(failure),
      acknowledgeAccess: failedAcknowledge,
    })),
  ).rejects.toBe(failure);
  expect(failedAcknowledge).not.toHaveBeenCalled();
});

test('map purge requests the purge without any projection or hard-delete effect', async () => {
  const requestPurge = vi.fn().mockResolvedValue(true);
  await expect(
    requestMapPurgeForUser('creator', INPUT, { requestPurge }),
  ).resolves.toEqual({ ok: true });
  expect(requestPurge).toHaveBeenCalledWith('creator', 'map-1');
});
