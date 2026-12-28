import { normalizeCharacterRole } from './admin-policy';
import type { CharacterRole } from './types';

/**
 * The session the app reads, from the cached user row alone: no lookup, so a
 * request inside the cookie cache's window costs no query.
 */
export function deriveSessionIdentity<
  U extends {
    role?: unknown;
    name: string;
    image?: string | null;
    activeCharacterId?: number | null;
    activeCharacterName?: string | null;
    activeCharacterPortrait?: string | null;
  },
  S,
>(params: {
  user: U;
  session: S;
  isAdmin: (characterId: number | null, role: CharacterRole) => boolean;
}) {
  const { user, session, isAdmin } = params;
  const role = normalizeCharacterRole(user.role);
  const characterId = user.activeCharacterId ?? null;
  return {
    user,
    session,
    characterId,
    name: user.activeCharacterName ?? user.name,
    portraitUrl: user.activeCharacterPortrait ?? user.image ?? '',
    role,
    isAdmin: isAdmin(characterId, role),
  };
}
