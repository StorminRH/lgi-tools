import { asc, and, eq, exists, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  accountMatch,
  characterProfileJoin,
  eveAccountsForUser,
  mapLinkedRows,
  userAccountMatch,
} from './eve-account-shared';
import { EVE_PROVIDER_ID } from '@/lib/eve-provider';
import { account, characters, user } from '@/db/auth-schema';
import type { Character } from './types';
import { isAuthorizationDelayed } from './authorization-policy';
import { characterPortraitUrl } from '@/lib/eve-image';
import { validationFailure, type AppFailure } from '@/lib/failure';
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
  // Runs before Better Auth reads the user back, so the new session cookie carries this name and portrait.
  await db
    .update(user)
    .set({ activeCharacterName: row.name, activeCharacterPortrait: row.portraitUrl, updatedAt: now })
    .where(and(
      eq(user.activeCharacterId, row.characterId),
      inArray(user.id, db.select({ userId: account.userId }).from(account).where(accountMatch(row.characterId))),
    ));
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

/** Only the caller's EVE links. Unlink needs the account key and a last-character check, not tokens or profiles. */
export async function listCharacterLinks(userId: string) {
  const rows = await db.select({ accountId: account.accountId, accountRowId: account.id })
    .from(account).where(eveAccountsForUser(userId));
  return mapLinkedRows(rows, (characterId, row) => ({ characterId, accountRowId: row.accountRowId }));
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
  const profile = (column: typeof characters.name | typeof characters.portraitUrl) =>
    db.select({ value: column }).from(characters).where(eq(characters.characterId, characterId));
  const [row] = await db
    .update(user)
    .set({
      activeCharacterId: characterId,
      activeCharacterName: sql`(${profile(characters.name)})`,
      activeCharacterPortrait: sql`(${profile(characters.portraitUrl)})`,
      updatedAt: new Date(),
    })
    .where(and(eq(user.id, userId), exists(owned)))
    .returning({ id: user.id });
  return row != null;
}

/**
 * Settles the user's active character on one they hold: the current choice
 * while it is still linked, else the oldest link, else none. It also brings
 * the stored name and portrait up to date. Sessions read these columns as
 * they stand, so everything that moves a link runs this. Nothing is written
 * when the row is already right, and a choice made meanwhile wins.
 */
export async function settleActiveCharacter(userId: string): Promise<void> {
  await db.execute(sql`
    with settled as (
      select ${user.id} as user_id, ${user.activeCharacterId} as previous_id,
        link.character_id, link.name, link.portrait_url
      from ${user}
      left join lateral (
        select ${account.accountId}::bigint as character_id, ${characters.name}, ${characters.portraitUrl}
        from ${account}
        left join ${characters} on ${characterProfileJoin}
        where ${account.userId} = ${user.id}
          and ${account.providerId} = ${EVE_PROVIDER_ID}
          and ${account.accountId} ~ '^[0-9]{1,15}$'
        order by (${account.accountId} = ${user.activeCharacterId}::text) desc nulls last,
          ${account.createdAt}, ${account.id}
        limit 1
      ) link on true
      where ${user.id} = ${userId}
    )
    update ${user} set
      active_character_id = settled.character_id,
      active_character_name = settled.name,
      active_character_portrait = settled.portrait_url,
      updated_at = now()
    from settled
    where ${user.id} = settled.user_id
      and ${user.activeCharacterId} is not distinct from settled.previous_id
      and (${user.activeCharacterId}, ${user.activeCharacterName}, ${user.activeCharacterPortrait})
        is distinct from (settled.character_id, settled.name, settled.portrait_url)
  `);
}

export async function getStoredActiveCharacterId(userId: string): Promise<number | null> {
  const [row] = await db
    .select({ activeCharacterId: user.activeCharacterId })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  return row?.activeCharacterId ?? null;
}
