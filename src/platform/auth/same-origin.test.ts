import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const { emitUsageEventMock } = vi.hoisted(() => ({
  emitUsageEventMock: vi.fn(),
}));

vi.mock('@/data/telemetry/usage-events', () => ({
  emitUsageEvent: emitUsageEventMock,
}));

import { requireSameOrigin } from './same-origin';

function mutationRequest(
  headers: Record<string, string> = {},
  url = 'https://lgi.tools/api/preferences?token=secret',
): Request {
  return new Request(url, { method: 'POST', headers });
}

beforeEach(() => {
  emitUsageEventMock.mockReset();
  vi.stubEnv('VERCEL_ENV', undefined);
  vi.stubEnv('VERCEL_URL', undefined);
  vi.stubEnv('BETTER_AUTH_URL', 'https://lgi.tools');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

test('accepts same-origin, missing provenance, preview, local, and production auth origins', () => {
  expect(
    requireSameOrigin(
      mutationRequest({
        origin: 'https://lgi.tools',
        referer: 'https://foreign.example/private?credential=secret',
      }),
    ),
  ).toEqual({ ok: true });
  expect(requireSameOrigin(mutationRequest())).toEqual({ ok: true });

  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('VERCEL_URL', 'lgi-tools-git-security.example.vercel.app');
  expect(
    requireSameOrigin(
      mutationRequest({ origin: 'https://lgi-tools-git-security.example.vercel.app' }),
    ),
  ).toEqual({ ok: true });
  expect(
    requireSameOrigin(
      mutationRequest(
        { origin: 'https://security-preview.lgi.tools' },
        'https://security-preview.lgi.tools/api/preferences',
      ),
    ),
  ).toEqual({ ok: true });

  vi.stubEnv('VERCEL_ENV', undefined);
  vi.stubEnv('VERCEL_URL', undefined);
  vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3000');
  expect(
    requireSameOrigin(
      mutationRequest({ origin: 'http://localhost:3000' }, 'http://localhost:3000/api/preferences'),
    ),
  ).toEqual({ ok: true });

  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('VERCEL_URL', 'other.example.vercel.app');
  vi.stubEnv('BETTER_AUTH_URL', 'https://lgi.tools');
  expect(requireSameOrigin(mutationRequest({ origin: 'https://lgi.tools' }))).toEqual({ ok: true });

  vi.stubEnv('BETTER_AUTH_URL', undefined);
  expect(requireSameOrigin(mutationRequest({ origin: 'https://lgi.tools' }))).toEqual({ ok: true });
  expect(emitUsageEventMock).not.toHaveBeenCalled();
});

test('rejects foreign Origin/Referer, null, and malformed headers and records each refusal', () => {
  expect(
    requireSameOrigin(mutationRequest({ referer: 'https://foreign.example/private?credential=secret' })),
  ).toEqual({
    ok: false,
    failure: {
      category: 'forbidden',
      code: 'cross_origin',
      detail: 'Cross-origin requests are not allowed',
    },
  });
  expect(emitUsageEventMock).toHaveBeenCalledWith('same-origin', {
    action: 'cross_origin_mutation',
    metadata: {
      route: '/api/preferences',
      offendingOrigin: 'https://foreign.example',
      source: 'referer',
    },
  });

  emitUsageEventMock.mockClear();
  expect(
    requireSameOrigin(mutationRequest({ origin: 'null', authorization: 'Bearer secret' })),
  ).toMatchObject({
    ok: false,
    failure: { category: 'forbidden', code: 'cross_origin' },
  });
  expect(emitUsageEventMock).toHaveBeenCalledWith('same-origin', {
    action: 'cross_origin_mutation',
    metadata: {
      route: '/api/preferences',
      offendingOrigin: 'null',
      source: 'origin',
    },
  });

  emitUsageEventMock.mockClear();
  expect(requireSameOrigin(mutationRequest({ origin: 'not a URL with secret=abc' }))).toMatchObject({
    ok: false,
    failure: { category: 'forbidden', code: 'cross_origin' },
  });
  expect(emitUsageEventMock).toHaveBeenCalledWith('same-origin', {
    action: 'cross_origin_mutation',
    metadata: {
      route: '/api/preferences',
      offendingOrigin: 'invalid',
      source: 'origin',
    },
  });
});

test('falls back to the production origin when the auth and site URLs are unusable', async () => {
  vi.stubEnv('BETTER_AUTH_URL', undefined);
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'not a URL');
  vi.resetModules();
  const { requireSameOrigin: requireSameOriginWithBadSiteUrl } = await import('./same-origin');
  const internalUrl = 'http://internal.example/api/preferences';

  expect(
    requireSameOriginWithBadSiteUrl(mutationRequest({ origin: 'https://lgi.tools' }, internalUrl)),
  ).toEqual({ ok: true });
  expect(
    requireSameOriginWithBadSiteUrl(mutationRequest({ origin: 'https://foreign.example' }, internalUrl)),
  ).toMatchObject({
    ok: false,
    failure: { category: 'forbidden', code: 'cross_origin' },
  });
});

test('allows the HTTPS listener only for the local development backend and HTTP callback', () => {
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3000');
  const backend = 'https://localhost:3000/api/preferences';
  const listener = { origin: 'https://localhost:3443' };
  expect(requireSameOrigin(mutationRequest(listener, backend))).toEqual({ ok: true });
  expect(requireSameOrigin(mutationRequest({ origin: 'https://foreign.example' }, backend)).ok).toBe(false);
  expect(requireSameOrigin(mutationRequest(listener)).ok).toBe(false);
  vi.stubEnv('BETTER_AUTH_URL', 'https://lgi.tools');
  expect(requireSameOrigin(mutationRequest(listener, backend)).ok).toBe(false);
  vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3000');
  vi.stubEnv('NODE_ENV', 'production');
  expect(requireSameOrigin(mutationRequest(listener, backend)).ok).toBe(false);
});
