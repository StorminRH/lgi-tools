import { asc, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDbTestHarness,
  seedCharacter as insertCharacter,
  seedEveAccount as insertEveAccount,
  seedUser as insertUser,
} from '@/db/__tests__/support/db-test-harness';
import {
  accountBelongsToUser,
  linkedAccountRowId,
  getStoredActiveCharacterId,
  listLinkedCharacters,
  listUserIdsWithLinkedCharacters,
  repointActiveToOldest,
  resolveActiveCharacter,
  setActiveCharacter,
  upsertCharacterLoginIdentity,
} from './linked-characters';
import { account, characters } from '@/db/auth-schema';

const harness = await createDbTestHarness({
  schema: 'test_auth_linked_characters',
  tables: ['user', 'account', 'characters'],
  steerDbProxy: true,
  resetBetweenTests: 'delete',
});

const USER_ID = 'linked-user';
const FIRST_CHAR = 90000001;
const SECOND_CHAR = 90000002;

describe.skipIf(!harness.reachable)('linked-character queries (real Postgres)', () => {
  beforeEach(async () => {
    await seedUser(USER_ID);
  });

  async function seedUser(id: string, activeCharacterId: number | null = null) {
    await insertUser(harness.db, id, {
      name: `Pilot ${id}`,
      email: `${id}@eve.invalid`,
      activeCharacterId,
    });
  }

  async function seedCharacter(
    characterId: number,
    overrides?: Partial<typeof characters.$inferInsert>,
  ) {
    await insertCharacter(harness.db, characterId, overrides);
  }

  async function seedEveAccount(
    id: string,
    characterId: number,
    createdAt: Date,
    overrides: Partial<typeof account.$inferInsert> = {},
  ) {
    await insertEveAccount(harness.db, { id, characterId, userId: USER_ID }, {
      createdAt,
      ...overrides,
    });
  }

  it('updates login-owned profile fields while preserving affiliation', async () => {
    await seedCharacter(FIRST_CHAR, {
      name: 'Old Name',
      portraitUrl: 'https://images.example/old',
      corporationId: 98000001,
    });

    await upsertCharacterLoginIdentity({
      characterId: FIRST_CHAR,
      name: 'New Name',
      portraitUrl: 'https://images.example/new',
    });

    const [row] = await harness.db
      .select()
      .from(characters)
      .where(eq(characters.characterId, FIRST_CHAR))
      .limit(1);
    expect(row).toMatchObject({
      name: 'New Name',
      portraitUrl: 'https://images.example/new',
      corporationId: 98000001,
    });
  });

  it('lists accounts oldest-first and preserves profile-lag fallbacks', async () => {
    const older = new Date('2026-07-01T00:00:00Z');
    const newer = new Date('2026-07-02T00:00:00Z');
    await seedCharacter(SECOND_CHAR, {
      corporationId: 98000002,
      allianceId: 99000002,
      affiliationRefreshedAt: new Date('2026-07-02T01:00:00Z'),
    });
    await seedEveAccount('newer', SECOND_CHAR, newer, { refreshToken: 'token', scope: 'scope-b' });
    await seedEveAccount('older', FIRST_CHAR, older, { refreshToken: null, scope: 'scope-a' });

    const rows = await listLinkedCharacters(USER_ID);

    expect(rows.map((row) => row.characterId)).toEqual([FIRST_CHAR, SECOND_CHAR]);
    expect(rows[0]).toMatchObject({
      name: `Character ${FIRST_CHAR}`,
      hasRefreshToken: false,
      corporationId: null,
      allianceId: null,
      affiliationRefreshedAt: null,
    });
    expect(rows[0]!.portraitUrl).toContain(`/characters/${FIRST_CHAR}/portrait`);
    expect(rows[1]).toMatchObject({
      name: `Character ${SECOND_CHAR}`,
      hasRefreshToken: true,
      corporationId: 98000002,
      allianceId: 99000002,
    });
  });

  it('resolves preferred, fallback, null, and stale-preference backfill behavior', async () => {
    const older = new Date('2026-07-01T00:00:00Z');
    const newer = new Date('2026-07-02T00:00:00Z');
    await seedCharacter(FIRST_CHAR);
    await seedCharacter(SECOND_CHAR);
    await seedEveAccount('older', FIRST_CHAR, older);
    await seedEveAccount('newer', SECOND_CHAR, newer);

    await expect(resolveActiveCharacter(USER_ID, SECOND_CHAR)).resolves.toMatchObject({
      characterId: SECOND_CHAR,
    });
    await expect(resolveActiveCharacter(USER_ID, null)).resolves.toMatchObject({
      characterId: FIRST_CHAR,
    });
    await expect(resolveActiveCharacter(USER_ID, 99999999)).resolves.toMatchObject({
      characterId: FIRST_CHAR,
    });
    await vi.waitFor(async () => {
      expect(await getStoredActiveCharacterId(USER_ID)).toBe(FIRST_CHAR);
    });

    await harness.db.delete(account).where(eq(account.userId, USER_ID));
    await expect(resolveActiveCharacter(USER_ID, null)).resolves.toBeNull();
  });

  it('denies unowned characters and stores only explicitly selected linked ids', async () => {
    await seedEveAccount('owned', FIRST_CHAR, new Date('2026-07-01T00:00:00Z'));
    await seedUser('other-user');
    await insertEveAccount(harness.db, { id: 'other', characterId: SECOND_CHAR, userId: 'other-user' });

    await expect(accountBelongsToUser(USER_ID, FIRST_CHAR)).resolves.toBe(true);
    await expect(accountBelongsToUser(USER_ID, SECOND_CHAR)).resolves.toBe(false);
    await expect(linkedAccountRowId(USER_ID, FIRST_CHAR)).resolves.toBe('owned');
    await expect(linkedAccountRowId(USER_ID, SECOND_CHAR)).resolves.toBeNull();
    await expect(setActiveCharacter(USER_ID, FIRST_CHAR)).resolves.toBe(true);
    await expect(getStoredActiveCharacterId(USER_ID)).resolves.toBe(FIRST_CHAR);

    await expect(setActiveCharacter(USER_ID, SECOND_CHAR)).resolves.toBe(false);
    await expect(setActiveCharacter(USER_ID, 99999999)).resolves.toBe(false);
    await expect(getStoredActiveCharacterId(USER_ID)).resolves.toBe(FIRST_CHAR);
  });

  it('lists each account with a linked pilot once, in id order', async () => {
    await seedUser('a-unlinked-user');
    await seedUser('z-other-user');
    await seedEveAccount('first', FIRST_CHAR, new Date('2026-07-01T00:00:00Z'));
    await seedEveAccount('second', SECOND_CHAR, new Date('2026-07-02T00:00:00Z'));
    await insertEveAccount(harness.db, { id: 'other', characterId: 90000003, userId: 'z-other-user' });

    await expect(listUserIdsWithLinkedCharacters()).resolves.toEqual([USER_ID, 'z-other-user']);
  });

  it('drops a non-numeric EVE account id without failing the list', async () => {
    await seedEveAccount('good', FIRST_CHAR, new Date('2026-07-01T00:00:00Z'));
    await seedEveAccount('bad', FIRST_CHAR, new Date('2026-07-02T00:00:00Z'), {
      id: 'bad',
      accountId: 'not-a-number',
    });

    await expect(listLinkedCharacters(USER_ID)).resolves.toEqual([
      expect.objectContaining({ characterId: FIRST_CHAR }),
    ]);
    await expect(resolveActiveCharacter(USER_ID, null)).resolves.toMatchObject({
      characterId: FIRST_CHAR,
    });
    await expect(repointActiveToOldest(USER_ID)).resolves.toBe(FIRST_CHAR);
  });

  it('repoints deterministically to the oldest survivor and stores null when empty', async () => {
    await seedEveAccount('newer', SECOND_CHAR, new Date('2026-07-02T00:00:00Z'));
    await seedEveAccount('older', FIRST_CHAR, new Date('2026-07-01T00:00:00Z'));

    await expect(repointActiveToOldest(USER_ID)).resolves.toBe(FIRST_CHAR);
    await expect(getStoredActiveCharacterId(USER_ID)).resolves.toBe(FIRST_CHAR);

    const linked = await harness.db
      .select({ id: account.id })
      .from(account)
      .where(eq(account.userId, USER_ID))
      .orderBy(asc(account.createdAt));
    expect(linked).toHaveLength(2);
    await harness.db.delete(account).where(eq(account.userId, USER_ID));

    await expect(repointActiveToOldest(USER_ID)).resolves.toBeNull();
    await expect(getStoredActiveCharacterId(USER_ID)).resolves.toBeNull();
  });
});
