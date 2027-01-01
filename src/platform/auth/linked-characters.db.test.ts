import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createDbTestHarness,
  seedCharacter as insertCharacter,
  seedEveAccount as insertEveAccount,
  seedUser as insertUser,
} from '@/db/__tests__/support/db-test-harness';
import {
  accountBelongsToUser,
  linkedAccountRowId,
  listCharacterLinks,
  getStoredActiveCharacterId,
  listLinkedCharacters,
  listUserIdsWithLinkedCharacters,
  setActiveCharacter,
  settleActiveCharacter,
  upsertCharacterLoginIdentity,
} from './linked-characters';
import { account, characters, user } from '@/db/auth-schema';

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

  async function storedActive() {
    const [row] = await harness.db
      .select({
        id: user.activeCharacterId,
        name: user.activeCharacterName,
        portrait: user.activeCharacterPortrait,
        updatedAt: user.updatedAt,
      })
      .from(user)
      .where(eq(user.id, USER_ID));
    return row!;
  }

  it('settles on the linked choice, else the oldest link, else none', async () => {
    await seedCharacter(FIRST_CHAR);
    await seedCharacter(SECOND_CHAR);
    await seedEveAccount('newer', SECOND_CHAR, new Date('2026-07-02T00:00:00Z'));
    await seedEveAccount('older', FIRST_CHAR, new Date('2026-07-01T00:00:00Z'));

    await settleActiveCharacter(USER_ID);
    expect(await storedActive()).toMatchObject({
      id: FIRST_CHAR, name: `Character ${FIRST_CHAR}`, portrait: `portrait-${FIRST_CHAR}`,
    });

    // A linked choice stays, and an already settled row is not written.
    await setActiveCharacter(USER_ID, SECOND_CHAR);
    const chosen = await storedActive();
    expect(chosen).toMatchObject({ id: SECOND_CHAR, name: `Character ${SECOND_CHAR}` });
    await settleActiveCharacter(USER_ID);
    expect(await storedActive()).toEqual(chosen);

    await harness.db.delete(account).where(eq(account.id, 'newer'));
    await settleActiveCharacter(USER_ID);
    expect(await storedActive()).toMatchObject({ id: FIRST_CHAR, name: `Character ${FIRST_CHAR}` });

    await harness.db.delete(account).where(eq(account.userId, USER_ID));
    await settleActiveCharacter(USER_ID);
    expect(await storedActive()).toMatchObject({ id: null, name: null, portrait: null });
  });

  it('brings a renamed active character up to date on login, and only for the user who holds it', async () => {
    await seedCharacter(FIRST_CHAR, { name: 'Old Name' });
    await seedEveAccount('owned', FIRST_CHAR, new Date('2026-07-01T00:00:00Z'));
    await setActiveCharacter(USER_ID, FIRST_CHAR);
    await insertUser(harness.db, 'former-owner', { activeCharacterId: FIRST_CHAR, activeCharacterName: 'Old Name' });

    await upsertCharacterLoginIdentity({ characterId: FIRST_CHAR, name: 'New Name', portraitUrl: 'new.png' });

    expect(await storedActive()).toMatchObject({ id: FIRST_CHAR, name: 'New Name', portrait: 'new.png' });
    const [former] = await harness.db.select().from(user).where(eq(user.id, 'former-owner'));
    expect(former?.activeCharacterName).toBe('Old Name');
  });

  it('denies unowned characters and stores only explicitly selected linked ids', async () => {
    await seedEveAccount('owned', FIRST_CHAR, new Date('2026-07-01T00:00:00Z'));
    await seedUser('other-user');
    await insertEveAccount(harness.db, { id: 'other', characterId: SECOND_CHAR, userId: 'other-user' });

    await expect(accountBelongsToUser(USER_ID, FIRST_CHAR)).resolves.toBe(true);
    await expect(accountBelongsToUser(USER_ID, SECOND_CHAR)).resolves.toBe(false);
    await expect(listCharacterLinks(USER_ID)).resolves.toEqual([{ characterId: FIRST_CHAR, accountRowId: 'owned' }]);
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
    await settleActiveCharacter(USER_ID);
    await expect(getStoredActiveCharacterId(USER_ID)).resolves.toBe(FIRST_CHAR);
  });
});
