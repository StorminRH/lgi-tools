import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  createDbTestHarness,
  seedAccount,
  seedCharacter,
  seedEveAccount,
  seedUser,
} from '@/db/__tests__/support/db-test-harness';
import { user } from '@/db/auth-schema';

const MIGRATION = 'drizzle/0095_session_identity_and_indexes.sql';

const harness = await createDbTestHarness({
  schema: 'test_auth_active_character_migration',
  tables: ['user', 'account', 'characters'],
  resetBetweenTests: 'truncate',
});

/** The migration's last statement; the ones before it are schema changes the harness already has. */
function backfill(): string {
  return readFileSync(MIGRATION, 'utf8').split('--> statement-breakpoint').at(-1)!;
}

async function link(userId: string, characterId: number, createdAt: string): Promise<void> {
  await seedEveAccount(harness.db, { id: `link-${characterId}`, characterId, userId }, { createdAt: new Date(createdAt) });
}

describe.skipIf(!harness.reachable)('0095 active character backfill (real Postgres)', () => {
  it('keeps a linked choice, replaces a stale or missing one with the oldest link, and clears one with no link', async () => {
    for (const id of [201, 202, 301, 302, 401]) await seedCharacter(harness.db, id);
    await seedUser(harness.db, 'chosen', { activeCharacterId: 202 });
    await link('chosen', 201, '2026-01-01T00:00:00Z');
    await link('chosen', 202, '2026-02-01T00:00:00Z');
    await seedUser(harness.db, 'never-chose');
    await link('never-chose', 302, '2026-02-01T00:00:00Z');
    await link('never-chose', 301, '2026-01-01T00:00:00Z');
    await seedUser(harness.db, 'stale', { activeCharacterId: 201 });
    await seedAccount(harness.db, { id: 'malformed', accountId: 'not-a-character', providerId: 'eve', userId: 'stale' }, {
      createdAt: new Date('2025-01-01T00:00:00Z'),
    });
    await link('stale', 401, '2026-01-01T00:00:00Z');
    await seedUser(harness.db, 'no-profile');
    await link('no-profile', 501, '2026-01-01T00:00:00Z');
    await seedUser(harness.db, 'unlinked', { activeCharacterId: 201 });

    await harness.sql.unsafe(backfill());

    const rows = await harness.db
      .select({ id: user.id, active: user.activeCharacterId, name: user.activeCharacterName, portrait: user.activeCharacterPortrait })
      .from(user);
    expect(Object.fromEntries(rows.map((row) => [row.id, [row.active, row.name, row.portrait]]))).toEqual({
      chosen: [202, 'Character 202', 'portrait-202'],
      'never-chose': [301, 'Character 301', 'portrait-301'],
      stale: [401, 'Character 401', 'portrait-401'],
      'no-profile': [501, null, null],
      unlinked: [null, null, null],
    });
  });
});
