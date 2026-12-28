import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import { settle } from '@/lib/__tests__/hook-runtime';

vi.mock('@/composition/account-lifecycle/tracking-merge-retry', () => ({
  reconcileTrackingMerges: vi.fn().mockResolvedValue({ succeeded: 0, failed: 0, deferred: 0 }),
}));

const mocks = vi.hoisted(() => ({
  hasAuthorizationWork: vi.fn(),
  suspendOverdueAuthorizations: vi.fn(),
  listAuthorizationAccessChanges: vi.fn(),
  acknowledgeAuthorizationAccessChange: vi.fn(),
  listDueAuthorizations: vi.fn(),
  claimAuthorization: vi.fn(),
  getFreshAccessTokenForCharacter: vi.fn(),
  enqueueAffectedMapAccessChanges: vi.fn(),
  readPendingMapAccessChanges: vi.fn(),
  acknowledgeMapAccessChanges: vi.fn(),
  projectMapAccess: vi.fn(),
  refreshAffiliationsWithOutcome: vi.fn(),
  reconcileAffiliationAccessOnVisit: vi.fn(),
  settleActiveCharacter: vi.fn(),
  oncePerCooldown: vi.fn(),
}));
vi.mock('@/platform/auth/linked-characters', () => ({ settleActiveCharacter: mocks.settleActiveCharacter }));
vi.mock('@/lib/cooldown', () => ({ oncePerCooldown: mocks.oncePerCooldown }));
vi.mock('@/platform/auth/authorization-store', () => ({
  hasAuthorizationWork: mocks.hasAuthorizationWork,
  suspendOverdueAuthorizations: mocks.suspendOverdueAuthorizations,
  listAuthorizationAccessChanges: mocks.listAuthorizationAccessChanges,
  acknowledgeAuthorizationAccessChange: mocks.acknowledgeAuthorizationAccessChange,
  listDueAuthorizations: mocks.listDueAuthorizations,
  claimAuthorization: mocks.claimAuthorization,
}));
vi.mock('@/platform/auth/eve-token-service', () => ({
  getFreshAccessTokenForCharacter: mocks.getFreshAccessTokenForCharacter,
}));
vi.mock('@/data/maps/queries', () => ({
  enqueueAffectedMapAccessChanges: mocks.enqueueAffectedMapAccessChanges,
}));
vi.mock('@/platform/auth/affiliation-store', () => ({
  MAX_PENDING_BATCH: 100,
  readPendingMapAccessChanges: mocks.readPendingMapAccessChanges,
  acknowledgeMapAccessChanges: mocks.acknowledgeMapAccessChanges,
}));
vi.mock('@/platform/auth/affiliation', () => ({
  refreshAffiliationsWithOutcome: mocks.refreshAffiliationsWithOutcome,
}));
vi.mock('./map-access-projection', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  projectMapAccess: mocks.projectMapAccess,
}));
// Visit drains coalesce per instance (map-affiliation-access.test.ts pins that); here each visit drains.
vi.mock('./map-affiliation-access', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  reconcileAffiliationAccessOnVisit: mocks.reconcileAffiliationAccessOnVisit,
}));

import { checkCharacterAuthorizations, checkUserCharacterAuthorizations } from './character-authorization';
import { reconcileAffiliationAccess } from './map-affiliation-access';

const change = { id: 'alice-account', characterId: '42', changedAt: new Date('2026-09-28T12:00:00Z') };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.hasAuthorizationWork.mockResolvedValue(true);
  mocks.listAuthorizationAccessChanges.mockResolvedValue([]);
  mocks.listDueAuthorizations.mockResolvedValue([]);
  mocks.readPendingMapAccessChanges.mockResolvedValue([]);
  mocks.claimAuthorization.mockResolvedValue(true);
  mocks.projectMapAccess.mockResolvedValue({ outcome: 'applied' });
  mocks.reconcileAffiliationAccessOnVisit.mockImplementation(reconcileAffiliationAccess);
  mocks.oncePerCooldown.mockImplementation(async (_key: string, _seconds: number, task: () => Promise<void>) => task());
});

afterEach(() => { vi.restoreAllMocks(); });

it('persists access changes before acknowledging them, then drains the map outbox', async () => {
  mocks.listAuthorizationAccessChanges.mockResolvedValueOnce([change]);
  await checkCharacterAuthorizations('alice');
  expect(mocks.enqueueAffectedMapAccessChanges).toHaveBeenCalledWith(42);
  expect(mocks.acknowledgeAuthorizationAccessChange).toHaveBeenCalledWith(change.id, change.changedAt);
  expect(mocks.enqueueAffectedMapAccessChanges.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.acknowledgeAuthorizationAccessChange.mock.invocationCallOrder[0]!,
  );
  expect(mocks.acknowledgeAuthorizationAccessChange.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.readPendingMapAccessChanges.mock.invocationCallOrder[0]!,
  );
  // The drain after enqueueing must see the rows it just queued, so it is never the coalesced visit drain.
  expect(mocks.readPendingMapAccessChanges).toHaveBeenCalledTimes(2);
  expect(mocks.reconcileAffiliationAccessOnVisit).not.toHaveBeenCalled();
});

it('retains the access-change marker when persisting the outbox fails', async () => {
  mocks.listAuthorizationAccessChanges.mockResolvedValueOnce([change]);
  mocks.enqueueAffectedMapAccessChanges.mockRejectedValueOnce(new Error('database unavailable'));
  await expect(checkCharacterAuthorizations('alice')).rejects.toThrow('database unavailable');
  expect(mocks.acknowledgeAuthorizationAccessChange).not.toHaveBeenCalled();
  expect(mocks.getFreshAccessTokenForCharacter).not.toHaveBeenCalled();
});

it('publishes newly confirmed invalid authorization in the same worker run', async () => {
  mocks.listDueAuthorizations.mockResolvedValue([{ id: change.id, characterId: '42' }]);
  mocks.getFreshAccessTokenForCharacter.mockImplementation(async () => {
    mocks.listAuthorizationAccessChanges.mockResolvedValueOnce([change]);
    return { kind: 'reauth_required' };
  });
  await checkCharacterAuthorizations('alice');
  expect(mocks.getFreshAccessTokenForCharacter).toHaveBeenCalledWith(42, { forceRefresh: true });
  expect(mocks.getFreshAccessTokenForCharacter.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.enqueueAffectedMapAccessChanges.mock.invocationCallOrder[0]!,
  );
  expect(mocks.enqueueAffectedMapAccessChanges.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.readPendingMapAccessChanges.mock.invocationCallOrder[1]!,
  );
});

it('acknowledges a malformed account id without enqueueing map access and never refreshes one', async () => {
  mocks.listAuthorizationAccessChanges.mockResolvedValueOnce([{ ...change, characterId: 'not-a-number' }]);
  mocks.listDueAuthorizations.mockResolvedValue([
    { id: 'malformed-account', characterId: '' },
    { id: 'account-1', characterId: '101' },
  ]);

  await checkCharacterAuthorizations('alice');

  expect(mocks.enqueueAffectedMapAccessChanges).not.toHaveBeenCalled();
  expect(mocks.acknowledgeAuthorizationAccessChange).toHaveBeenCalledExactlyOnceWith(change.id, change.changedAt);
  expect(mocks.claimAuthorization.mock.calls.map(([id]) => id)).toEqual(['malformed-account', 'account-1']);
  expect(mocks.getFreshAccessTokenForCharacter).toHaveBeenCalledExactlyOnceWith(101, { forceRefresh: true });
});

it('stops claiming due characters once a claim fails and leaves the run failed', async () => {
  const due = Array.from({ length: 8 }, (_, i) => ({ id: `account-${i}`, characterId: String(100 + i) }));
  mocks.listDueAuthorizations.mockResolvedValue(due);
  mocks.claimAuthorization.mockImplementation(async (id: string) => {
    if (id === 'account-0') throw new Error('authorization store unavailable');
    return true;
  });

  await expect(checkCharacterAuthorizations('alice')).rejects.toThrow('authorization store unavailable');
  await settle();

  expect(mocks.claimAuthorization.mock.calls.map(([id]) => id)).toEqual([
    'account-0',
    'account-1',
    'account-2',
    'account-3',
  ]);
  expect(mocks.getFreshAccessTokenForCharacter.mock.calls.map(([characterId]) => characterId)).toEqual([101, 102, 103]);
  expect(mocks.suspendOverdueAuthorizations).toHaveBeenCalledOnce();
});

it('logs a failed token check and still checks the other characters before publishing', async () => {
  const errors = silenceConsolePrefixes('error', ['[character-authorization] check failed']);
  const down = new Error('SSO unavailable');
  mocks.listDueAuthorizations.mockResolvedValue([
    { id: 'account-1', characterId: '101' },
    { id: 'account-2', characterId: '102' },
  ]);
  mocks.getFreshAccessTokenForCharacter.mockRejectedValueOnce(down);

  await checkCharacterAuthorizations('alice');

  expect(mocks.getFreshAccessTokenForCharacter.mock.calls.map(([characterId]) => characterId)).toEqual([101, 102]);
  expect(errors).toHaveBeenCalledExactlyOnceWith('[character-authorization] check failed for 101', down);
  expect(mocks.suspendOverdueAuthorizations).toHaveBeenCalledTimes(2);
});

it('runs the background check once per user in five minutes, settling the active character first', async () => {
  await checkUserCharacterAuthorizations('alice');
  expect(mocks.oncePerCooldown).toHaveBeenCalledExactlyOnceWith('lgi:authz-checked:alice', 300, expect.any(Function));
  expect(mocks.settleActiveCharacter).toHaveBeenCalledExactlyOnceWith('alice');
  expect(mocks.settleActiveCharacter.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.hasAuthorizationWork.mock.invocationCallOrder[0]!,
  );

  mocks.hasAuthorizationWork.mockClear();
  mocks.oncePerCooldown.mockResolvedValueOnce(undefined);
  await checkUserCharacterAuthorizations('alice');
  expect(mocks.hasAuthorizationWork).not.toHaveBeenCalled();
});

it('publishes queued access changes even when the active character repair fails', async () => {
  const errors = silenceConsolePrefixes('error', ['[character-authorization] background check failed']);
  const failure = new Error('repair failed');
  mocks.settleActiveCharacter.mockRejectedValueOnce(failure);
  mocks.listAuthorizationAccessChanges.mockResolvedValueOnce([change]);
  await checkUserCharacterAuthorizations('alice');
  expect(mocks.acknowledgeAuthorizationAccessChange).toHaveBeenCalledWith(change.id, change.changedAt);
  expect(errors).toHaveBeenCalledWith('[character-authorization] background check failed for alice', failure);
});

it('logs and absorbs a failed background run so the request that started it is unaffected', async () => {
  const errors = silenceConsolePrefixes('error', ['[character-authorization] background check failed']);
  const down = new Error('database unavailable');
  mocks.hasAuthorizationWork.mockRejectedValueOnce(down);

  await expect(checkUserCharacterAuthorizations('alice')).resolves.toBeUndefined();

  expect(errors).toHaveBeenCalledExactlyOnceWith('[character-authorization] background check failed for alice', down);
  expect(mocks.listDueAuthorizations).not.toHaveBeenCalled();
});

it('delivers a failed queued revocation on a later healthy visit', async () => {
  const pending = [{ mapId: 'revoked-map', version: 'revocation-version' }];
  mocks.hasAuthorizationWork.mockResolvedValue(false);
  mocks.readPendingMapAccessChanges.mockResolvedValue(pending);
  mocks.projectMapAccess.mockRejectedValueOnce(new Error('Convex unavailable'));
  silenceConsolePrefixes('error', ['[map-affiliation-access] projection retained for retry']);

  await checkCharacterAuthorizations('alice');
  expect(mocks.acknowledgeMapAccessChanges).toHaveBeenLastCalledWith([], pending);

  await checkCharacterAuthorizations('alice');
  expect(mocks.projectMapAccess).toHaveBeenCalledTimes(2);
  expect(mocks.projectMapAccess).toHaveBeenLastCalledWith('revoked-map', { timeoutMs: 4_000 });
  expect(mocks.acknowledgeMapAccessChanges).toHaveBeenLastCalledWith(pending, []);
  expect(mocks.listAuthorizationAccessChanges).not.toHaveBeenCalled();
  expect(mocks.acknowledgeAuthorizationAccessChange).not.toHaveBeenCalled();
  expect(mocks.suspendOverdueAuthorizations).not.toHaveBeenCalled();
  expect(mocks.listDueAuthorizations).not.toHaveBeenCalled();
  expect(mocks.getFreshAccessTokenForCharacter).not.toHaveBeenCalled();
  expect(mocks.refreshAffiliationsWithOutcome).not.toHaveBeenCalled();
});
