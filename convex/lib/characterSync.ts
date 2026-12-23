import { v } from 'convex/values';
import { readEnv } from '@/lib/env';
import { MissingConfigError } from '@/lib/failure-reason';
import { eveTokenEndpoint } from '@/platform/auth/api-contract';
import { serviceFetch } from '@/platform/auth/service-client';
import { readAppOrigin } from './deploymentEnv';

export const characterSyncResultFields = {
  characterId: v.number(),
  expiresAt: v.union(v.number(), v.null()),
  error: v.union(v.string(), v.null()),
};

export interface SyncEnv {
  siteUrl: string;
  secret: string;
}

export function requireSyncEnv(): SyncEnv {
  const siteUrl = readAppOrigin();
  const secret = readEnv('CONVEX_SERVICE_SECRET');
  if (siteUrl === undefined || secret === undefined) {
    throw new MissingConfigError('SITE_URL and CONVEX_SERVICE_SECRET must be set on this Convex deployment');
  }
  return { siteUrl, secret };
}

export type TokenVend =
  | { kind: 'token'; accessToken: string; expiresAt: number }
  | { kind: 'skip' }
  | { kind: 'reauth' }
  | { kind: 'unavailable' };

export async function vendCharacterToken(
  env: SyncEnv,
  userId: string,
  characterId: number,
): Promise<TokenVend> {
  const outcome = await serviceFetch(eveTokenEndpoint, {
    baseUrl: env.siteUrl,
    secret: env.secret,
    body: { userId, characterId },
  });
  if (outcome.ok) {
    return {
      kind: 'token',
      accessToken: outcome.data.accessToken,
      expiresAt: outcome.data.expiresAt,
    };
  }
  if (outcome.kind === 'network') throw outcome.cause;
  if (outcome.status === 404) return { kind: 'skip' };
  if (outcome.status === 409) return { kind: 'reauth' };
  return { kind: 'unavailable' };
}

/** When a read is next due: its own expiry while that is ahead, else the read's fallback pace. An answer with no life left never speeds the tracker up. */
export function resolveExpiresAt(expiresAt: number | null, fallbackTtlMs: number, now: number): number {
  return expiresAt !== null && expiresAt > now ? expiresAt : now + fallbackTtlMs;
}
