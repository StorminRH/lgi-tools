import { PRODUCTION_SITE_URL, SITE_URL } from '@/config/site-url';
import { emitUsageEvent } from '@/data/telemetry/usage-events';
import { readEnv } from '@/lib/env';
import { forbiddenFailure, type CheckResult } from '@/lib/failure';
import { isLocalHttpsBackend, LOCAL_HTTPS_ORIGIN } from './local-https';

type OriginSource = 'origin' | 'referer';

function normalizeOrigin(value: string, addHttps = false): string | null {
  try {
    return new URL(addHttps && !value.includes('://') ? `https://${value}` : value).origin;
  } catch {
    return null;
  }
}

function canonicalOrigin(): string {
  if (readEnv('VERCEL_ENV') === 'preview') {
    const deploymentUrl = readEnv('VERCEL_URL');
    const previewOrigin = deploymentUrl
      ? normalizeOrigin(deploymentUrl, true)
      : null;
    if (previewOrigin) return previewOrigin;
  }

  const authOrigin = readEnv('BETTER_AUTH_URL');
  return (authOrigin ? normalizeOrigin(authOrigin) : null)
    ?? normalizeOrigin(SITE_URL)
    ?? PRODUCTION_SITE_URL;
}

export function requireSameOrigin(request: Request): CheckResult {
  const origin = request.headers.get('origin');
  const referer = origin === null ? request.headers.get('referer') : null;
  const rawOrigin = origin ?? referer;
  if (rawOrigin === null) return { ok: true };

  const requestUrl = new URL(request.url);
  const source: OriginSource = origin === null ? 'referer' : 'origin';
  const normalizedOrigin = rawOrigin === 'null'
    ? 'null'
    : normalizeOrigin(rawOrigin);

  const canonical = canonicalOrigin();
  if (normalizedOrigin === requestUrl.origin || normalizedOrigin === canonical) return { ok: true };
  if (normalizedOrigin === LOCAL_HTTPS_ORIGIN && canonical === 'http://localhost:3000'
    && isLocalHttpsBackend(requestUrl)) return { ok: true };

  emitUsageEvent('same-origin', {
    action: 'cross_origin_mutation',
    metadata: {
      route: requestUrl.pathname,
      offendingOrigin: normalizedOrigin ?? 'invalid',
      source,
    },
  });

  return {
    ok: false,
    failure: forbiddenFailure(
      'cross_origin',
      'Cross-origin requests are not allowed',
    ),
  };
}
