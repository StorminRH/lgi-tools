import { asc, and, eq, exists, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  characterProfileJoin,
  eveAccountsForUser,
  mapLinkedRows,
  parseLinkedAccountId,
  userAccountMatch,
} from './eve-account-shared';
import { EVE_PROVIDER_ID } from '@/lib/eve-provider';
import { account, characters, user } from '@/db/auth-schema';
import type { Character } from './types';
import { isAuthorizationDelayed } from './authorization-policy';
import { characterPortraitUrl } from '@/lib/eve-image';
import { validationFailure, type AppFailure } from '@/lib/failure';
import { reportFailure } from '@/lib/failure-report';
import { unresolvedName } from '@/lib/format/names';

export interface CharacterLoginIdentity {
  characterId: number;
  name: string;
  portraitUrl: string;
}

type CharacterLoginIdentityWrite = {
  name: string;
  portraitUrl: string;
  lastLoginAt: Date;
  updatedAt: Date;
};

export async function upsertCharacterLoginIdentity(
  input: CharacterLoginIdentity,
): Promise<Character> {
  const now = new Date();
  const loginIdentity: CharacterLoginIdentityWrite = {
    name: input.name,
    portraitUrl: input.portraitUrl,
    lastLoginAt: now,
    updatedAt: now,
  };
  const [row] = await db
    .insert(characters)
    .values({
      characterId: input.characterId,
      ...loginIdentity,
    })
    .onConflictDoUpdate({
      target: characters.characterId,
      set: loginIdentity,
    })
    .returning();

  if (row === undefined) {
    throw new Error(`Character login identity upsert returned no row for ${input.characterId}.`);
  }
  return {
    characterId: row.characterId,
    name: row.name,
    portraitUrl: row.portraitUrl,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastLoginAt: row.lastLoginAt,
  };
}

export interface LinkedCharacter {
  characterId: number;
  name: string;
  portraitUrl: string;
  scope: string | null;
  hasRefreshToken: boolean;
  authorizationDelayed?: boolean;
  linkedAt: Date;
  corporationId: number | null;
  allianceId: number | null;
  affiliationRefreshedAt: Date | null;
}

function toLinkedCharacter(
  characterId: number,
  r: {
    accountId: string;
    scope: string | null;
    refreshToken: string | null;
    authorizationFailureFirstAt: Date | null;
    createdAt: Date;
    name: string | null;
    portraitUrl: string | null;
    corporationId: number | null;
    allianceId: number | null;
    affiliationRefreshedAt: Date | null;
  },
): LinkedCharacter {
  return {
    characterId,
    name: r.name ?? unresolvedName('character', r.accountId),
    portraitUrl: r.portraitUrl ?? characterPortraitUrl(characterId, 128),
    scope: r.scope,
    hasRefreshToken: r.refreshToken != null && r.refreshToken.length > 0,
    authorizationDelayed: isAuthorizationDelayed(r.authorizationFailureFirstAt),
    linkedAt: r.createdAt,
    corporationId: r.corporationId ?? null,
    allianceId: r.allianceId ?? null,
    affiliationRefreshedAt: r.affiliationRefreshedAt ?? null,
  };
}

export async function listLinkedCharacters(userId: string): Promise<LinkedCharacter[]> {
  const rows = await db
    .select({
      accountId: account.accountId,
      scope: account.scope,
      refreshToken: account.refreshToken,
      authorizationFailureFirstAt: account.authorizationFailureFirstAt,
      createdAt: account.createdAt,
      name: characters.name,
      portraitUrl: characters.portraitUrl,
      corporationId: characters.corporationId,
      allianceId: characters.allianceId,
      affiliationRefreshedAt: characters.affiliationRefreshedAt,
    })
    .from(account)
    .leftJoin(characters, characterProfileJoin)
    .where(eveAccountsForUser(userId))
    .orderBy(asc(account.createdAt));

  return mapLinkedRows(rows, toLinkedCharacter);
}

/** Every account with at least one linked pilot, in a stable order. */
export async function listUserIdsWithLinkedCharacters(): Promise<string[]> {
  const rows = await db
    .selectDistinct({ userId: account.userId })
    .from(account)
    .where(eq(account.providerId, EVE_PROVIDER_ID))
    .orderBy(asc(account.userId));
  return rows.map((row) => row.userId);
}

export interface ActiveCharacter {
  characterId: number;
  name: string | null;
  portraitUrl: string | null;
}

export async function resolveActiveCharacter(
  userId: string,
  preferredId: number | null,
): Promise<ActiveCharacter | null> {
  const rows = await db
    .select({
      accountId: account.accountId,
      name: characters.name,
      portraitUrl: characters.portraitUrl,
    })
    .from(account)
    .leftJoin(characters, characterProfileJoin)
    .where(eveAccountsForUser(userId))
    .orderBy(asc(account.createdAt));

  const linked = mapLinkedRows(rows, (characterId, r) => ({ characterId, name: r.name, portraitUrl: r.portraitUrl }));

  const [first] = linked;
  if (first === undefined) return null;

  const preferred = preferredId != null ? linked.find((r) => r.characterId === preferredId) : undefined;
  const chosen = preferred ?? first;

  if (preferredId != null && preferred === undefined) {
    scheduleStaleActiveCharacterRepair(userId, chosen.characterId);
  }

  return { characterId: chosen.characterId, name: chosen.name, portraitUrl: chosen.portraitUrl };
}

function scheduleStaleActiveCharacterRepair(userId: string, characterId: number): void {
  void db
    .update(user)
    .set({ activeCharacterId: characterId, updatedAt: new Date() })
    .where(eq(user.id, userId))
    .catch((err) => reportFailure('auth', 'active-character backfill', err));
}

/** The self-service refusal for a character the caller's account does not hold. */
export function notLinkedFailure(): AppFailure {
  return validationFailure('not_linked', 'Character not linked to your account');
}

/** The Better Auth account row id for `characterId` on `userId`, or null when the user does not hold it. */
export async function linkedAccountRowId(userId: string, characterId: number): Promise<string | null> {
  const [row] = await db
    .select({ id: account.id })
    .from(account)
    .where(userAccountMatch(userId, characterId))
    .limit(1);
  return row?.id ?? null;
}

export async function accountBelongsToUser(userId: string, characterId: number): Promise<boolean> {
  return (await linkedAccountRowId(userId, characterId)) !== null;
}

/**
 * Makes `characterId` the user's active character, but only when the user
 * holds it. The ownership check runs inside the UPDATE, so callers need no
 * separate pre-check to race against an unlink. False means no row changed:
 * the character is not linked to this user.
 */
export async function setActiveCharacter(userId: string, characterId: number): Promise<boolean> {
  const owned = db
    .select({ one: sql`1` })
    .from(account)
    .where(userAccountMatch(userId, characterId));
  const [row] = await db
    .update(user)
    .set({ activeCharacterId: characterId, updatedAt: new Date() })
    .where(and(eq(user.id, userId), exists(owned)))
    .returning({ id: user.id });
  return row != null;
}

export async function repointActiveToOldest(userId: string): Promise<number | null> {
  const [row] = await db
    .select({ accountId: account.accountId })
    .from(account)
    .where(eveAccountsForUser(userId))
    .orderBy(asc(account.createdAt))
    .limit(1);

  const next = row ? parseLinkedAccountId(row.accountId) : null;
  await db
    .update(user)
    .set({ activeCharacterId: next, updatedAt: new Date() })
    .where(eq(user.id, userId));
  return next;
}

export async function getStoredActiveCharacterId(userId: string): Promise<number | null> {
  const [row] = await db
    .select({ activeCharacterId: user.activeCharacterId })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  return row?.activeCharacterId ?? null;
}
