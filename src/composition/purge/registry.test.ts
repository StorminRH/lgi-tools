import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  getTableConfig,
  integer,
  type PgTable,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import {
  reflectedSchemaTables,
  registryCoverageDiff,
} from '@/db/__tests__/support/schema-reflection';
import { filesMatching, listSourceFiles, MODULE_EXTENSIONS } from '@/lib/__tests__/source-scan';
import { convexUserKeyedTables } from '@/platform/purge/__tests__/convex-user-homes';
import {
  NON_NEON_HOMES,
  findIdentityFkLeaks,
  findMergeRuleGaps,
  isUserDataTable,
} from '@/platform/purge/__tests__/coverage';
import type { TableMergeRule } from '@/platform/purge/types';
import { PURGE_CONTRIBUTORS } from './register-all';

const CONVEX_SCHEMA_PATH = join(process.cwd(), 'convex', 'schema.ts');

const tables = await reflectedSchemaTables();
const tableName = (t: PgTable): string => getTableConfig(t).name;

const flagged = tables.filter(isUserDataTable).map(tableName);
const claimedNames = PURGE_CONTRIBUTORS.flatMap((c) => c.claims.map(tableName));
const retainedNames = PURGE_CONTRIBUTORS.flatMap((c) =>
  (c.retained ?? []).map((r) => tableName(r.table)),
);
const coverage = registryCoverageDiff(flagged, [...claimedNames, ...retainedNames]);

// Cached reads can live in shared modules as well as the slice's queries.ts.
const cachedSlices = new Set(
  filesMatching(
    listSourceFiles({
      roots: ['src/features', 'src/data'],
      extensions: MODULE_EXTENSIONS,
      skipDirectories: ['__tests__'],
      skipSuffixes: ['.test.ts', '.test.tsx'],
    }),
    /^\s*['"]use cache/m,
  ).flatMap((file) => /^src\/(?:features|data)\/([^/]+)\//.exec(file)?.[1] ?? []),
);

describe('purge registry gate', () => {
  it('flags the expected user/character/owner-keyed tables (sanity on the scan)', () => {
    expect([...flagged].sort()).toEqual(
      [
        'account',
        'character_industry_job_syncs',
        'character_industry_jobs',
        'character_sheets',
        'character_skill_syncs',
        'character_skills',
        'characters',
        'corp_access_audit',
        'corp_industry_job_syncs',
        'corp_industry_jobs',
        'corp_member_bases',
        'corp_member_roles',
        'custom_structures',
        'esi_responses',
        'esi_snapshots',
        'industry_profiles',
        'map_access',
        'map_block_accounts',
        'map_blocks',
        'maps',
        'net_worth_days',
        'net_worth_revalues',
        'owned_asset_syncs',
        'owned_assets',
        'owned_blueprint_syncs',
        'owned_blueprints',
        'pending_tracking_merges',
        'pending_deletions',
        'saved_plans',
        'session',
        'usage_logs',
        'user_preferences',
      ].sort(),
    );
  });

  it('every user/character/owner-keyed table is claimed or declared-retained', () => {
    const unclaimed = coverage.missing;
    expect(
      unclaimed,
      `Unclaimed user-data table(s): ${unclaimed.join(', ')}. Declare a purge contributor ` +
        `in the owning slice (claim the table), or a retained entry with a reason.`,
    ).toEqual([]);
  });

  it('no contributor claims/retains a table that is not user-data (no stale claims)', () => {
    const stale = coverage.stale;
    expect(stale, `Stale claim(s) on non-user-data tables: ${stale.join(', ')}`).toEqual([]);
  });

  it('no table is claimed or retained more than once across contributors', () => {
    const duplicate = coverage.duplicate;
    expect(
      duplicate,
      `Table(s) claimed or retained more than once: ${duplicate.join(', ')}`,
    ).toEqual([]);
  });

  it('corp_access_audit is declared-retained (the FK-less authz trail outlives the user)', () => {
    expect(retainedNames).toContain('corp_access_audit');
  });

  it('the deferred Convex characterOnline home is explicitly accounted for', () => {
    expect(NON_NEON_HOMES.some((h) => h.home === 'convex:characterOnline')).toBe(true);
  });

  it('the location-tracking Convex homes are explicitly accounted for', () => {
    expect(NON_NEON_HOMES.some((h) => h.home === 'convex:characterLocation')).toBe(true);
    expect(NON_NEON_HOMES.some((h) => h.home === 'convex:characterLocationCovered')).toBe(true);
    expect(NON_NEON_HOMES.some((h) => h.home === 'convex:characterLocationOnline')).toBe(true);
    expect(NON_NEON_HOMES.some((h) => h.home === 'convex:characterLocationAccess')).toBe(true);
    expect(NON_NEON_HOMES.some((h) => h.home === 'convex:mapTracking')).toBe(true);
    expect(NON_NEON_HOMES.some((h) => h.home === 'convex:mapJumpBookkeeping')).toBe(true);
    expect(
      PURGE_CONTRIBUTORS.some((contributor) => contributor.name === 'location-tracking'),
    ).toBe(true);
  });

  it('every contributor of a slice with cached queries names the cache tags its purge expires', () => {
    const gated = PURGE_CONTRIBUTORS.filter((contributor) => cachedSlices.has(contributor.name));
    expect(gated.map((contributor) => contributor.name).sort()).toEqual([
      'corp-holdings',
      'industry-jobs',
      'owned-assets',
      'skill-queue',
      'telemetry',
    ]);
    const undeclared = gated
      .filter((contributor) => contributor.cacheTags === undefined)
      .map((contributor) => contributor.name);
    expect(
      undeclared,
      `Contributor(s) without cacheTags: ${undeclared.join(', ')}. Name the 'use cache' tags ` +
        `built from the rows purgeCharacter deletes, or () => [] with the reason none are cached.`,
    ).toEqual([]);
  });

  it('every claimed or retained table has exactly one schema-consistent merge rule', () => {
    expect(findMergeRuleGaps(PURGE_CONTRIBUTORS)).toEqual([]);
  });

  it('goes red when a real contributor drops its merge rule', () => {
    const withoutPreferences = PURGE_CONTRIBUTORS.map((contributor) =>
      contributor.name === 'preferences' ? { ...contributor, merge: [] } : contributor,
    );
    expect(findMergeRuleGaps(withoutPreferences)).toEqual(['user_preferences: no merge rule']);
  });

  it('flags missing, duplicated, stale, and schema-inconsistent merge rules', () => {
    const owner = pgTable('user', { id: text('id').primaryKey() });
    const orphan = pgTable('synthetic_orphan', { userId: text('user_id').references(() => owner.id) });
    const twice = pgTable('synthetic_twice', { userId: text('user_id') });
    const characterKeyed = pgTable('synthetic_character_keyed', {
      characterId: integer('character_id').primaryKey(),
    });
    const userKeyed = pgTable('synthetic_user_keyed', { userId: text('user_id') });
    const perUserUnique = pgTable(
      'synthetic_per_user_unique',
      { userId: text('user_id'), key: text('key'), day: text('day') },
      (t) => [primaryKey({ columns: [t.userId, t.key] }), uniqueIndex('synthetic_day').on(t.day)],
    );
    const unclaimed = pgTable('synthetic_unclaimed', { userId: text('user_id') });
    const rules: TableMergeRule[] = [
      { table: twice, rule: 'rekey' },
      { table: twice, rule: 'discard', reason: 'twice' },
      { table: characterKeyed, rule: 'rekey' },
      { table: userKeyed, rule: 'follows-character' },
      { table: perUserUnique, rule: 'rekey' },
      { table: perUserUnique, rule: 'survivor-wins', key: [perUserUnique.day] },
      { table: unclaimed, rule: 'rekey' },
    ];
    expect(
      findMergeRuleGaps([
        { claims: [orphan, twice, characterKeyed, userKeyed, perUserUnique], merge: rules },
      ]),
    ).toEqual([
      "synthetic_character_keyed: 'rekey' needs a user_id column",
      'synthetic_orphan: no merge rule',
      "synthetic_per_user_unique: 'rekey' would collide on the unique key (user_id, key)",
      "synthetic_per_user_unique: 'survivor-wins' key (day, user_id) is not a declared primary key or unique constraint",
      'synthetic_per_user_unique: 2 merge rules',
      'synthetic_twice: 2 merge rules',
      'synthetic_unclaimed: merge rule on a table no contributor claims or retains',
      "synthetic_user_keyed: 'follows-character' on a table with a user_id column",
    ]);
    expect(
      findMergeRuleGaps([
        {
          claims: [perUserUnique, characterKeyed],
          merge: [
            { table: perUserUnique, rule: 'survivor-wins', key: [perUserUnique.key] },
            { table: characterKeyed, rule: 'follows-character' },
          ],
        },
      ]),
    ).toEqual([]);
  });

  it('every Convex table with a userId field is a declared non-Neon home with a merge statement', () => {
    const userKeyed = convexUserKeyedTables(readFileSync(CONVEX_SCHEMA_PATH, 'utf8'));
    expect(userKeyed).toEqual([
      'characterLocation',
      'characterLocationAccess',
      'characterLocationCovered',
      'characterLocationEtags',
      'characterLocationOnline',
      'characterOnline',
      'locationSync',
      'mapAccess',
      'mapTracking',
      'syncPresence',
      'syncSubjects',
    ]);
    const homes = new Set(NON_NEON_HOMES.map((home) => home.home));
    const missing = userKeyed.filter((name) => !homes.has(`convex:${name}`));
    expect(missing, `Convex table(s) without a NON_NEON_HOMES entry: ${missing.join(', ')}`).toEqual([]);
  });

  it('the Convex census reads defineTable fields and ignores tables without userId', () => {
    expect(
      convexUserKeyedTables(`
        export default defineSchema({
          withUser: defineTable({ mapId: v.string(), userId: v.string() }).index('by_user', ['userId']),
          withoutUser: defineTable({ mapId: v.string(), characterId: v.number() }),
        });
      `),
    ).toEqual(['withUser']);
  });

  it('finds a novel-named foreign key to an identity table', () => {
    const identityUser = pgTable('user', {
      id: text('id').primaryKey(),
    });
    const novelIdentityKey = pgTable('synthetic_novel_identity_key', {
      createdBy: text('created_by').references(() => identityUser.id),
    });

    expect(findIdentityFkLeaks([novelIdentityKey])).toEqual([
      'synthetic_novel_identity_key.created_by references user through an unsanctioned identity column',
    ]);
  });

  it('accepts sanctioned identity keys and ignores non-identity foreign keys', () => {
    const identityUser = pgTable('user', {
      id: text('id').primaryKey(),
    });
    const identityCharacters = pgTable('characters', {
      id: integer('id').primaryKey(),
    });
    const referenceTable = pgTable('synthetic_reference', {
      id: integer('id').primaryKey(),
    });
    const sanctioned = pgTable('synthetic_sanctioned_identity_keys', {
      userId: text('user_id').references(() => identityUser.id),
      characterId: integer('character_id').references(() => identityCharacters.id),
      ownerId: integer('owner_id').references(() => identityCharacters.id),
      ownerType: text('owner_type'),
      referenceId: integer('reference_id').references(() => referenceTable.id),
    });

    expect(findIdentityFkLeaks([sanctioned])).toEqual([]);
  });
});
