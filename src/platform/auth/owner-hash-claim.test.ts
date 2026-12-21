import { describe, expect, it } from 'vitest';
import { readOwnerHashClaim, withCurrentEveGrant, withOwnerHashFromToken } from './owner-hash-claim';

const jwtWith = (payload: unknown): string =>
  `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.sig`;

describe('readOwnerHashClaim', () => {
  it('reads the owner claim from an unverified EVE token payload', () => {
    expect(readOwnerHashClaim(jwtWith({ sub: 'CHARACTER:EVE:1', owner: 'abc123=' }))).toBe('abc123=');
  });

  it('returns null for a missing, empty, non-string or undecodable owner', () => {
    expect(readOwnerHashClaim(jwtWith({ sub: 'CHARACTER:EVE:1' }))).toBeNull();
    expect(readOwnerHashClaim(jwtWith({ owner: '' }))).toBeNull();
    expect(readOwnerHashClaim(jwtWith({ owner: 7 }))).toBeNull();
    expect(readOwnerHashClaim(jwtWith(42))).toBeNull();
    expect(readOwnerHashClaim('not-a-jwt')).toBeNull();
    expect(readOwnerHashClaim('a.%%%.c')).toBeNull();
    expect(readOwnerHashClaim(null)).toBeNull();
    expect(readOwnerHashClaim(undefined)).toBeNull();
  });
});

it('replaces stale scopes only when writing fresh EVE credentials', () => {
  const acct = { providerId: 'eve', scope: 'retired' };
  const accessToken = jwtWith({ scp: 'one two one' });
  expect(withCurrentEveGrant({ ...acct, accessToken }).scope).toBe('one,two');
  expect(withCurrentEveGrant({ ...acct, accessToken: jwtWith({}) }).scope).toBe('');
  expect(withCurrentEveGrant(acct)).toBe(acct);
  expect(withCurrentEveGrant({ ...acct, accessToken: 'v1:iv:tag:ciphertext' }).scope).toBe('retired');
  expect(withCurrentEveGrant({ ...acct, accessToken, providerId: 'other' }).scope).toBe('retired');
});

describe('withOwnerHashFromToken', () => {
  it('stamps ownerHash from a plaintext EVE access token', () => {
    const acct = { providerId: 'eve', accountId: '1', accessToken: jwtWith({ owner: 'own' }) };
    expect(withOwnerHashFromToken(acct)).toEqual({ ...acct, ownerHash: 'own' });
    expect(withOwnerHashFromToken({ ...acct, accessToken: 'garbage' })).toEqual({
      ...acct,
      accessToken: 'garbage',
      ownerHash: null,
    });
  });

  it('leaves non-EVE, tokenless and already-encrypted accounts alone', () => {
    const credential = { providerId: 'credential', accessToken: jwtWith({ owner: 'own' }) };
    expect(withOwnerHashFromToken(credential)).toBe(credential);
    const tokenless = { providerId: 'eve', accessToken: null };
    expect(withOwnerHashFromToken(tokenless)).toBe(tokenless);
    const encrypted = { providerId: 'eve', accessToken: 'v1:iv:tag:ciphertext' };
    expect(withOwnerHashFromToken(encrypted)).toBe(encrypted);
  });
});
