import { beforeEach, expect, test, vi } from 'vitest';
import { authCookieContextFixture, sessionFixture } from '@/composition/__tests__/session-fixture';
import type { BetterAuthSession } from '@/composition/route-guards';
import { rateLimitedFailure } from '@/lib/failure';
import { problemBodySchema } from '@/lib/problem';

const SESSION = sessionFixture();

const getSessionMock = vi.fn<() => Promise<BetterAuthSession | null>>();
const nukeAccountMock = vi.fn();
const emitUsageEventMock = vi.fn();
const checkRateLimitMock = vi.fn();

vi.mock('@/composition/auth', () => ({
  auth: {
    api: { getSession: () => getSessionMock() },
    $context: Promise.resolve(authCookieContextFixture()),
  },
}));

vi.mock('@/composition/account-lifecycle/account-purge', () => ({
  nukeAccount: (u: string) => nukeAccountMock(u),
}));

vi.mock('@/data/telemetry/usage-events', () => ({
  emitUsageEvent: (scope: string, input: unknown) => emitUsageEventMock(scope, input),
}));
// Capability outcomes also reach emitUsageEvent, through cost-metrics; keep them out of the events under test.
vi.mock('@/data/telemetry/cost-metrics', () => ({ emitCostMetric: vi.fn() }));

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: (request: Request, options: unknown) =>
    checkRateLimitMock(request, options),
}));

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
// The guard reads through getFullSession, which schedules the authorization check after the response.
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: vi.fn(),
  connection: () => Promise.resolve(),
}));

import { postEmpty } from '@/lib/__tests__/route-requests';
import { POST } from './route';

const ROUTE = '/api/account/delete';

beforeEach(() => {
  getSessionMock.mockReset();
  nukeAccountMock.mockReset();
  nukeAccountMock.mockResolvedValue(undefined);
  emitUsageEventMock.mockReset();
  checkRateLimitMock.mockReset();
  checkRateLimitMock.mockResolvedValue({ ok: true });
});

test('refuses anonymous callers and nukes the signed-in account with an identity-free counter', async () => {
  getSessionMock.mockResolvedValue(null);
  const unauthenticated = await POST(postEmpty(ROUTE));
  expect(unauthenticated.status).toBe(401);
  expect(nukeAccountMock).not.toHaveBeenCalled();

  getSessionMock.mockResolvedValue(SESSION);
  const res = await POST(postEmpty(ROUTE));
  expect(res.status).toBe(200);
  expect(res.headers.getSetCookie()).toContain('better-auth.session_data=; Max-Age=0; Path=/');
  expect(await res.json()).toEqual({ ok: true });
  expect(nukeAccountMock).toHaveBeenCalledWith('eve-user-1');
  expect(emitUsageEventMock).toHaveBeenCalledExactlyOnceWith('account/delete', {
    action: 'account_purge',
    metadata: { scope: 'account' },
  });
});

test('throttles before reading the session', async () => {
  getSessionMock.mockResolvedValue(SESSION);
  checkRateLimitMock.mockResolvedValueOnce({ ok: false, failure: rateLimitedFailure(11) });
  const throttled = await POST(postEmpty(ROUTE));
  expect(throttled.status).toBe(429);
  expect(throttled.headers.get('Retry-After')).toBe('11');
  expect(problemBodySchema.parse(await throttled.json())).toMatchObject({ code: 'rate_limited' });
  expect(checkRateLimitMock).toHaveBeenCalledWith(expect.any(Request), {
    name: 'account-delete',
    perMinute: 5,
  });
  expect(getSessionMock).not.toHaveBeenCalled();
  expect(nukeAccountMock).not.toHaveBeenCalled();
});
