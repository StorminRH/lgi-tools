import { expect, test, vi } from 'vitest';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';

const { chain } = await vi.hoisted(async () => {
  const { createFakeQueryChain } = await import('@/db/__tests__/support/fake-query-chain');
  return createFakeQueryChain();
});
vi.mock('@/db', () => ({ db: chain }));

const decryptTokenMock = vi.fn();
vi.mock('./token-crypto', () => ({
  decryptToken: (v: string) => decryptTokenMock(v),
  encryptToken: (v: string) => v,
}));

const revokeEveRefreshTokenMock = vi.fn();
vi.mock('./eve-sso', () => ({
  refreshEveToken: vi.fn(),
  revokeEveRefreshToken: (input: unknown) => revokeEveRefreshTokenMock(input),
}));

import { revokeStoredCharacterToken } from './eve-token-service';

test('revokes the decrypted refresh token at EVE, skips without plaintext, and never throws when the revoke fails', async () => {
  revokeEveRefreshTokenMock.mockResolvedValue({ ok: true });
  decryptTokenMock.mockReturnValue('plain-refresh');
  await revokeStoredCharacterToken('cipher');
  expect(decryptTokenMock).toHaveBeenCalledWith('cipher');
  expect(revokeEveRefreshTokenMock).toHaveBeenCalledExactlyOnceWith({ refreshToken: 'plain-refresh' });

  // No stored token, or one that decrypts to nothing, sends no revoke.
  revokeEveRefreshTokenMock.mockClear();
  decryptTokenMock.mockReset();
  await revokeStoredCharacterToken(null);
  decryptTokenMock.mockReturnValue(null);
  await revokeStoredCharacterToken('cipher');
  expect(decryptTokenMock).toHaveBeenCalledExactlyOnceWith('cipher');
  expect(revokeEveRefreshTokenMock).not.toHaveBeenCalled();

  // Best effort: the purge must complete even when CCP is down.
  const errors = silenceConsolePrefixes('error', ['[eve-token] revoke failed']);
  const down = new Error('CCP down');
  decryptTokenMock.mockReturnValue('plain-refresh');
  revokeEveRefreshTokenMock.mockRejectedValue(down);
  await expect(revokeStoredCharacterToken('cipher')).resolves.toBeUndefined();
  expect(errors).toHaveBeenCalledExactlyOnceWith('[eve-token] revoke failed', down);
  errors.mockRestore();
});
