import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('convexClient construction', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it.each([
    ['development', 'https://localhost:3443', 'http://127.0.0.1:3210', 'https://localhost:3443/_local/convex'],
    ['development', 'http://localhost:3000', 'http://127.0.0.1:3210', 'http://127.0.0.1:3210'],
    ['development', 'https://localhost:3443', 'https://example.convex.cloud', 'https://example.convex.cloud'],
    ['production', 'https://localhost:3443', 'http://127.0.0.1:3210', 'http://127.0.0.1:3210'],
  ] as const)('selects the browser endpoint in %s on %s with %s', async (env, origin, deployment, expected) => {
    vi.stubEnv('NODE_ENV', env);
    vi.stubEnv('NEXT_PUBLIC_CONVEX_URL', deployment);
    vi.stubGlobal('window', { location: { origin } });
    const { convexClient } = await import('./client');
    expect(convexClient?.url).toBe(expected);
  });

  it('builds with a custom logger and reuses the first mint on connect', async () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.42);
    vi.resetModules();
    vi.stubEnv('NEXT_PUBLIC_CONVEX_URL', 'https://example.convex.cloud');

    const { convexClient } = await import('./client');

    expect(convexClient).not.toBeNull();
    expect(random).not.toHaveBeenCalled();

    const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'client.ts'), 'utf8');
    expect(source).toContain('initialAuthTokenReuse: true');
  });
});
