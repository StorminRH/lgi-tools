import { EVE_PROVIDER_ID } from '@/lib/eve-provider';
import { TOKEN_CRYPTO_VERSION } from './token-crypto';

/**
 * Reads an EVE access-token payload without verifying it. Sound
 * only for a token this process already verified (the one getUserInfo just
 * checked) or one it stored after verifying (a decrypted account row).
 */
function readClaims(accessToken: string | null | undefined): { owner?: unknown; scp?: unknown } | null {
  const payload = accessToken?.split('.')[1];
  if (!payload) return null;
  try {
    const claims: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return typeof claims === 'object' ? claims : null;
  } catch {
    return null;
  }
}

export function readOwnerHashClaim(accessToken: string | null | undefined): string | null {
  const owner = readClaims(accessToken)?.owner;
  return typeof owner === 'string' && owner.length > 0 ? owner : null;
}

/** EVE replaces the grant. Better Auth otherwise retains it on sign-in and unions it on relink. */
export function withCurrentEveGrant<T extends { providerId?: string; accessToken?: string | null }>(
  acct: T,
): T & { scope?: string } {
  const token = acct.accessToken;
  if (acct.providerId !== EVE_PROVIDER_ID || !token || token.startsWith(`${TOKEN_CRYPTO_VERSION}:`)) return acct;
  const scp = readClaims(token)?.scp;
  const values = Array.isArray(scp) ? scp : [scp];
  const scopes = values.flatMap((value: unknown) => typeof value === 'string' ? value.split(/[,\s]+/) : []);
  return { ...acct, scope: [...new Set(scopes.filter(Boolean))].join(',') };
}

export function withOwnerHashFromToken<
  T extends { providerId?: string; accessToken?: string | null },
>(acct: T): T & { ownerHash?: string | null } {
  if (acct.providerId !== EVE_PROVIDER_ID) return acct;
  const token = acct.accessToken;
  if (!token || token.startsWith(`${TOKEN_CRYPTO_VERSION}:`)) return acct;
  return { ...acct, ownerHash: readOwnerHashClaim(token) };
}
