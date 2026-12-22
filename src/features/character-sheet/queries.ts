import { eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import { excluded, proposedRowsWhere } from '@/lib/db-upsert';
import type { OwnerWrite } from '@/platform/owner-sync';
import { characterSheets } from './schema';
import type { SectionEnvelope, SheetSectionKey, SheetSections } from './types';

/** Uncached, in one query: each listed character's stored sheet; a character with no row is absent. */
export async function getCharacterSheets(characterIds: number[]): Promise<Map<number, SheetSections>> {
  if (characterIds.length === 0) return new Map();
  const rows = await db
    .select({ characterId: characterSheets.characterId, sections: characterSheets.sections })
    .from(characterSheets)
    .where(inArray(characterSheets.characterId, characterIds));
  return new Map(rows.map((row) => [row.characterId, row.sections]));
}

export async function readSheetRow(characterId: number): Promise<SheetSections | null> {
  const rows = await db
    .select({ sections: characterSheets.sections })
    .from(characterSheets)
    .where(eq(characterSheets.characterId, characterId))
    .limit(1);
  return rows[0]?.sections ?? null;
}

/**
 * One section merged into the character's sheet, as a statement the
 * section sync's commit sends with its answers: proposed only where those
 * answers stand, so an older answer merges nothing.
 */
export function mergeSheetSection<K extends SheetSectionKey>(characterId: number, key: K, envelope: SectionEnvelope<K>): OwnerWrite {
  const sections: SheetSections = { [key]: envelope };
  const row = { characterId, sections, lastRefreshedAt: new Date() };
  return {
    kind: 'statements',
    build: (answersStand) => [
      db
        .insert(characterSheets)
        .select(proposedRowsWhere(characterSheets, [row], answersStand))
        .onConflictDoUpdate({
          target: characterSheets.characterId,
          set: {
            sections: sql`${characterSheets.sections} || ${excluded(characterSheets.sections)}`,
            lastRefreshedAt: excluded(characterSheets.lastRefreshedAt),
          },
        }),
    ],
  };
}

export async function stampSheetSection(characterId: number, key: SheetSectionKey): Promise<void> {
  const now = new Date();
  await db
    .update(characterSheets)
    .set({
      sections: sql`jsonb_set(${characterSheets.sections}, ARRAY[${key}::text, 'refreshedAt'], to_jsonb(${now.toISOString()}::text))`,
      lastRefreshedAt: now,
    })
    .where(sql`${characterSheets.characterId} = ${characterId} AND ${characterSheets.sections} ? ${key}`);
}
