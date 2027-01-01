import { APIError } from 'better-auth/api';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  capabilityOutcomeMock,
  recordedCapabilityOutcomes,
} from '@/lib/__tests__/capability-outcomes';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import { authCookieContextFixture, sessionFixture } from '@/composition/__tests__/session-fixture';
import type { BetterAuthSession } from '@/composition/route-guards';

const SESSION = sessionFixture();

const getSessionMock = vi.fn<() => Promise<BetterAuthSession | null>>();
const unlinkAccountMock = vi.fn();
const listCharacterLinksMock = vi.fn();
const reconcileAfterCharacterRemovalMock = vi.fn();
const emitUsageEventMock = vi.fn();
const enqueueAffectedMapAccessChangesMock = vi.fn();
const projectMapAccessMock = vi.fn();
const teardownMapAccessProjectionMock = vi.fn();
const purgeUserMapAccessProjectionMock = vi.fn();
const revokeUserMapClaimsMock = vi.fn();
const eraseNetWorthHistoryMock = vi.fn();
const emitCostMetricMock = capabilityOutcomeMock();
vi.mock('@/features/net-worth/purge', () => ({
  eraseNetWorthHistoryForCharacter: (...args: unknown[]) => eraseNetWorthHistoryMock(...args),
}));

vi.mock('@/composition/auth', () => ({
  auth: {
    api: {
      getSession: () => getSessionMock(),
      unlinkAccount: (args: unknown) => unlinkAccountMock(args),
    },
    $context: Promise.resolve(authCookieContextFixture()),
  },
}));

vi.mock('@/platform/auth/linked-characters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/auth/linked-characters')>()),
  listCharacterLinks: (u: string) => listCharacterLinksMock(u),
}));

vi.mock('@/platform/auth/account-purge', () => ({
  reconcileAfterCharacterRemoval: (...args: unknown[]) => reconcileAfterCharacterRemovalMock(...args),
}));

vi.mock('@/data/maps/queries', () => ({
  enqueueAffectedMapAccessChanges: (characterId: number) =>
    enqueueAffectedMapAccessChangesMock(characterId),
  getGrantedMapIdsForCharacter: async () => ['map-1'],
}));

vi.mock('@/composition/map-access-projection', () => ({
  projectMapAccess: (mapId: string) => projectMapAccessMock(mapId),
  teardownMapAccessProjection: (mapId: string) => teardownMapAccessProjectionMock(mapId),
  purgeUserMapAccessProjection: (userId: string) => purgeUserMapAccessProjectionMock(userId),
  revokeUserMapClaims: (...args: unknown[]) => revokeUserMapClaimsMock(...args),
}));

vi.mock('@/data/telemetry/usage-events', () => ({
  emitUsageEvent: (scope: string, input: unknown) => emitUsageEventMock(scope, input),
}));

vi.mock('@/data/telemetry/cost-metrics', () => ({
  emitCostMetric: (action: string, metadata: Record<string, unknown>) =>
    emitCostMetricMock(action, metadata),
}));

const teardownLocationTrackingMock = vi.hoisted(() => vi.fn());
vi.mock('@/data/location-tracking/purge', () => ({
  teardownLocationTracking: (...args: unknown[]) => teardownLocationTrackingMock(...args),
}));

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
// The guard reads through getFullSession, which schedules the authorization check after the response.
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: vi.fn(),
  connection: () => Promise.resolve(),
}));

import { postForm, postJson } from '@/lib/__tests__/route-requests';
import { identityProjectionRunners } from '@/composition/map-access-identity';
import { POST } from './route';

const ROUTE = '/api/account/characters/unlink';

const TWO_CHARS = [100, 200].map((characterId) => ({ characterId, accountRowId: `account-row-${characterId}` }));

function locationOf(res: Response): string {
  return res.headers.get('location') ?? '';
}

describe('POST /api/account/characters/unlink', () => {
  beforeEach(() => {
    getSessionMock.mockReset();
    unlinkAccountMock.mockReset();
    listCharacterLinksMock.mockReset();
    reconcileAfterCharacterRemovalMock.mockReset().mockResolvedValue({ accountEmptied: false });
    emitUsageEventMock.mockReset();
    emitCostMetricMock.mockReset();
    enqueueAffectedMapAccessChangesMock.mockReset();
    projectMapAccessMock.mockReset();
    teardownMapAccessProjectionMock.mockReset();
    purgeUserMapAccessProjectionMock.mockReset();
    revokeUserMapClaimsMock.mockReset().mockResolvedValue(undefined);
    eraseNetWorthHistoryMock.mockReset().mockResolvedValue(undefined);
    teardownLocationTrackingMock.mockReset().mockResolvedValue(undefined);
    enqueueAffectedMapAccessChangesMock.mockResolvedValue([]);
    projectMapAccessMock.mockResolvedValue({
      inserted: 0,
      updated: 0,
      deleted: 0,
      unchanged: 0,
      outcome: 'applied',
    });
  });

  it('refuses anonymous callers, the last character, and a character not linked to the caller', async () => {
    getSessionMock.mockResolvedValue(null);
    expect((await POST(postForm(ROUTE, { characterId: '200' }))).status).toBe(401);

    getSessionMock.mockResolvedValue(SESSION);
    listCharacterLinksMock.mockResolvedValue([{ characterId: 100 }]);
    const last = await POST(postForm(ROUTE, { characterId: '100' }));
    expect(last.status).toBe(303);
    expect(locationOf(last)).toContain('error=last_character');

    listCharacterLinksMock.mockResolvedValue(TWO_CHARS);
    const notLinked = await POST(postForm(ROUTE, { characterId: '999' }));
    expect(locationOf(notLinked)).toContain('error=not_linked');
    expect(unlinkAccountMock).not.toHaveBeenCalled();
    expect(recordedCapabilityOutcomes(emitCostMetricMock)).toEqual([
      { outcome: 'unauthenticated', code: 'unauthenticated' },
      { outcome: 'validation', code: 'last_character' },
      { outcome: 'validation', code: 'not_linked' },
    ]);
  });

  it('unlinks the character and runs its identity, map and location cleanup', async () => {
    getSessionMock.mockResolvedValue(SESSION);
    listCharacterLinksMock.mockResolvedValue(TWO_CHARS);
    unlinkAccountMock.mockResolvedValue({ status: true });

    const res = await POST(postForm(ROUTE, { characterId: '100' }));
    expect(res.status).toBe(303);
    expect(eraseNetWorthHistoryMock).toHaveBeenCalledWith('eve-user-1', 100);
    expect(locationOf(res)).toBe('http://localhost:3000/settings/characters');
    expect(res.headers.getSetCookie()).toContain('better-auth.session_data=; Max-Age=0; Path=/');
    expect(unlinkAccountMock).toHaveBeenCalledWith({
      body: { accountId: 'account-row-100' },
      headers: expect.any(Headers),
    });
    expect(revokeUserMapClaimsMock).toHaveBeenCalledWith('eve-user-1', []);
    expect(enqueueAffectedMapAccessChangesMock).toHaveBeenCalledWith(100);
    expect(reconcileAfterCharacterRemovalMock).toHaveBeenCalledExactlyOnceWith(
      'eve-user-1',
      100,
      identityProjectionRunners,
    );
    expect(teardownLocationTrackingMock).toHaveBeenCalledWith('eve-user-1', 100);
    expect(emitUsageEventMock).toHaveBeenCalledExactlyOnceWith('account/characters/unlink', {
      action: 'character_unlink',
      characterId: SESSION.characterId,
      metadata: { userId: 'eve-user-1', unlinkedCharacterId: 100 },
    });
    expect(recordedCapabilityOutcomes(emitCostMetricMock)).toEqual([{ outcome: 'succeeded', code: 'ok' }]);
  });

  it('keeps a concurrent removal idempotent without repeating the usage event', async () => {
    getSessionMock.mockResolvedValue(SESSION);
    listCharacterLinksMock.mockResolvedValue(TWO_CHARS);
    unlinkAccountMock.mockRejectedValue(new APIError('BAD_REQUEST', { code: 'ACCOUNT_NOT_FOUND' }));
    const res = await POST(postForm(ROUTE, { characterId: '100' }));
    expect(res.status).toBe(303);
    expect(locationOf(res)).toBe('http://localhost:3000/settings/characters');
    expect(emitUsageEventMock).not.toHaveBeenCalled();
  });

  it('retains the last-pilot guard and returns JSON without a redirect for enhanced forms', async () => {
    getSessionMock.mockResolvedValue(SESSION);
    listCharacterLinksMock.mockResolvedValueOnce(TWO_CHARS.slice(0, 1)).mockResolvedValueOnce(TWO_CHARS);
    const last = await POST(postJson(ROUTE, { characterId: 100 }));
    expect(last.status).toBe(400);
    expect(await last.json()).toMatchObject({ code: 'last_character' });
    unlinkAccountMock.mockResolvedValue({ status: true });
    const success = await POST(postJson(ROUTE, { characterId: 100 }));
    expect(await success.json()).toEqual({ ok: true });
    expect(success.headers.getSetCookie()).toContain('better-auth.session_data=; Max-Age=0; Path=/');
  });

  it('maps an unlinkAccount failure to a clean error redirect (not a 500)', async () => {
    getSessionMock.mockResolvedValue(SESSION);
    listCharacterLinksMock.mockResolvedValue(TWO_CHARS);
    unlinkAccountMock.mockRejectedValue(new Error('boom'));
    const errorSpy = silenceConsolePrefixes('error', ['[account/unlink] unlinkAccount failed']);
    const res = await POST(postForm(ROUTE, { characterId: '200' }));
    expect(res.status).toBe(303);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(locationOf(res)).toContain('error=unlink_failed');
    expect(recordedCapabilityOutcomes(emitCostMetricMock)).toEqual([{ outcome: 'unexpected', code: 'unlink_failed' }]);
    expect(errorSpy).toHaveBeenCalledWith('[account/unlink] unlinkAccount failed', expect.any(Error));
    expect(reconcileAfterCharacterRemovalMock).not.toHaveBeenCalled();
    expect(enqueueAffectedMapAccessChangesMock.mock.calls).toEqual([[200], [200]]);
    errorSpy.mockRestore();
  });

  it('expires the cached identity while reporting cleanup failure after a committed unlink', async () => {
    getSessionMock.mockResolvedValue(SESSION);
    listCharacterLinksMock.mockResolvedValue(TWO_CHARS);
    unlinkAccountMock.mockResolvedValue({ status: true });
    const failure = new Error('history deletion failed');
    eraseNetWorthHistoryMock.mockRejectedValueOnce(failure);
    const errorSpy = silenceConsolePrefixes('error', ['[account/unlink] cleanup failed']);

    const res = await POST(postForm(ROUTE, { characterId: '100' }));
    expect(res.status).toBe(500);
    expect(res.headers.getSetCookie()).toContain('better-auth.session_data=; Max-Age=0; Path=/');
    expect(reconcileAfterCharacterRemovalMock).toHaveBeenCalledOnce();
    expect(errorSpy).toHaveBeenCalledWith('[account/unlink] cleanup failed', failure);
    expect(recordedCapabilityOutcomes(emitCostMetricMock)).toEqual([
      { outcome: 'unexpected', code: 'unlink_cleanup_failed' },
    ]);
    errorSpy.mockRestore();
  });

  it('keeps the character linked when queuing the affected maps or Convex revocation fails', async () => {
    getSessionMock.mockResolvedValue(SESSION);
    listCharacterLinksMock.mockResolvedValue(TWO_CHARS);
    unlinkAccountMock.mockResolvedValue({ status: true });
    const errorSpy = silenceConsolePrefixes('error', [
      '[account/unlink] map access revocation failed',
    ]);

    enqueueAffectedMapAccessChangesMock.mockRejectedValueOnce(new Error('neon enqueue failed'));
    const queueFailed = await POST(postForm(ROUTE, { characterId: '100' }));
    expect(queueFailed.status).toBe(303);
    expect(locationOf(queueFailed)).toContain('error=unlink_failed');
    expect(errorSpy).toHaveBeenLastCalledWith('[account/unlink] map access revocation failed', expect.any(Error));

    enqueueAffectedMapAccessChangesMock.mockReset().mockResolvedValueOnce([{ mapId: 'map-1', version: 'v1' }]);
    enqueueAffectedMapAccessChangesMock.mockResolvedValue([]);
    revokeUserMapClaimsMock.mockReset().mockRejectedValue(new Error('Convex unavailable'));
    emitCostMetricMock.mockReset();
    errorSpy.mockClear();
    const revokeFailed = await POST(postForm(ROUTE, { characterId: '100' }));
    expect(locationOf(revokeFailed)).toContain('error=unlink_failed');
    expect(recordedCapabilityOutcomes(emitCostMetricMock)).toEqual([{ outcome: 'unexpected', code: 'unlink_failed' }]);
    expect(revokeUserMapClaimsMock).toHaveBeenCalledWith('eve-user-1', ['map-1']);
    expect(errorSpy).toHaveBeenCalledWith('[account/unlink] map access revocation failed', expect.any(Error));

    expect(unlinkAccountMock).not.toHaveBeenCalled();
    expect(reconcileAfterCharacterRemovalMock).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
