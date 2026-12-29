import { betterAuth } from 'better-auth';
import { afterEach, expect, test, vi } from 'vitest';
import { createAuth } from './auth';

afterEach(() => { vi.unstubAllEnvs(); });

test('session reads are never refused, while other auth paths stay limited', async () => {
  vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3000');
  vi.stubEnv('BETTER_AUTH_SECRET', 'rate-limit-test-secret-at-least-32-chars');
  const { options } = createAuth({
    runners: {
      runBeforeUserDelete: async () => {},
      runBeforeCharacterUnlink: async () => [],
      runAfterFailedCharacterUnlink: async () => {},
      runAfterCharacterUnlink: async () => {},
      runAfterCharacterLinkChanged: async () => {},
    },
    proveCharacter: async () => ({ kind: 'none' as const }),
    refreshCharacterAffiliations: async () => {},
  });
  // Better Auth limits only production builds, so turn it on here.
  const auth = betterAuth({ ...options, rateLimit: { ...options.rateLimit, enabled: true, max: 1 } });
  const statuses = async (path: string) => {
    const read = async () => (await auth.handler(new Request('http://localhost:3000/api/auth' + path))).status;
    return [await read(), await read()];
  };
  expect(await statuses('/ok')).toEqual([200, 429]);
  expect(await statuses('/get-session')).toEqual([200, 200]);
});
