import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { directClient, getDeletionClient } from '@/db';
import {
  countSessionsWaitingOn,
  createDbTestHarness,
  seedAccount,
  seedEveAccount as insertEveAccount,
  seedCharacter,
  seedUser as insertUser,
} from '@/db/__tests__/support/db-test-harness';
import { getStoredActiveCharacterId } from './linked-characters';

import {
  CHARACTER_SEARCH_LIMIT,
  deleteLinkedCharacter,
  getAccountTotals,
  getActiveSessionCount,
  getUserById,
  getUserOwningCharacter,
  listAdminUsers,
  reassignCharacter,
  revokeUserSessions,
  searchUsersByLinkedCharacterName,
  setUserRole,
} from './admin-users';
import { pendingDeletions } from './deletion-schema';
import { PendingDeletionError } from './deletion-jobs';
import { unlinkCharacter } from './character-unlink';
import { syntheticEmail } from './synthetic-email';
import { account, session, user } from '@/db/auth-schema';

const runners = {
  runBeforeUserDelete: vi.fn().mockResolvedValue(undefined),
  runBeforeCharacterUnlink: vi.fn().mockResolvedValue([]),
  runAfterFailedCharacterUnlink: vi.fn().mockResolvedValue(undefined),
  runAfterCharacterUnlink: vi.fn().mockResolvedValue(undefined),
  runAfterCharacterLinkChanged: vi.fn().mockResolvedValue(undefined),
};

const harness = await createDbTestHarness({
  schema: 'test_auth_admin_users',
  tables: ['user', 'account', 'session', 'characters', 'pending_deletions'],
  foreignKeys: [
    {
      table: 'account',
      column: 'user_id',
      refTable: 'user',
      refColumn: 'id',
      onDelete: 'cascade',
    },
    {
      table: 'session',
      column: 'user_id',
      refTable: 'user',
      refColumn: 'id',
      onDelete: 'cascade',
    },
  ],
  steerDbProxy: true,
  resetBetweenTests: 'delete',
});

const SOURCE_ID = 'source-user';
const TARGET_ID = 'target-user';
const MOVED_CHAR = 90000021;
const SURVIVOR_CHAR = 90000022;

const sourceIdentity = async () => (await harness.db
  .select({ email: user.email, activeCharacterId: user.activeCharacterId })
  .from(user)
  .where(eq(user.id, SOURCE_ID)))[0];

describe.skipIf(!harness.reachable)('admin-user queries (real Postgres)', () => {
  beforeEach(async () => {
    runners.runAfterFailedCharacterUnlink.mockReset().mockResolvedValue(undefined);
    runners.runBeforeUserDelete.mockReset().mockResolvedValue(undefined);
    runners.runAfterCharacterLinkChanged.mockReset().mockResolvedValue(undefined);
    await seedUser(SOURCE_ID, { name: 'Source Pilot' });
    await seedUser(TARGET_ID, { name: 'Target Pilot' });
  });

  it('steers direct identity and deletion transactions into the disposable schema', async () => {
    for (const client of [directClient, getDeletionClient()]) {
      const [row] = await client.unsafe('select current_schema() as schema');
      expect(row?.schema).toBe('test_auth_admin_users');
    }
  });

  async function seedUser(
    id: string,
    overrides: Partial<typeof user.$inferInsert> = {},
  ) {
    await insertUser(harness.db, id, {
      name: `Pilot ${id}`,
      email: `${id}@eve.invalid`,
      ...overrides,
    });
  }

  async function seedEveAccount(
    id: string,
    characterId: number,
    userId: string,
    createdAt?: Date,
  ) {
    await insertEveAccount(harness.db, { id, characterId, userId }, { createdAt });
  }

  async function seedSession(
    id: string,
    userId: string,
    expiresAt: Date,
  ) {
    await harness.db.insert(session).values({
      id,
      userId,
      token: `token-${id}`,
      expiresAt,
    });
  }

  it('selects one deterministic oldest EVE account and preserves zero-account admin rows', async () => {
    const tiedAt = new Date('2026-07-01T00:00:00Z');
    await harness.db.update(user).set({ role: 'ADMIN', name: 'Alpha Admin' }).where(eq(user.id, SOURCE_ID));
    await harness.db.update(user).set({ role: 'ADMIN', name: 'Beta Admin' }).where(eq(user.id, TARGET_ID));
    await seedEveAccount('account-b', SURVIVOR_CHAR, SOURCE_ID, tiedAt);
    await seedEveAccount('account-a', MOVED_CHAR, SOURCE_ID, tiedAt);

    const rows = await listAdminUsers();

    expect(rows).toEqual([
      {
        userId: SOURCE_ID,
        characterId: MOVED_CHAR,
        name: `Character ${MOVED_CHAR}`,
        portraitUrl: '',
        role: 'ADMIN',
      },
      {
        userId: TARGET_ID,
        characterId: null,
        name: 'Beta Admin',
        portraitUrl: '',
        role: 'ADMIN',
      },
    ]);
    await expect(getUserById(SOURCE_ID)).resolves.toMatchObject({ characterId: MOVED_CHAR });
    await expect(getUserOwningCharacter(SURVIVOR_CHAR)).resolves.toEqual(rows[0]);
  });

  it('finds the owner of any linked character in one read, shown as the two-step lookup showed it', async () => {
    const THIRD_ID = 'third-user';
    const ALT_CHAR = 90000023;
    const OTHER_CHAR = 90000024;
    const UNLINKED_CHAR = 90000025;
    await seedUser(THIRD_ID, { name: 'Third Pilot', image: 'third-image' });
    await seedEveAccount('source-main', MOVED_CHAR, SOURCE_ID, new Date('2026-07-01'));
    await seedEveAccount('source-alt', ALT_CHAR, SOURCE_ID, new Date('2026-07-03'));
    await seedEveAccount('target-main', SURVIVOR_CHAR, TARGET_ID, new Date('2026-07-02'));
    await seedEveAccount('target-alt', OTHER_CHAR, TARGET_ID, new Date('2026-06-01'));
    await seedCharacter(harness.db, MOVED_CHAR, { name: 'Source Main', portraitUrl: 'source-portrait' });
    await seedCharacter(harness.db, OTHER_CHAR, { name: 'Target Oldest', portraitUrl: 'target-portrait' });
    // Same account id under another provider must not resolve to its holder.
    await seedAccount(harness.db, {
      id: 'third-discord', accountId: String(UNLINKED_CHAR), providerId: 'discord', userId: THIRD_ID,
    });

    await expect(getUserOwningCharacter(MOVED_CHAR)).resolves.toMatchObject({ userId: SOURCE_ID, characterId: MOVED_CHAR });
    await expect(getUserOwningCharacter(ALT_CHAR)).resolves.toEqual({
      userId: SOURCE_ID, characterId: MOVED_CHAR, name: 'Source Main', portraitUrl: 'source-portrait', role: 'USER',
    });
    await expect(getUserOwningCharacter(SURVIVOR_CHAR)).resolves.toMatchObject({
      userId: TARGET_ID, characterId: OTHER_CHAR, name: 'Target Oldest',
    });
    await expect(getUserOwningCharacter(OTHER_CHAR)).resolves.toMatchObject({ userId: TARGET_ID, characterId: OTHER_CHAR });
    await expect(getUserOwningCharacter(UNLINKED_CHAR)).resolves.toBeNull();
  });

  it('keeps displayed identity coherent and finds an account through any linked character', async () => {
    await seedEveAccount('primary', MOVED_CHAR, SOURCE_ID, new Date('2026-07-01'));
    await seedEveAccount('alt', SURVIVOR_CHAR, SOURCE_ID, new Date('2026-07-02'));
    await seedCharacter(harness.db, MOVED_CHAR, { name: 'Primary Pilot', portraitUrl: 'primary-portrait' });
    await seedCharacter(harness.db, SURVIVOR_CHAR, { name: 'Hidden Alt', portraitUrl: 'alt-portrait' });
    await harness.db.update(user).set({ role: 'ADMIN', name: 'Unrelated account label' }).where(eq(user.id, SOURCE_ID));

    const canonical = await getUserById(SOURCE_ID);
    expect(canonical).toMatchObject({ characterId: MOVED_CHAR, name: 'Primary Pilot', portraitUrl: 'primary-portrait' });
    expect(await listAdminUsers()).toEqual([canonical]);
    expect(await searchUsersByLinkedCharacterName('hidden alt')).toEqual([canonical]);
    expect(await searchUsersByLinkedCharacterName('pilot')).toHaveLength(2);
  });

  it('returns one row past the search cap without a false truncation signal at the exact cap', async () => {
    const makeSearchUsers = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        id: `search-${index}`,
        name: `Search Pilot ${String(index).padStart(2, '0')}`,
        email: `search-${index}@eve.invalid`,
      }));

    await harness.db.insert(user).values(makeSearchUsers(CHARACTER_SEARCH_LIMIT + 2));
    await expect(searchUsersByLinkedCharacterName(' search pilot ')).resolves.toHaveLength(
      CHARACTER_SEARCH_LIMIT + 1,
    );

    await harness.db.delete(user).where(eq(user.role, 'USER'));
    await harness.db.insert(user).values(makeSearchUsers(CHARACTER_SEARCH_LIMIT));
    await expect(searchUsersByLinkedCharacterName('search pilot')).resolves.toHaveLength(
      CHARACTER_SEARCH_LIMIT,
    );
  });

  it('refreshes role reads, returns null for unknown users, and reports unlink misses', async () => {
    await seedEveAccount('source-account', MOVED_CHAR, SOURCE_ID);

    await expect(setUserRole(SOURCE_ID, 'ADMIN')).resolves.toMatchObject({
      userId: SOURCE_ID,
      role: 'ADMIN',
    });
    await expect(setUserRole('missing-user', 'ADMIN')).resolves.toBeNull();
    await expect(deleteLinkedCharacter(SOURCE_ID, MOVED_CHAR, runners)).resolves.toBe(true);
    expect(runners.runBeforeCharacterUnlink).toHaveBeenCalledWith({
      userId: SOURCE_ID, characterId: MOVED_CHAR,
    });
    expect(runners.runAfterCharacterLinkChanged).toHaveBeenCalledWith({
      userId: SOURCE_ID,
      characterId: MOVED_CHAR,
    });
    // The route refuses the last character; reaching here past it (a race) empties the user, as reassign does.
    expect(runners.runBeforeUserDelete).toHaveBeenCalledWith(SOURCE_ID);
    await expect(getUserById(SOURCE_ID)).resolves.toBeNull();
    await expect(deleteLinkedCharacter(SOURCE_ID, MOVED_CHAR, runners)).resolves.toBe(false);
  });

  it('repairs the active character after operator unlink even if history erasure fails', async () => {
    await harness.db.update(user).set({ activeCharacterId: MOVED_CHAR }).where(eq(user.id, SOURCE_ID));
    await seedEveAccount('moved', MOVED_CHAR, SOURCE_ID);
    await seedEveAccount('survivor', SURVIVOR_CHAR, SOURCE_ID);
    const failure = new Error('history deletion failed');
    runners.runAfterCharacterUnlink.mockRejectedValueOnce(failure);
    await expect(deleteLinkedCharacter(SOURCE_ID, MOVED_CHAR, runners)).rejects.toBe(failure);
    expect(await getStoredActiveCharacterId(SOURCE_ID)).toBe(SURVIVOR_CHAR);
    expect(await getUserOwningCharacter(MOVED_CHAR)).toBeNull();
    expect(runners.runAfterCharacterLinkChanged).toHaveBeenCalledWith({ userId: SOURCE_ID, characterId: MOVED_CHAR });
  });

  it('moves a synthetic email off the unlinked character on the admin path and a direct removal', async () => {
    const NEWEST_CHAR = 90000023;
    await harness.db.update(user)
      .set({ email: syntheticEmail(MOVED_CHAR), activeCharacterId: MOVED_CHAR })
      .where(eq(user.id, SOURCE_ID));
    await seedEveAccount('newest', NEWEST_CHAR, SOURCE_ID, new Date('2026-07-03T00:00:00Z'));
    await seedEveAccount('moved', MOVED_CHAR, SOURCE_ID, new Date('2026-07-01T00:00:00Z'));
    await seedEveAccount('survivor', SURVIVOR_CHAR, SOURCE_ID, new Date('2026-07-02T00:00:00Z'));

    await expect(deleteLinkedCharacter(SOURCE_ID, MOVED_CHAR, runners)).resolves.toBe(true);
    // Left as it was, the email would let a later sign-in as MOVED_CHAR link it back here.
    expect(await sourceIdentity()).toEqual({
      email: syntheticEmail(SURVIVOR_CHAR), activeCharacterId: SURVIVOR_CHAR,
    });

    // Self-service unlink removes through Better Auth, outside the admin lock.
    const outcome = await unlinkCharacter({
      userId: SOURCE_ID,
      characterId: SURVIVOR_CHAR,
      runners,
      remove: async () => (await harness.db
        .delete(account)
        .where(eq(account.id, 'survivor'))
        .returning({ id: account.id })).length > 0,
    });
    expect(outcome).toEqual({ removed: true, accountEmptied: false });
    expect(await sourceIdentity()).toEqual({
      email: syntheticEmail(NEWEST_CHAR), activeCharacterId: NEWEST_CHAR,
    });
    expect(runners.runBeforeUserDelete).not.toHaveBeenCalled();
  });

  it('leaves the active character and email alone when an inactive character is unlinked', async () => {
    const OLDEST_CHAR = 90000023;
    await harness.db.update(user)
      .set({ email: syntheticEmail(SURVIVOR_CHAR), activeCharacterId: SURVIVOR_CHAR })
      .where(eq(user.id, SOURCE_ID));
    await seedEveAccount('oldest', OLDEST_CHAR, SOURCE_ID, new Date('2026-07-01T00:00:00Z'));
    await seedEveAccount('moved', MOVED_CHAR, SOURCE_ID, new Date('2026-07-02T00:00:00Z'));
    await seedEveAccount('survivor', SURVIVOR_CHAR, SOURCE_ID, new Date('2026-07-03T00:00:00Z'));

    await expect(deleteLinkedCharacter(SOURCE_ID, MOVED_CHAR, runners)).resolves.toBe(true);
    expect(await sourceIdentity()).toEqual({
      email: syntheticEmail(SURVIVOR_CHAR), activeCharacterId: SURVIVOR_CHAR,
    });
  });

  it.each([false, true])('finishes reassignment source cleanup when history erasure fails (survivor: %s)', async (survivor) => {
    await harness.db.update(user).set({ activeCharacterId: MOVED_CHAR }).where(eq(user.id, SOURCE_ID));
    await seedEveAccount('moved', MOVED_CHAR, SOURCE_ID);
    if (survivor) await seedEveAccount('survivor', SURVIVOR_CHAR, SOURCE_ID);
    const failure = new Error('history deletion failed');
    runners.runAfterCharacterUnlink.mockRejectedValueOnce(failure);
    await expect(reassignCharacter({ characterId: MOVED_CHAR, fromUserId: SOURCE_ID, toUserId: TARGET_ID, runners })).rejects.toBe(failure);
    expect(await getUserOwningCharacter(MOVED_CHAR)).toMatchObject({ userId: TARGET_ID });
    if (survivor) expect(await getStoredActiveCharacterId(SOURCE_ID)).toBe(SURVIVOR_CHAR);
    else expect(await getUserById(SOURCE_ID)).toBeNull();
    expect(runners.runAfterCharacterLinkChanged).toHaveBeenCalledWith({ userId: SOURCE_ID, characterId: MOVED_CHAR });
  });

  it('waits for the merge user lock before touching either session during logout everywhere', async () => {
    const expires = new Date(Date.now() + 60_000);
    await seedSession('older', SOURCE_ID, expires);
    await seedSession('linking', SOURCE_ID, expires);
    let logout: Promise<number> | undefined;
    try {
      await harness.sql.begin(async (tx) => {
        const [holder] = await tx<{ pid: number }[]>`
          SELECT pg_backend_pid() AS pid FROM "user" WHERE id = ${SOURCE_ID} FOR UPDATE
        `;
        logout = revokeUserSessions(SOURCE_ID);
        await expect.poll(() => countSessionsWaitingOn(harness.sql, holder!.pid)).toBe(1);
        // The merge can still take its initiating session first, then the other one.
        await tx`SELECT id FROM session WHERE id = 'linking' FOR UPDATE NOWAIT`;
        await tx`SELECT id FROM session WHERE id = 'older' FOR UPDATE NOWAIT`;
      });
    } finally {
      await logout;
    }
    await expect(logout).resolves.toBe(2);
    expect(await getActiveSessionCount(SOURCE_ID)).toBe(0);
  });

  it('counts only unexpired sessions and revokes the exact stored row count', async () => {
    await seedSession('future', SOURCE_ID, new Date(Date.now() + 60_000));
    await seedSession('later', SOURCE_ID, new Date(Date.now() + 86_400_000));
    await seedSession('expired', SOURCE_ID, new Date(Date.now() - 60_000));
    await seedSession('other-user', TARGET_ID, new Date(Date.now() + 60_000));

    await expect(getActiveSessionCount(SOURCE_ID)).resolves.toBe(2);
    await expect(getActiveSessionCount('missing-user')).resolves.toBe(0);
    await expect(revokeUserSessions(SOURCE_ID)).resolves.toBe(3);
    await expect(getActiveSessionCount(SOURCE_ID)).resolves.toBe(0);
    await expect(getActiveSessionCount(TARGET_ID)).resolves.toBe(1);
  });

  it('counts every user and each distinct linked EVE character', async () => {
    await seedEveAccount('moved', MOVED_CHAR, SOURCE_ID);
    await seedEveAccount('survivor', SURVIVOR_CHAR, SOURCE_ID);
    await seedEveAccount('target', 90000023, TARGET_ID);
    await seedAccount(harness.db, { id: 'discord', accountId: 'not-a-character', providerId: 'discord', userId: TARGET_ID });
    // Another provider may reuse an EVE character's id; it is not a character.
    await seedAccount(harness.db, { id: 'discord-clash', accountId: String(MOVED_CHAR), providerId: 'discord', userId: TARGET_ID });

    await expect(getAccountTotals()).resolves.toEqual({ users: 2, characters: 3 });
  });

  it('matches wildcard characters in a search literally', async () => {
    await harness.db.insert(user).values([
      { id: 'percent', name: 'Rate 100% Pilot', email: 'percent@eve.invalid' },
      { id: 'near-percent', name: 'Rate 1000 Pilot', email: 'near-percent@eve.invalid' },
      { id: 'underscore', name: 'Under_Score', email: 'underscore@eve.invalid' },
      { id: 'near-underscore', name: 'UnderXScore', email: 'near-underscore@eve.invalid' },
      { id: 'backslash', name: 'Back\\Slash', email: 'backslash@eve.invalid' },
    ]);
    const ids = async (query: string) =>
      (await searchUsersByLinkedCharacterName(query)).map((row) => row.userId);

    await expect(ids('100%')).resolves.toEqual(['percent']);
    await expect(ids('under_score')).resolves.toEqual(['underscore']);
    await expect(ids('_')).resolves.toEqual(['underscore']);
    await expect(ids('%')).resolves.toEqual(['percent']);
    await expect(ids('k\\s')).resolves.toEqual(['backslash']);
  });

  it('moves the last character, deletes the emptied source, and cascades its sessions', async () => {
    await seedEveAccount('moved', MOVED_CHAR, SOURCE_ID);
    await seedSession('source-session', SOURCE_ID, new Date(Date.now() + 60_000));

    await expect(
      reassignCharacter({
        characterId: MOVED_CHAR,
        fromUserId: SOURCE_ID,
        toUserId: TARGET_ID,
        runners,
      }),
    ).resolves.toEqual({ sourceDeleted: true });
    expect(runners.runBeforeCharacterUnlink).toHaveBeenCalledWith({
      userId: SOURCE_ID, characterId: MOVED_CHAR,
    });
    expect(runners.runAfterCharacterUnlink).toHaveBeenCalledWith({
      userId: SOURCE_ID, characterId: MOVED_CHAR, mapIds: [],
    });
    expect(runners.runBeforeUserDelete).toHaveBeenCalledWith(SOURCE_ID);
    expect(runners.runAfterCharacterLinkChanged).toHaveBeenCalledWith({
      userId: SOURCE_ID,
      characterId: MOVED_CHAR,
    });
    expect(runners.runAfterCharacterLinkChanged).toHaveBeenCalledWith({ userId: TARGET_ID, characterId: MOVED_CHAR });

    const [moved] = await harness.db
      .select({ userId: account.userId })
      .from(account)
      .where(eq(account.accountId, String(MOVED_CHAR)));
    expect(moved?.userId).toBe(TARGET_ID);
    await expect(getUserById(SOURCE_ID)).resolves.toBeNull();
    await expect(revokeUserSessions(SOURCE_ID)).resolves.toBe(0);
  });

  it('keeps a surviving source and moves its identity off the moved character', async () => {
    await harness.db
      .update(user)
      .set({ email: syntheticEmail(MOVED_CHAR), activeCharacterId: MOVED_CHAR })
      .where(eq(user.id, SOURCE_ID));
    await seedEveAccount('moved', MOVED_CHAR, SOURCE_ID, new Date('2026-07-02T00:00:00Z'));
    await seedEveAccount('survivor', SURVIVOR_CHAR, SOURCE_ID, new Date('2026-07-01T00:00:00Z'));

    await expect(
      reassignCharacter({
        characterId: MOVED_CHAR,
        fromUserId: SOURCE_ID,
        toUserId: TARGET_ID,
        runners,
      }),
    ).resolves.toEqual({ sourceDeleted: false });
    expect(runners.runAfterCharacterLinkChanged).toHaveBeenCalledWith({
      userId: SOURCE_ID,
      characterId: MOVED_CHAR,
    });
    await expect(getStoredActiveCharacterId(SOURCE_ID)).resolves.toBe(SURVIVOR_CHAR);
    const [source] = await harness.db.select({ email: user.email }).from(user).where(eq(user.id, SOURCE_ID));
    expect(source?.email).toBe(syntheticEmail(SURVIVOR_CHAR));
    await expect(getUserById(SOURCE_ID)).resolves.not.toBeNull();
  });

  it('pins the current CAS-losing branch that deletes an already-empty source user', async () => {
    await seedEveAccount('already-owned', MOVED_CHAR, TARGET_ID);
    await seedSession('empty-source-session', SOURCE_ID, new Date(Date.now() + 60_000));

    await expect(
      reassignCharacter({
        characterId: MOVED_CHAR,
        fromUserId: SOURCE_ID,
        toUserId: TARGET_ID,
        runners,
      }),
    ).resolves.toEqual({ sourceDeleted: true });
    expect(runners.runBeforeUserDelete).toHaveBeenCalledWith(SOURCE_ID);

    await expect(getUserById(SOURCE_ID)).resolves.toBeNull();
    await expect(revokeUserSessions(SOURCE_ID)).resolves.toBe(0);
    await expect(getUserOwningCharacter(MOVED_CHAR)).resolves.toMatchObject({ userId: TARGET_ID });
  });

  it('refuses admin reassignment and unlink while an independent deletion receipt owns the link', async () => {
    await insertEveAccount(harness.db, { id: 'pending-link', characterId: MOVED_CHAR, userId: SOURCE_ID });
    await harness.db.insert(pendingDeletions).values({
      userId: SOURCE_ID, scope: 'character', accountRowId: 'pending-link',
      characterId: MOVED_CHAR, characterIds: [MOVED_CHAR], requestedAt: new Date(),
    });
    await expect(reassignCharacter({ characterId: MOVED_CHAR, fromUserId: SOURCE_ID, toUserId: TARGET_ID, runners })).rejects.toBeInstanceOf(PendingDeletionError);
    await expect(deleteLinkedCharacter(SOURCE_ID, MOVED_CHAR, runners)).rejects.toBeInstanceOf(PendingDeletionError);
    expect((await harness.db.select().from(account))[0]?.userId).toBe(SOURCE_ID);
    expect(runners.runAfterFailedCharacterUnlink).toHaveBeenCalledWith(MOVED_CHAR);
    expect(await harness.db.select().from(pendingDeletions)).toHaveLength(1);
  });

  it('refuses admin movement in the incoming request-marker window before its receipt is enqueued', async () => {
    await insertEveAccount(harness.db, { id: 'pending-link', characterId: MOVED_CHAR, userId: SOURCE_ID }, { deletionRequestedAt: new Date() });
    await expect(reassignCharacter({ characterId: MOVED_CHAR, fromUserId: SOURCE_ID, toUserId: TARGET_ID, runners })).rejects.toBeInstanceOf(PendingDeletionError);
    expect((await harness.db.select().from(account))[0]?.userId).toBe(SOURCE_ID);
    expect(runners.runAfterFailedCharacterUnlink).toHaveBeenCalledWith(MOVED_CHAR);
  });

});
