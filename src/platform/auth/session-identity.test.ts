import { expect, test, vi } from 'vitest';
import { deriveSessionIdentity } from './session-identity';

const baseUser = { id: 'u1', role: 'USER', name: 'User Name', image: 'user-image.png' };
const baseSession = { id: 's1' };
const notAdmin = () => false;

function derive(user: Parameters<typeof deriveSessionIdentity>[0]['user'], isAdmin: () => boolean = notAdmin) {
  return deriveSessionIdentity({ user, session: baseSession, isAdmin });
}

test('derives identity from the stored active character and falls back to the user row', () => {
  expect(derive({
    ...baseUser, activeCharacterId: 42, activeCharacterName: 'Pilot', activeCharacterPortrait: 'pilot.png',
  })).toMatchObject({ characterId: 42, name: 'Pilot', portraitUrl: 'pilot.png' });

  expect(derive(baseUser)).toMatchObject({ characterId: null, name: 'User Name', portraitUrl: 'user-image.png' });

  // A linked character whose profile was never stored still has its id.
  expect(derive({
    ...baseUser, activeCharacterId: 7, activeCharacterName: null, activeCharacterPortrait: null,
  })).toMatchObject({ characterId: 7, name: 'User Name', portraitUrl: 'user-image.png' });

  expect(derive({ ...baseUser, image: null }).portraitUrl).toBe('');
});

test('defaults a missing role to USER and feeds characterId + role to the injected isAdmin', () => {
  expect(derive({ name: 'No Role', image: null }).role).toBe('USER');

  const isAdmin = vi.fn(() => true);
  expect(derive({ ...baseUser, role: 'ADMIN', activeCharacterId: 99 }, isAdmin).isAdmin).toBe(true);
  expect(isAdmin).toHaveBeenCalledWith(99, 'ADMIN');
});
